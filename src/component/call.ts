import { v } from "convex/values";
import { internal } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { env, internalAction, internalQuery } from "./_generated/server.js";
import type { Questions, State } from "../shared/laya/types.js";
import {
  classifyError,
  getLayaTransportOverride,
  HttpLayaTransport,
  type LayaModel,
  type LayaTransport,
} from "../shared/transport.js";

const DEFAULT_MAX_ATTEMPTS = 5;

const loadedItemValidator = v.object({
  decisionId: v.id("decisions"),
  generation: v.string(),
  serializedState: v.string(),
  preTruncated: v.boolean(),
});

function parseTimeoutMs(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function resolveTransport(): LayaTransport {
  const override = getLayaTransportOverride();
  if (override) return override;
  return new HttpLayaTransport({
    apiKey: env.LAYA_API_KEY,
    residency: env.LAYA_RESIDENCY,
    timeoutMs: parseTimeoutMs(env.LAYA_TIMEOUT_MS),
  });
}

function parseSerializedState(raw: string): State {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed !== null && typeof parsed === "object") {
        return parsed as State;
      }
    } catch {
      // Fall back to raw string state when not valid JSON container.
    }
  }
  return raw;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isLayaModel(value: string | undefined): value is LayaModel {
  return (
    value === "english" ||
    value === "multilingual" ||
    value === "typed-decisions"
  );
}

/** Loads batch metadata, index config, and active matching-generation inputs. */
export const loadBatchPayload = internalQuery({
  args: {
    batchId: v.id("batches"),
  },
  returns: v.union(
    v.null(),
    v.object({
      scope: v.string(),
      index: v.string(),
      configHash: v.string(),
      questions: v.any(),
      model: v.optional(v.string()),
      lang: v.optional(v.string()),
      items: v.array(loadedItemValidator),
    }),
  ),
  handler: async (ctx, args) => {
    const batch = await ctx.db.get("batches", args.batchId);
    if (!batch) {
      return null;
    }

    const indexRow = await ctx.db
      .query("indexes")
      .withIndex("by_name_config", (q) =>
        q.eq("name", batch.index).eq("configHash", batch.configHash),
      )
      .unique();
    if (!indexRow) {
      return null;
    }

    const items: Array<{
      decisionId: Id<"decisions">;
      generation: string;
      serializedState: string;
      preTruncated: boolean;
    }> = [];

    for (const entry of batch.items) {
      const decision = await ctx.db.get("decisions", entry.decisionId);
      if (!decision || decision.generation !== entry.generation) {
        continue;
      }
      const pending = await ctx.db
        .query("pendingInputs")
        .withIndex("by_decision", (q) => q.eq("decisionId", entry.decisionId))
        .first();
      if (!pending || pending.generation !== entry.generation) {
        continue;
      }
      items.push({
        decisionId: entry.decisionId,
        generation: entry.generation,
        serializedState: pending.serializedState,
        preTruncated: pending.preTruncated,
      });
    }

    return {
      scope: batch.scope,
      index: batch.index,
      configHash: batch.configHash,
      questions: indexRow.questions,
      ...(indexRow.options.model !== undefined
        ? { model: indexRow.options.model }
        : {}),
      ...(indexRow.options.lang !== undefined
        ? { lang: indexRow.options.lang }
        : {}),
      items,
    };
  },
});

type LoadedItem = {
  decisionId: Id<"decisions">;
  generation: string;
  serializedState: string;
  preTruncated: boolean;
};

type BatchOutcomeEntry =
  | {
      decisionId: Id<"decisions">;
      generation: string;
      preTruncated: boolean;
      kind: "ok";
      response: unknown;
    }
  | {
      decisionId: Id<"decisions">;
      generation: string;
      preTruncated: boolean;
      kind: "error";
      error: {
        category:
          | "validation"
          | "config"
          | "quota"
          | "rate_limited"
          | "timeout"
          | "upstream"
          | "contract";
        status?: number;
        message: string;
      };
    };

async function executeSlice(
  transport: LayaTransport,
  items: LoadedItem[],
  questions: Questions,
  model: LayaModel | undefined,
  lang: string | undefined,
  maxAttempts: number,
): Promise<{
  outcomes: BatchOutcomeEntry[];
  totalInputTokens: number;
  region?: string;
}> {
  const requests = items.map((item) => ({
    state: parseSerializedState(item.serializedState),
    questions,
    ...(model !== undefined ? { model } : {}),
    ...(lang !== undefined ? { lang } : {}),
  }));

  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const res = await transport.predictBatch(requests);
      let totalInputTokens = 0;
      const outcomes: BatchOutcomeEntry[] = res.data.map((entry, idx) => {
        const item = items[idx];
        if (entry.ok) {
          totalInputTokens += entry.data.usage?.input_tokens ?? 0;
          return {
            decisionId: item.decisionId,
            generation: item.generation,
            preTruncated: item.preTruncated,
            kind: "ok" as const,
            response: entry.data,
          };
        }
        return {
          decisionId: item.decisionId,
          generation: item.generation,
          preTruncated: item.preTruncated,
          kind: "error" as const,
          error: {
            category: "validation" as const,
            message: `Laya Studio rejected item (${entry.error.code})`,
          },
        };
      });
      return {
        outcomes,
        totalInputTokens,
        ...(res.region !== undefined ? { region: res.region } : {}),
      };
    } catch (err) {
      lastError = err;
      const classified = classifyError(err);

      if (classified.category === "validation" && items.length > 1) {
        const mid = Math.floor(items.length / 2);
        const left = await executeSlice(
          transport,
          items.slice(0, mid),
          questions,
          model,
          lang,
          maxAttempts,
        );
        const right = await executeSlice(
          transport,
          items.slice(mid),
          questions,
          model,
          lang,
          maxAttempts,
        );
        return {
          outcomes: [...left.outcomes, ...right.outcomes],
          totalInputTokens: left.totalInputTokens + right.totalInputTokens,
          region: left.region ?? right.region,
        };
      }

      if (classified.retryable && attempt + 1 < maxAttempts) {
        const backoff =
          classified.retryAfterMs ??
          Math.min(8_000, 250 * 2 ** attempt) + Math.floor(Math.random() * 250);
        await sleep(backoff);
        continue;
      }

      return {
        outcomes: items.map((item) => ({
          decisionId: item.decisionId,
          generation: item.generation,
          preTruncated: item.preTruncated,
          kind: "error" as const,
          error: {
            category: classified.category,
            ...(classified.status !== undefined
              ? { status: classified.status }
              : {}),
            message: classified.message,
          },
        })),
        totalInputTokens: 0,
      };
    }
  }

  const classified = classifyError(lastError);
  return {
    outcomes: items.map((item) => ({
      decisionId: item.decisionId,
      generation: item.generation,
      preTruncated: item.preTruncated,
      kind: "error" as const,
      error: {
        category: classified.category,
        ...(classified.status !== undefined
          ? { status: classified.status }
          : {}),
        message: classified.message,
      },
    })),
    totalInputTokens: 0,
  };
}

/**
 * Workpool worker calling `POST /v1/systemone/batch` with retry and
 * binary-split isolation, then publishing outcomes via `applyResults`.
 */
export const callLaya = internalAction({
  args: {
    batchId: v.id("batches"),
    maxAttempts: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const payload = await ctx.runQuery(internal.call.loadBatchPayload, {
      batchId: args.batchId,
    });
    if (!payload) {
      return null;
    }

    if (payload.items.length === 0) {
      await ctx.runMutation(internal.apply.applyResults, {
        batchId: args.batchId,
        scope: payload.scope,
        index: payload.index,
        configHash: payload.configHash,
        outcomes: [],
        totalInputTokens: 0,
      });
      return null;
    }

    const transport = resolveTransport();
    const maxAttempts = Math.max(1, args.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
    const model = isLayaModel(payload.model) ? payload.model : undefined;
    const result = await executeSlice(
      transport,
      payload.items,
      payload.questions as Questions,
      model,
      payload.lang,
      maxAttempts,
    );

    await ctx.runMutation(internal.apply.applyResults, {
      batchId: args.batchId,
      scope: payload.scope,
      index: payload.index,
      configHash: payload.configHash,
      outcomes: result.outcomes,
      totalInputTokens: result.totalInputTokens,
      ...(result.region !== undefined ? { region: result.region } : {}),
    });

    return null;
  },
});
