import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  indexes: defineTable({
    name: v.string(),
    configHash: v.string(),
    backendRevision: v.string(),
    questions: v.any(),
    options: v.object({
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
    }),
    updatedAt: v.number(),
  }).index("by_name_config", ["name", "configHash"]),

  decisions: defineTable({
    scope: v.string(),
    index: v.string(),
    docId: v.string(),
    configHash: v.string(),
    inputHash: v.string(),
    generation: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("inflight"),
      v.literal("decided"),
      v.literal("failed"),
    ),
    batchId: v.optional(v.id("batches")),
    attempts: v.number(),
    answers: v.optional(v.any()),
    needsReview: v.boolean(),
    truncated: v.boolean(),
    checkpoint: v.optional(v.string()),
    region: v.optional(v.string()),
    externalId: v.optional(v.string()),
    error: v.optional(
      v.object({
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
      }),
    ),
    decidedAt: v.optional(v.number()),
  })
    .index("by_scope_index_doc", ["scope", "index", "docId"])
    .index("by_dispatch", ["status", "scope", "index", "configHash"])
    .index("by_review", [
      "scope",
      "index",
      "configHash",
      "needsReview",
      "decidedAt",
    ]),

  pendingInputs: defineTable({
    decisionId: v.id("decisions"),
    generation: v.string(),
    serializedState: v.string(),
    preTruncated: v.boolean(),
  }).index("by_decision", ["decisionId"]),

  answerIndex: defineTable({
    scope: v.string(),
    index: v.string(),
    configHash: v.string(),
    docId: v.string(),
    question: v.string(),
    label: v.string(),
    value: v.number(),
    answerConfidence: v.number(),
  })
    .index("by_label_value", [
      "scope",
      "index",
      "configHash",
      "question",
      "label",
      "value",
    ])
    .index("by_value", ["scope", "index", "configHash", "question", "value"])
    .index("by_scope_index_doc", ["scope", "index", "docId"]),

  batches: defineTable({
    scope: v.string(),
    index: v.string(),
    configHash: v.string(),
    items: v.array(
      v.object({
        decisionId: v.id("decisions"),
        generation: v.string(),
      }),
    ),
    leaseExpiresAt: v.number(),
    attempt: v.number(),
  }).index("by_lease", ["leaseExpiresAt"]),

  dispatcherState: defineTable({
    key: v.literal("singleton"),
    scheduled: v.boolean(),
    lastRunAt: v.number(),
    maxParallelism: v.optional(v.number()),
    maxAttempts: v.optional(v.number()),
    maxDailyInputTokens: v.optional(v.number()),
  }).index("by_key", ["key"]),

  usageCounters: defineTable({
    dayUtc: v.string(),
    scope: v.string(),
    inputTokens: v.number(),
    requests: v.number(),
  }).index("by_day_scope", ["dayUtc", "scope"]),
});
