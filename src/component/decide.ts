import { ConvexError, v } from "convex/values";
import { action, env } from "./_generated/server.js";
import type { Questions, State } from "../shared/laya/types.js";
import {
  serializeState,
  validateLang,
  validateQuestionSet,
  validateStateSize,
} from "../shared/limits.js";
import {
  classifyError,
  getLayaTransportOverride,
  HttpLayaTransport,
  type LayaTransport,
} from "../shared/transport.js";

const modelValidator = v.optional(
  v.union(
    v.literal("english"),
    v.literal("multilingual"),
    v.literal("typed-decisions"),
  ),
);

const residencyValidator = v.optional(v.literal("ch"));

function parseTimeoutMs(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function resolveTransport(residencyOverride?: "ch"): LayaTransport {
  const override = getLayaTransportOverride();
  if (override) {
    return override;
  }
  return new HttpLayaTransport({
    apiKey: env.LAYA_API_KEY,
    residency: residencyOverride ?? env.LAYA_RESIDENCY,
    timeoutMs: parseTimeoutMs(env.LAYA_TIMEOUT_MS),
  });
}

function rethrowSanitized(err: unknown): never {
  const classified = classifyError(err);
  throw new ConvexError({
    category: classified.category,
    ...(classified.status !== undefined ? { status: classified.status } : {}),
    retryable: classified.retryable,
    ...(classified.retryAfterMs !== undefined
      ? { retryAfterMs: classified.retryAfterMs }
      : {}),
    message: classified.message,
  });
}

/** Runs a stateless single-record System 1 decision against Laya Studio. */
export const decide = action({
  args: {
    state: v.any(),
    questions: v.record(v.string(), v.any()),
    model: modelValidator,
    lang: v.optional(v.string()),
    residency: residencyValidator,
  },
  returns: v.object({
    data: v.any(),
    region: v.optional(v.string()),
    creditsCharged: v.optional(v.number()),
    freeRunsRemaining: v.optional(v.number()),
  }),
  handler: async (_ctx, args) => {
    const questions = args.questions as Questions;
    const state = args.state as State;
    try {
      validateQuestionSet(questions);
      validateLang(args.lang);
      const serialized = serializeState(state);
      validateStateSize(serialized);
      const transport = resolveTransport(args.residency);
      return await transport.predict({
        state,
        questions,
        ...(args.model !== undefined ? { model: args.model } : {}),
        ...(args.lang !== undefined ? { lang: args.lang } : {}),
      });
    } catch (err) {
      return rethrowSanitized(err);
    }
  },
});

/** Lists live Laya Studio model checkpoints (`GET /v1/models`). */
export const models = action({
  args: {},
  returns: v.object({
    object: v.string(),
    routing: v.optional(v.string()),
    data: v.array(v.any()),
  }),
  handler: async () => {
    try {
      const transport = resolveTransport();
      const result = await transport.models();
      return {
        object: result.object,
        ...(result.routing !== undefined ? { routing: result.routing } : {}),
        data: result.data,
      };
    } catch (err) {
      return rethrowSanitized(err);
    }
  },
});

/** Fetches authenticated Laya Studio workspace credits and daily usage. */
export const usage = action({
  args: {},
  returns: v.object({
    credit_balance: v.number(),
    free_runs_remaining: v.number(),
    unit: v.string(),
    plan: v.string(),
    days: v.array(
      v.object({
        day: v.string(),
        requests: v.number(),
        questions: v.number(),
        errors: v.number(),
        input_tokens: v.number(),
      }),
    ),
  }),
  handler: async () => {
    try {
      const transport = resolveTransport();
      const result = await transport.usage();
      return {
        credit_balance: result.credit_balance,
        free_runs_remaining: result.free_runs_remaining,
        unit: result.unit,
        plan: result.plan,
        days: result.days.map((d) => ({
          day: d.day,
          requests: d.requests,
          questions: d.questions,
          errors: d.errors,
          input_tokens: d.input_tokens,
        })),
      };
    } catch (err) {
      return rethrowSanitized(err);
    }
  },
});
