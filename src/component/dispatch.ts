import { Workpool } from "@convex-dev/workpool";
import { v } from "convex/values";
import { components, internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import { internalMutation } from "./_generated/server.js";
import { MAX_BATCH_REQUESTS, measureUtf8Bytes } from "../shared/limits.js";

const SCAN_LIMIT = 256;
const SAFE_BATCH_BODY_BYTES = 490_000;
const LEASE_DURATION_MS = 10 * 60 * 1000;
const DEFAULT_MAX_PARALLELISM = 2;
const DEFAULT_MAX_ATTEMPTS = 5;
const REQUEST_WRAPPER_OVERHEAD_BYTES = 64;

interface PendingGroupItem {
  decision: Doc<"decisions">;
  inputBytes: number;
}

/**
 * Single-flight batch dispatcher claiming pending decisions by
 * `(scope, index, configHash)` within Laya Studio size limits and queueing
 * Workpool execution.
 */
export const drain = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    const state = await ctx.db
      .query("dispatcherState")
      .withIndex("by_key", (q) => q.eq("key", "singleton"))
      .unique();

    const maxParallelism = state?.maxParallelism ?? DEFAULT_MAX_PARALLELISM;
    const maxAttempts = state?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    const maxDailyInputTokens = state?.maxDailyInputTokens;

    if (state) {
      await ctx.db.patch("dispatcherState", state._id, {
        scheduled: false,
        lastRunAt: now,
      });
    }

    const pendingRows = await ctx.db
      .query("decisions")
      .withIndex("by_dispatch", (q) => q.eq("status", "pending"))
      .take(SCAN_LIMIT);

    if (pendingRows.length === 0) {
      return null;
    }

    const dayUtc = new Date(now).toISOString().slice(0, 10);
    const budgetBlockedScopes = new Map<string, boolean>();
    const groups = new Map<
      string,
      {
        scope: string;
        index: string;
        configHash: string;
        items: PendingGroupItem[];
      }
    >();

    for (const row of pendingRows) {
      if (maxDailyInputTokens !== undefined) {
        let blocked = budgetBlockedScopes.get(row.scope);
        if (blocked === undefined) {
          const counter = await ctx.db
            .query("usageCounters")
            .withIndex("by_day_scope", (q) =>
              q.eq("dayUtc", dayUtc).eq("scope", row.scope),
            )
            .unique();
          blocked = (counter?.inputTokens ?? 0) >= maxDailyInputTokens;
          budgetBlockedScopes.set(row.scope, blocked);
          if (blocked) {
            console.warn(
              `convex-laya: daily token budget reached for scope "${row.scope}" on ${dayUtc}`,
            );
          }
        }
        if (blocked) {
          continue;
        }
      }

      const pendingInput = await ctx.db
        .query("pendingInputs")
        .withIndex("by_decision", (q) => q.eq("decisionId", row._id))
        .first();
      if (!pendingInput || pendingInput.generation !== row.generation) {
        continue;
      }

      const groupKey = `${row.scope}\0${row.index}\0${row.configHash}`;
      let group = groups.get(groupKey);
      if (!group) {
        group = {
          scope: row.scope,
          index: row.index,
          configHash: row.configHash,
          items: [],
        };
        groups.set(groupKey, group);
      }
      group.items.push({
        decision: row,
        inputBytes: measureUtf8Bytes(pendingInput.serializedState),
      });
    }

    if (groups.size === 0) {
      return null;
    }

    const pool = new Workpool(components.workpool, {
      maxParallelism,
      retryActionsByDefault: false,
    });

    let dispatchedBatches = 0;

    for (const group of groups.values()) {
      const indexRow = await ctx.db
        .query("indexes")
        .withIndex("by_name_config", (q) =>
          q.eq("name", group.index).eq("configHash", group.configHash),
        )
        .unique();
      if (!indexRow) {
        continue;
      }

      const maxBatchCount = Math.max(
        1,
        Math.min(
          indexRow.options.batchSize ?? MAX_BATCH_REQUESTS,
          MAX_BATCH_REQUESTS,
        ),
      );
      const perItemOverheadBytes =
        measureUtf8Bytes(JSON.stringify(indexRow.questions)) +
        REQUEST_WRAPPER_OVERHEAD_BYTES;

      let currentItems: Array<{
        decision: Doc<"decisions">;
        totalBytes: number;
      }> = [];
      let currentBytes = 32;

      const flushBatch = async () => {
        if (currentItems.length === 0) return;
        const batchItems: Array<{
          decisionId: Id<"decisions">;
          generation: string;
        }> = currentItems.map(({ decision }) => ({
          decisionId: decision._id,
          generation: decision.generation,
        }));
        const batchId = await ctx.db.insert("batches", {
          scope: group.scope,
          index: group.index,
          configHash: group.configHash,
          items: batchItems,
          leaseExpiresAt: now + LEASE_DURATION_MS,
          attempt: 1,
        });
        for (const { decision } of currentItems) {
          await ctx.db.patch("decisions", decision._id, {
            status: "inflight",
            batchId,
            attempts: decision.attempts + 1,
          });
        }
        await pool.enqueueAction(ctx, internal.call.callLaya, {
          batchId,
          maxAttempts,
        });
        dispatchedBatches++;
        currentItems = [];
        currentBytes = 32;
      };

      for (const item of group.items) {
        const itemBytes = item.inputBytes + perItemOverheadBytes;
        const wouldExceedCount = currentItems.length >= maxBatchCount;
        const wouldExceedBytes =
          currentItems.length > 0 &&
          currentBytes + itemBytes > SAFE_BATCH_BODY_BYTES;
        if (wouldExceedCount || wouldExceedBytes) {
          await flushBatch();
        }
        currentItems.push({ decision: item.decision, totalBytes: itemBytes });
        currentBytes += itemBytes;
      }
      await flushBatch();
    }

    if (pendingRows.length === SCAN_LIMIT && dispatchedBatches > 0 && state) {
      await ctx.db.patch("dispatcherState", state._id, { scheduled: true });
      await ctx.scheduler.runAfter(0, internal.dispatch.drain, {});
    }

    return null;
  },
});
