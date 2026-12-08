import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import { env, mutation, query, type QueryCtx } from "./_generated/server.js";
import type { Questions } from "../shared/laya/types.js";
import { computeConfigHash } from "../shared/limits.js";

const DEFAULT_TOP_LIMIT = 20;
const MAX_TOP_LIMIT = 256;
const MAX_GET_MANY_IDS = 256;
const DEFAULT_PRUNE_LIMIT = 500;
const MAX_PRUNE_LIMIT = 1000;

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

const errorValidator = v.object({
  category: v.union(
    v.literal("validation"),
    v.literal("config"),
    v.literal("quota"),
    v.literal("rate_limited"),
    v.literal("timeout"),
    v.literal("upstream"),
    v.literal("contract"),
  ),
  status: v.optional(v.number()),
  message: v.string(),
});

const decisionResultValidator = v.object({
  status: v.union(
    v.literal("missing"),
    v.literal("stale"),
    v.literal("pending"),
    v.literal("inflight"),
    v.literal("decided"),
    v.literal("failed"),
  ),
  answers: v.optional(v.any()),
  needsReview: v.boolean(),
  truncated: v.boolean(),
  checkpoint: v.optional(v.string()),
  region: v.optional(v.string()),
  error: v.optional(errorValidator),
  decidedAt: v.optional(v.number()),
});

const answerIndexEntryValidator = v.object({
  docId: v.string(),
  label: v.string(),
  value: v.number(),
  answerConfidence: v.number(),
});

const reviewQueueEntryValidator = v.object({
  docId: v.string(),
  status: v.union(
    v.literal("pending"),
    v.literal("inflight"),
    v.literal("decided"),
    v.literal("failed"),
  ),
  answers: v.optional(v.any()),
  truncated: v.boolean(),
  checkpoint: v.optional(v.string()),
  decidedAt: v.optional(v.number()),
});

const configArgsFields = {
  scope: v.string(),
  index: v.string(),
  configHash: v.optional(v.string()),
  questions: v.optional(v.record(v.string(), v.any())),
  options: v.optional(indexOptionsValidator),
};

const filterValidator = v.object({
  label: v.optional(v.string()),
  min: v.optional(v.number()),
  max: v.optional(v.number()),
});

async function resolveConfigHash(args: {
  configHash?: string;
  questions?: Record<string, unknown>;
  options?: Record<string, unknown>;
}): Promise<string> {
  if (args.configHash !== undefined) {
    return args.configHash;
  }
  if (args.questions !== undefined && args.options !== undefined) {
    const backendRevision = env.LAYA_BACKEND_REVISION ?? "v1";
    return await computeConfigHash(
      args.questions as Questions,
      args.options,
      backendRevision,
    );
  }
  throw new ConvexError(
    "Either configHash or both questions and options must be provided",
  );
}

async function readSingleDecision(
  ctx: QueryCtx,
  scope: string,
  index: string,
  activeConfigHash: string,
  docId: string,
) {
  const row = await ctx.db
    .query("decisions")
    .withIndex("by_scope_index_doc", (q) =>
      q.eq("scope", scope).eq("index", index).eq("docId", docId),
    )
    .unique();
  if (!row) {
    return {
      status: "missing" as const,
      needsReview: false,
      truncated: false,
    };
  }
  if (row.configHash !== activeConfigHash) {
    return {
      status: "stale" as const,
      needsReview: false,
      truncated: false,
    };
  }
  return {
    status: row.status,
    ...(row.answers !== undefined ? { answers: row.answers } : {}),
    needsReview: row.needsReview,
    truncated: row.truncated,
    ...(row.checkpoint !== undefined ? { checkpoint: row.checkpoint } : {}),
    ...(row.region !== undefined ? { region: row.region } : {}),
    ...(row.error !== undefined ? { error: row.error } : {}),
    ...(row.decidedAt !== undefined ? { decidedAt: row.decidedAt } : {}),
  };
}

function buildAnswerIndexQuery(
  ctx: QueryCtx,
  args: {
    scope: string;
    index: string;
    configHash: string;
    question: string;
    questionType: "choice" | "score" | "noul";
    filter: { label?: string; min?: number; max?: number };
    order?: "asc" | "desc";
  },
) {
  const { min, max, label } = args.filter;
  if (min !== undefined && !Number.isFinite(min)) {
    throw new ConvexError("Filter min must be a finite number");
  }
  if (max !== undefined && !Number.isFinite(max)) {
    throw new ConvexError("Filter max must be a finite number");
  }
  if (min !== undefined && max !== undefined && min > max) {
    throw new ConvexError("Invalid value bounds: min cannot exceed max");
  }

  if (args.questionType === "choice") {
    if (typeof label !== "string" || label.length === 0) {
      throw new ConvexError(
        `Choice question "${args.question}" requires a non-empty filter.label`,
      );
    }
    return ctx.db
      .query("answerIndex")
      .withIndex("by_label_value", (q) => {
        const prefix = q
          .eq("scope", args.scope)
          .eq("index", args.index)
          .eq("configHash", args.configHash)
          .eq("question", args.question)
          .eq("label", label);
        if (min !== undefined && max !== undefined) {
          return prefix.gte("value", min).lte("value", max);
        }
        if (min !== undefined) {
          return prefix.gte("value", min);
        }
        if (max !== undefined) {
          return prefix.lte("value", max);
        }
        return prefix;
      })
      .order(args.order ?? "desc");
  }

  if (label !== undefined) {
    throw new ConvexError(
      `Question "${args.question}" of type "${args.questionType}" does not support filter.label`,
    );
  }
  return ctx.db
    .query("answerIndex")
    .withIndex("by_value", (q) => {
      const prefix = q
        .eq("scope", args.scope)
        .eq("index", args.index)
        .eq("configHash", args.configHash)
        .eq("question", args.question);
      if (min !== undefined && max !== undefined) {
        return prefix.gte("value", min).lte("value", max);
      }
      if (min !== undefined) {
        return prefix.gte("value", min);
      }
      if (max !== undefined) {
        return prefix.lte("value", max);
      }
      return prefix;
    })
    .order(args.order ?? "desc");
}

/** Fetches the active decision state for a single document, returning `"missing"` or `"stale"` on miss/revision mismatch. */
export const get = query({
  args: {
    ...configArgsFields,
    docId: v.string(),
  },
  returns: decisionResultValidator,
  handler: async (ctx, args) => {
    const activeConfigHash = await resolveConfigHash(args);
    return await readSingleDecision(
      ctx,
      args.scope,
      args.index,
      activeConfigHash,
      args.docId,
    );
  },
});

/** Fetches active decision states for up to 256 documents aligned 1:1 with `docIds`. */
export const getMany = query({
  args: {
    ...configArgsFields,
    docIds: v.array(v.string()),
  },
  returns: v.array(decisionResultValidator),
  handler: async (ctx, args) => {
    if (args.docIds.length > MAX_GET_MANY_IDS) {
      throw new ConvexError(
        `getMany accepts at most ${MAX_GET_MANY_IDS} docIds (got ${args.docIds.length})`,
      );
    }
    const activeConfigHash = await resolveConfigHash(args);
    return await Promise.all(
      args.docIds.map((docId) =>
        readSingleDecision(
          ctx,
          args.scope,
          args.index,
          activeConfigHash,
          docId,
        ),
      ),
    );
  },
});

/** Lists indexed decisions for a question using cursor pagination, scoped by tenant and configHash. */
export const list = query({
  args: {
    ...configArgsFields,
    question: v.string(),
    questionType: v.union(
      v.literal("choice"),
      v.literal("score"),
      v.literal("noul"),
    ),
    filter: filterValidator,
    order: v.optional(v.union(v.literal("asc"), v.literal("desc"))),
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    page: v.array(answerIndexEntryValidator),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const activeConfigHash = await resolveConfigHash(args);
    const ordered = buildAnswerIndexQuery(ctx, {
      scope: args.scope,
      index: args.index,
      configHash: activeConfigHash,
      question: args.question,
      questionType: args.questionType,
      filter: args.filter,
      order: args.order,
    });
    const result = await ordered.paginate(args.paginationOpts);
    return {
      page: result.page.map((row) => ({
        docId: row.docId,
        label: row.label,
        value: row.value,
        answerConfidence: row.answerConfidence,
      })),
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});

/** Returns a bounded top-N leaderboard from `answerIndex` without cursor plumbing. */
export const top = query({
  args: {
    ...configArgsFields,
    question: v.string(),
    questionType: v.union(
      v.literal("choice"),
      v.literal("score"),
      v.literal("noul"),
    ),
    filter: filterValidator,
    order: v.optional(v.union(v.literal("asc"), v.literal("desc"))),
    limit: v.optional(v.number()),
  },
  returns: v.array(answerIndexEntryValidator),
  handler: async (ctx, args) => {
    const rawLimit = args.limit ?? DEFAULT_TOP_LIMIT;
    if (!Number.isInteger(rawLimit) || rawLimit <= 0) {
      throw new ConvexError("top limit must be a positive integer");
    }
    const effectiveLimit = Math.min(rawLimit, MAX_TOP_LIMIT);
    const activeConfigHash = await resolveConfigHash(args);
    const ordered = buildAnswerIndexQuery(ctx, {
      scope: args.scope,
      index: args.index,
      configHash: activeConfigHash,
      question: args.question,
      questionType: args.questionType,
      filter: args.filter,
      order: args.order,
    });
    const rows = await ordered.take(effectiveLimit);
    return rows.map((row) => ({
      docId: row.docId,
      label: row.label,
      value: row.value,
      answerConfidence: row.answerConfidence,
    }));
  },
});

/** Lists active-revision decisions flagged for human review ordered by `decidedAt` descending. */
export const needsReview = query({
  args: {
    ...configArgsFields,
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    page: v.array(reviewQueueEntryValidator),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const activeConfigHash = await resolveConfigHash(args);
    const result = await ctx.db
      .query("decisions")
      .withIndex("by_review", (q) =>
        q
          .eq("scope", args.scope)
          .eq("index", args.index)
          .eq("configHash", activeConfigHash)
          .eq("needsReview", true),
      )
      .order("desc")
      .paginate(args.paginationOpts);
    return {
      page: result.page.map((row) => ({
        docId: row.docId,
        status: row.status,
        ...(row.answers !== undefined ? { answers: row.answers } : {}),
        truncated: row.truncated,
        ...(row.checkpoint !== undefined ? { checkpoint: row.checkpoint } : {}),
        ...(row.decidedAt !== undefined ? { decidedAt: row.decidedAt } : {}),
      })),
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});

/** Deletes retired-revision `answerIndex` rows for `(scope, index)` in bounded batches. */
export const pruneStaleRevisions = mutation({
  args: {
    scope: v.string(),
    index: v.string(),
    activeConfigHash: v.optional(v.string()),
    questions: v.optional(v.record(v.string(), v.any())),
    options: v.optional(indexOptionsValidator),
    limit: v.optional(v.number()),
  },
  returns: v.object({
    deleted: v.number(),
    hasMore: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const rawLimit = args.limit ?? DEFAULT_PRUNE_LIMIT;
    if (!Number.isInteger(rawLimit) || rawLimit <= 0) {
      throw new ConvexError(
        "pruneStaleRevisions limit must be a positive integer",
      );
    }
    const effectiveLimit = Math.min(rawLimit, MAX_PRUNE_LIMIT);
    const activeConfigHash = await resolveConfigHash({
      configHash: args.activeConfigHash,
      questions: args.questions,
      options: args.options,
    });

    const lower = await ctx.db
      .query("answerIndex")
      .withIndex("by_value", (q) =>
        q
          .eq("scope", args.scope)
          .eq("index", args.index)
          .lt("configHash", activeConfigHash),
      )
      .take(effectiveLimit + 1);

    const remaining = effectiveLimit + 1 - lower.length;
    const upper =
      remaining > 0
        ? await ctx.db
            .query("answerIndex")
            .withIndex("by_value", (q) =>
              q
                .eq("scope", args.scope)
                .eq("index", args.index)
                .gt("configHash", activeConfigHash),
            )
            .take(remaining)
        : [];

    const candidates = [...lower, ...upper];
    const toDelete = candidates.slice(0, effectiveLimit);
    for (const row of toDelete) {
      await ctx.db.delete("answerIndex", row._id);
    }

    return {
      deleted: toDelete.length,
      hasMore: candidates.length > effectiveLimit,
    };
  },
});
