import type { FunctionHandle } from "convex/server";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel.js";
import { internalMutation, type MutationCtx } from "./_generated/server.js";
import { resolveMinConfidence } from "../shared/laya/buckets.js";
import type {
  AbstentionStatus,
  ChoiceAnswer,
  MinConfidence,
  NoulAnswer,
  Prediction,
  Questions,
  ScoreAnswer,
} from "../shared/laya/types.js";

const DELETE_PAGE_SIZE = 100;

const errorCategoryValidator = v.union(
  v.literal("validation"),
  v.literal("config"),
  v.literal("quota"),
  v.literal("rate_limited"),
  v.literal("timeout"),
  v.literal("upstream"),
  v.literal("contract"),
);

const outcomeValidator = v.union(
  v.object({
    decisionId: v.id("decisions"),
    generation: v.string(),
    preTruncated: v.boolean(),
    kind: v.literal("ok"),
    response: v.any(),
  }),
  v.object({
    decisionId: v.id("decisions"),
    generation: v.string(),
    preTruncated: v.boolean(),
    kind: v.literal("error"),
    error: v.object({
      category: errorCategoryValidator,
      status: v.optional(v.number()),
      message: v.string(),
    }),
  }),
);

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

function computeMaxProbability(
  type: "choice" | "score" | "noul",
  raw: ChoiceAnswer | ScoreAnswer | NoulAnswer,
): number {
  if (type === "noul") {
    const p = (raw as NoulAnswer).noul;
    return Math.max(p, 1 - p);
  }
  const probs = Object.values(
    (raw as ChoiceAnswer | ScoreAnswer).probabilities,
  );
  return probs.length > 0 ? Math.max(...probs) : 0;
}

interface IndexCandidate {
  question: string;
  label: string;
  value: number;
  answerConfidence: number;
}

function evaluateAnswers(
  prediction: Prediction<Questions>,
  questions: Questions,
  options: {
    minConfidence?: MinConfidence;
    confidenceMetric?: "confidence" | "maxProbability";
    reviewOnTruncated: boolean;
    reviewOnUnevaluated: boolean;
  },
  preTruncated: boolean,
): {
  normalizedAnswers: Record<string, unknown>;
  needsReview: boolean;
  truncated: boolean;
  indexRows: IndexCandidate[];
} {
  const truncated = Boolean(prediction.usage?.truncated || preTruncated);
  const truncatedQuestions = new Set(
    prediction.usage?.truncated_questions ?? [],
  );
  const normalizedAnswers: Record<string, unknown> = {};
  const indexRows: IndexCandidate[] = [];
  let needsReview = truncated && options.reviewOnTruncated;

  for (const key of Object.keys(questions)) {
    const qSpec = questions[key];
    const rawAns = prediction.answers[key] as
      ChoiceAnswer | ScoreAnswer | NoulAnswer;
    const maxProbability = computeMaxProbability(qSpec.type, rawAns);
    const gatingScore =
      options.confidenceMetric === "maxProbability"
        ? maxProbability
        : rawAns.confidence;
    const threshold = resolveMinConfidence(options.minConfidence, qSpec);

    let abstention: AbstentionStatus | undefined = rawAns.abstention;
    if (abstention === "unevaluated") {
      if (options.reviewOnUnevaluated) {
        needsReview = true;
      }
    } else if (
      abstention === "abstained" ||
      (threshold !== undefined && gatingScore < threshold)
    ) {
      abstention = "abstained";
      needsReview = true;
    } else if (threshold !== undefined && abstention === undefined) {
      abstention = "passed";
    }

    const isAbstained = abstention === "abstained";
    const isUnevaluatedGated =
      abstention === "unevaluated" && options.reviewOnUnevaluated;
    const isTruncatedGated =
      options.reviewOnTruncated &&
      (preTruncated ||
        (Boolean(prediction.usage?.truncated) &&
          (truncatedQuestions.size === 0 || truncatedQuestions.has(key))));

    if (qSpec.type === "score") {
      const scoreAns = rawAns as ScoreAnswer;
      const roundedIdx = Math.round(scoreAns.score);
      const level =
        scoreAns.level ??
        scoreAns.legend?.[String(roundedIdx)] ??
        qSpec.criteria[roundedIdx];
      normalizedAnswers[key] = {
        ...scoreAns,
        ...(level !== undefined ? { level } : {}),
        maxProbability,
        ...(abstention !== undefined ? { abstention } : {}),
      };
      if (!isAbstained && !isUnevaluatedGated && !isTruncatedGated) {
        indexRows.push({
          question: key,
          label: level ?? String(roundedIdx),
          value: scoreAns.score,
          answerConfidence: scoreAns.confidence,
        });
      }
      continue;
    }

    if (qSpec.type === "choice") {
      const choiceAns = rawAns as ChoiceAnswer;
      normalizedAnswers[key] = {
        ...choiceAns,
        maxProbability,
        ...(abstention !== undefined ? { abstention } : {}),
      };
      if (!isAbstained && !isUnevaluatedGated && !isTruncatedGated) {
        indexRows.push({
          question: key,
          label: choiceAns.choice,
          value: choiceAns.probabilities[choiceAns.choice] ?? 0,
          answerConfidence: choiceAns.confidence,
        });
      }
      continue;
    }

    const noulAns = rawAns as NoulAnswer;
    normalizedAnswers[key] = {
      ...noulAns,
      maxProbability,
      ...(abstention !== undefined ? { abstention } : {}),
    };
    if (!isAbstained && !isUnevaluatedGated && !isTruncatedGated) {
      indexRows.push({
        question: key,
        label: noulAns.noul >= 0.5 ? "yes" : "no",
        value: noulAns.noul,
        answerConfidence: noulAns.confidence,
      });
    }
  }

  return { normalizedAnswers, needsReview, truncated, indexRows };
}

/**
 * Atomically publishes validated batch results, enforces generation checks,
 * deletes ephemeral `pendingInputs`, updates `answerIndex` and `usageCounters`.
 */
export const applyResults = internalMutation({
  args: {
    batchId: v.id("batches"),
    scope: v.string(),
    index: v.string(),
    configHash: v.string(),
    outcomes: v.array(outcomeValidator),
    totalInputTokens: v.number(),
    region: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const batchRow = await ctx.db.get("batches", args.batchId);
    if (batchRow) {
      await ctx.db.delete("batches", args.batchId);
    }

    const indexRow = await ctx.db
      .query("indexes")
      .withIndex("by_name_config", (q) =>
        q.eq("name", args.index).eq("configHash", args.configHash),
      )
      .unique();

    const now = Date.now();

    for (const outcome of args.outcomes) {
      const decision = await ctx.db.get("decisions", outcome.decisionId);
      if (!decision || decision.generation !== outcome.generation) {
        continue;
      }

      await deletePendingInputsForDecision(ctx, decision._id);
      await deleteAnswerIndexRows(
        ctx,
        decision.scope,
        decision.index,
        decision.docId,
      );

      if (outcome.kind === "error") {
        await ctx.db.patch("decisions", decision._id, {
          status: "failed",
          batchId: undefined,
          answers: undefined,
          needsReview: false,
          checkpoint: undefined,
          region: args.region,
          externalId: undefined,
          error: outcome.error,
          decidedAt: now,
        });
        continue;
      }

      if (!indexRow) {
        await ctx.db.patch("decisions", decision._id, {
          status: "failed",
          batchId: undefined,
          error: {
            category: "config",
            message: "Missing index definition during result publication",
          },
          decidedAt: now,
        });
        continue;
      }

      const prediction = outcome.response as Prediction<Questions>;
      const questions = indexRow.questions as Questions;
      const evaluated = evaluateAnswers(
        prediction,
        questions,
        indexRow.options,
        outcome.preTruncated,
      );

      await ctx.db.patch("decisions", decision._id, {
        status: "decided",
        batchId: undefined,
        error: undefined,
        answers: evaluated.normalizedAnswers,
        needsReview: evaluated.needsReview,
        truncated: evaluated.truncated,
        checkpoint: prediction.routing?.model,
        region: args.region,
        externalId: prediction.id,
        decidedAt: now,
      });

      for (const idxRow of evaluated.indexRows) {
        await ctx.db.insert("answerIndex", {
          scope: decision.scope,
          index: decision.index,
          configHash: decision.configHash,
          docId: decision.docId,
          question: idxRow.question,
          label: idxRow.label,
          value: idxRow.value,
          answerConfidence: idxRow.answerConfidence,
        });
      }

      if (indexRow.options.onDecidedHandle) {
        await ctx.scheduler.runAfter(
          0,
          indexRow.options.onDecidedHandle as FunctionHandle<"mutation">,
          {
            scope: decision.scope,
            index: decision.index,
            docId: decision.docId,
            answers: evaluated.normalizedAnswers,
            needsReview: evaluated.needsReview,
            truncated: evaluated.truncated,
            ...(args.region !== undefined ? { region: args.region } : {}),
          },
        );
      }
    }

    if (args.outcomes.length > 0 || args.totalInputTokens > 0) {
      const dayUtc = new Date(now).toISOString().slice(0, 10);
      const existingUsage = await ctx.db
        .query("usageCounters")
        .withIndex("by_day_scope", (q) =>
          q.eq("dayUtc", dayUtc).eq("scope", args.scope),
        )
        .unique();
      if (existingUsage) {
        await ctx.db.patch("usageCounters", existingUsage._id, {
          inputTokens: existingUsage.inputTokens + args.totalInputTokens,
          requests: existingUsage.requests + 1,
        });
      } else {
        await ctx.db.insert("usageCounters", {
          dayUtc,
          scope: args.scope,
          inputTokens: args.totalInputTokens,
          requests: 1,
        });
      }
    }

    return null;
  },
});
