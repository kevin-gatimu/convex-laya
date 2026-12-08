import { v } from "convex/values";
import { internal } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { env, mutation, type MutationCtx } from "./_generated/server.js";
import type { Questions } from "../shared/laya/types.js";
import {
  computeConfigHash,
  computeInputHash,
  MAX_STATE_CHARS,
  validateQuestionSet,
} from "../shared/limits.js";

const DEBOUNCE_MS = 100;
const DELETE_PAGE_SIZE = 100;

const indexOptionsValidator = v.object({
  model: v.optional(v.string()),
  task: v.optional(v.string()),
  lang: v.optional(v.string()),
  maxLen: v.optional(v.number()),
  headMaxLen: v.optional(v.number()),
  minConfidence: v.optional(
    v.union(v.number(), v.record(v.string(), v.number())),
  ),
  confidenceMetric: v.optional(
    v.union(v.literal("confidence"), v.literal("maxProbability")),
  ),
  batchSize: v.optional(v.number()),
  onDecidedHandle: v.optional(v.string()),
  reviewOnTruncated: v.boolean(),
  reviewOnUnevaluated: v.boolean(),
});

const runtimeOptionsValidator = v.optional(
  v.object({
    maxParallelism: v.optional(v.number()),
    maxAttempts: v.optional(v.number()),
    maxDailyInputTokens: v.optional(v.number()),
  }),
);

const enqueueArgsValidator = {
  scope: v.string(),
  index: v.string(),
  docId: v.string(),
  configHash: v.optional(v.string()),
  questions: v.record(v.string(), v.any()),
  options: indexOptionsValidator,
  runtimeOptions: runtimeOptionsValidator,
  serializedState: v.string(),
  oversizedState: v.optional(v.union(v.literal("fail"), v.literal("truncate"))),
  forceRetry: v.optional(v.boolean()),
};

const enqueueReturnsValidator = v.object({
  status: v.union(
    v.literal("enqueued"),
    v.literal("deduped"),
    v.literal("failed"),
  ),
  generation: v.string(),
  configHash: v.string(),
});

async function deleteAnswerIndexRows(
  ctx: MutationCtx,
  scope: string,
  index: string,
  docId: string,
): Promise<void> {
  while (true) {
    const batch = await ctx.db
      .query("answerIndex")
      .withIndex("by_scope_index_doc", (q) =>
        q.eq("scope", scope).eq("index", index).eq("docId", docId),
      )
      .take(DELETE_PAGE_SIZE);
    if (batch.length === 0) break;
    for (const row of batch) {
      await ctx.db.delete("answerIndex", row._id);
    }
    if (batch.length < DELETE_PAGE_SIZE) break;
  }
}

async function deletePendingInputsForDecision(
  ctx: MutationCtx,
  decisionId: Id<"decisions">,
): Promise<void> {
  while (true) {
    const batch = await ctx.db
      .query("pendingInputs")
      .withIndex("by_decision", (q) => q.eq("decisionId", decisionId))
      .take(DELETE_PAGE_SIZE);
    if (batch.length === 0) break;
    for (const row of batch) {
      await ctx.db.delete("pendingInputs", row._id);
    }
    if (batch.length < DELETE_PAGE_SIZE) break;
  }
}

async function scheduleDispatcher(
  ctx: MutationCtx,
  runtimeOptions?: {
    maxParallelism?: number;
    maxAttempts?: number;
    maxDailyInputTokens?: number;
  },
): Promise<void> {
  const existing = await ctx.db
    .query("dispatcherState")
    .withIndex("by_key", (q) => q.eq("key", "singleton"))
    .unique();
  const runtimePatch = {
    ...(runtimeOptions?.maxParallelism !== undefined
      ? { maxParallelism: runtimeOptions.maxParallelism }
      : {}),
    ...(runtimeOptions?.maxAttempts !== undefined
      ? { maxAttempts: runtimeOptions.maxAttempts }
      : {}),
    ...(runtimeOptions?.maxDailyInputTokens !== undefined
      ? { maxDailyInputTokens: runtimeOptions.maxDailyInputTokens }
      : {}),
  };

  if (!existing) {
    await ctx.db.insert("dispatcherState", {
      key: "singleton",
      scheduled: true,
      lastRunAt: 0,
      ...runtimePatch,
    });
    await ctx.scheduler.runAfter(DEBOUNCE_MS, internal.dispatch.drain, {});
    return;
  }

  if (!existing.scheduled) {
    await ctx.db.patch("dispatcherState", existing._id, {
      scheduled: true,
      ...runtimePatch,
    });
    await ctx.scheduler.runAfter(DEBOUNCE_MS, internal.dispatch.drain, {});
  } else if (Object.keys(runtimePatch).length > 0) {
    await ctx.db.patch("dispatcherState", existing._id, runtimePatch);
  }
}

async function handleEnqueue(
  ctx: MutationCtx,
  args: {
    scope: string;
    index: string;
    docId: string;
    configHash?: string;
    questions: Record<string, unknown>;
    options: {
      model?: string;
      task?: string;
      lang?: string;
      maxLen?: number;
      headMaxLen?: number;
      minConfidence?: number | Record<string, number>;
      confidenceMetric?: "confidence" | "maxProbability";
      batchSize?: number;
      onDecidedHandle?: string;
      reviewOnTruncated: boolean;
      reviewOnUnevaluated: boolean;
    };
    runtimeOptions?: {
      maxParallelism?: number;
      maxAttempts?: number;
      maxDailyInputTokens?: number;
    };
    serializedState: string;
    oversizedState?: "fail" | "truncate";
    forceRetry?: boolean;
  },
) {
  const questions = args.questions as Questions;
  validateQuestionSet(questions);

  const backendRevision = env.LAYA_BACKEND_REVISION ?? "v1";
  const configHash = await computeConfigHash(
    questions,
    args.options,
    backendRevision,
  );

  const existingIndex = await ctx.db
    .query("indexes")
    .withIndex("by_name_config", (q) =>
      q.eq("name", args.index).eq("configHash", configHash),
    )
    .unique();
  if (!existingIndex) {
    await ctx.db.insert("indexes", {
      name: args.index,
      configHash,
      backendRevision,
      questions: args.questions,
      options: args.options,
      updatedAt: Date.now(),
    });
  } else if (
    existingIndex.options.onDecidedHandle !== args.options.onDecidedHandle
  ) {
    await ctx.db.patch("indexes", existingIndex._id, {
      options: args.options,
      updatedAt: Date.now(),
    });
  }

  const existingDecision = await ctx.db
    .query("decisions")
    .withIndex("by_scope_index_doc", (q) =>
      q.eq("scope", args.scope).eq("index", args.index).eq("docId", args.docId),
    )
    .unique();

  let effectiveState = args.serializedState;
  let preTruncated = false;

  if (effectiveState.length > MAX_STATE_CHARS) {
    if (args.oversizedState === "truncate") {
      effectiveState = effectiveState.slice(0, MAX_STATE_CHARS);
      preTruncated = true;
    } else {
      const failedGeneration = crypto.randomUUID();
      const inputHash = await computeInputHash(configHash, effectiveState);
      await deleteAnswerIndexRows(ctx, args.scope, args.index, args.docId);
      if (existingDecision) {
        await deletePendingInputsForDecision(ctx, existingDecision._id);
        await ctx.db.patch("decisions", existingDecision._id, {
          configHash,
          inputHash,
          generation: failedGeneration,
          status: "failed",
          batchId: undefined,
          attempts: 0,
          answers: undefined,
          needsReview: false,
          truncated: false,
          checkpoint: undefined,
          region: undefined,
          externalId: undefined,
          decidedAt: undefined,
          error: {
            category: "validation",
            message: `Serialized state exceeds ${MAX_STATE_CHARS} characters`,
          },
        });
      } else {
        await ctx.db.insert("decisions", {
          scope: args.scope,
          index: args.index,
          docId: args.docId,
          configHash,
          inputHash,
          generation: failedGeneration,
          status: "failed",
          attempts: 0,
          needsReview: false,
          truncated: false,
          error: {
            category: "validation",
            message: `Serialized state exceeds ${MAX_STATE_CHARS} characters`,
          },
        });
      }
      return {
        status: "failed" as const,
        generation: failedGeneration,
        configHash,
      };
    }
  }

  const inputHash = await computeInputHash(configHash, effectiveState);
  if (
    !args.forceRetry &&
    existingDecision &&
    existingDecision.inputHash === inputHash &&
    existingDecision.status !== "failed"
  ) {
    return {
      status: "deduped" as const,
      generation: existingDecision.generation,
      configHash,
    };
  }

  const generation = crypto.randomUUID();
  await deleteAnswerIndexRows(ctx, args.scope, args.index, args.docId);

  let decisionId: Id<"decisions">;
  if (existingDecision) {
    decisionId = existingDecision._id;
    await ctx.db.patch("decisions", decisionId, {
      configHash,
      inputHash,
      generation,
      status: "pending",
      batchId: undefined,
      attempts: 0,
      answers: undefined,
      needsReview: false,
      truncated: preTruncated,
      checkpoint: undefined,
      region: undefined,
      externalId: undefined,
      error: undefined,
      decidedAt: undefined,
    });
    await deletePendingInputsForDecision(ctx, decisionId);
  } else {
    decisionId = await ctx.db.insert("decisions", {
      scope: args.scope,
      index: args.index,
      docId: args.docId,
      configHash,
      inputHash,
      generation,
      status: "pending",
      attempts: 0,
      needsReview: false,
      truncated: preTruncated,
    });
  }

  await ctx.db.insert("pendingInputs", {
    decisionId,
    generation,
    serializedState: effectiveState,
    preTruncated,
  });

  await scheduleDispatcher(ctx, args.runtimeOptions);

  return {
    status: "enqueued" as const,
    generation,
    configHash,
  };
}

/** Enqueues or deduplicates a record decision inside the caller's transaction. */
export const enqueue = mutation({
  args: enqueueArgsValidator,
  returns: enqueueReturnsValidator,
  handler: async (ctx, args) => handleEnqueue(ctx, args),
});

/** Removes a record's decision, ephemeral pending input, and answer index rows. */
export const remove = mutation({
  args: {
    scope: v.string(),
    index: v.string(),
    docId: v.string(),
  },
  returns: v.object({
    removed: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("decisions")
      .withIndex("by_scope_index_doc", (q) =>
        q
          .eq("scope", args.scope)
          .eq("index", args.index)
          .eq("docId", args.docId),
      )
      .unique();
    if (!existing) {
      return { removed: false };
    }
    await deletePendingInputsForDecision(ctx, existing._id);
    await deleteAnswerIndexRows(ctx, args.scope, args.index, args.docId);
    await ctx.db.delete("decisions", existing._id);
    return { removed: true };
  },
});

/** Forces a fresh generation for a record, bypassing `inputHash` dedup. */
export const retry = mutation({
  args: enqueueArgsValidator,
  returns: enqueueReturnsValidator,
  handler: async (ctx, args) =>
    handleEnqueue(ctx, { ...args, forceRetry: true }),
});
