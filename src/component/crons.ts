import { cronJobs } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { internalMutation, type MutationCtx } from "./_generated/server.js";

const DEFAULT_MAX_ATTEMPTS = 5;
const RECOVERY_BATCH_LIMIT = 100;
const DELETE_PAGE_SIZE = 100;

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

/**
 * Recovers expired batch leases by re-queueing inflight decisions under
 * `maxAttempts` or marking exhausted decisions failed and deleting inputs.
 */
export const recoverExpiredLeases = internalMutation({
  args: {
    now: v.optional(v.number()),
  },
  returns: v.object({
    requeued: v.number(),
    failed: v.number(),
  }),
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const state = await ctx.db
      .query("dispatcherState")
      .withIndex("by_key", (q) => q.eq("key", "singleton"))
      .unique();
    const maxAttempts = state?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;

    const expiredBatches = await ctx.db
      .query("batches")
      .withIndex("by_lease", (q) => q.lt("leaseExpiresAt", now))
      .take(RECOVERY_BATCH_LIMIT);

    let requeued = 0;
    let failed = 0;

    for (const batch of expiredBatches) {
      await ctx.db.delete("batches", batch._id);
      for (const entry of batch.items) {
        const decision = await ctx.db.get("decisions", entry.decisionId);
        if (
          !decision ||
          decision.generation !== entry.generation ||
          decision.status !== "inflight"
        ) {
          continue;
        }
        if (decision.attempts < maxAttempts) {
          await ctx.db.patch("decisions", decision._id, {
            status: "pending",
            batchId: undefined,
          });
          requeued++;
        } else {
          await deletePendingInputsForDecision(ctx, decision._id);
          await ctx.db.patch("decisions", decision._id, {
            status: "failed",
            batchId: undefined,
            error: {
              category: "timeout",
              message: "Inference timed out after max attempts",
            },
            decidedAt: now,
          });
          failed++;
        }
      }
    }

    if (requeued > 0) {
      if (!state) {
        await ctx.db.insert("dispatcherState", {
          key: "singleton",
          scheduled: true,
          lastRunAt: 0,
        });
        await ctx.scheduler.runAfter(0, internal.dispatch.drain, {});
      } else if (!state.scheduled) {
        await ctx.db.patch("dispatcherState", state._id, { scheduled: true });
        await ctx.scheduler.runAfter(0, internal.dispatch.drain, {});
      }
    }

    return { requeued, failed };
  },
});

const crons = cronJobs();

crons.interval(
  "recover expired laya batch leases",
  { minutes: 5 },
  internal.crons.recoverExpiredLeases,
  {},
);

export default crons;
