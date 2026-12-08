import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineTestApp } from "convex-test";
import {
  defineSchema,
  defineTable,
  type DataModelFromSchemaDefinition,
  type GenericDatabaseWriter,
} from "convex/server";
import { v } from "convex/values";
import {
  customCtx,
  customMutation,
} from "convex-helpers/server/customFunctions";
import { Triggers } from "convex-helpers/server/triggers";
import {
  choice,
  FakeLayaTransport,
  Laya,
  MAX_STATE_CHARS,
  noul,
  score,
  setLayaTransportOverride,
} from "../../src/client/index.js";
import componentSchema from "../../src/component/schema.js";
import layaTest from "../../src/test.js";

type ComponentDataModel = DataModelFromSchemaDefinition<typeof componentSchema>;

function runInLaya<R>(
  t: { run: unknown },
  fn: (ctx: { db: GenericDatabaseWriter<ComponentDataModel> }) => Promise<R>,
): Promise<R> {
  return (
    t as unknown as {
      runInComponent: (
        name: string,
        handler: (ctx: {
          db: GenericDatabaseWriter<ComponentDataModel>;
        }) => Promise<R>,
      ) => Promise<R>;
    }
  ).runInComponent("laya", fn);
}

const hostSchema = defineSchema({
  tickets: defineTable({
    tenantId: v.string(),
    subject: v.string(),
    body: v.string(),
    internalNote: v.optional(v.string()),
  }),
});

type HostDataModel = DataModelFromSchemaDefinition<typeof hostSchema>;

const app = defineTestApp({
  schema: hostSchema,
  components: { laya: layaTest },
});

const laya = new Laya<HostDataModel>(app.components.laya);

const ticketDecisions = laya.index("tickets", {
  state: ({ subject, body }) => ({ subject, body }),
  scope: (doc) => doc.tenantId,
  questions: {
    department: choice("Which team?", {
      billing: "Invoices and refunds",
      tech: "Bugs and outages",
    }),
    urgency: score("Urgency?", ["low", "medium", "high"]),
    refund: noul("Asking for a refund?"),
  },
});

const truncatedDecisions = laya.index("tickets", {
  state: ({ subject, body }) => ({ subject, body }),
  scope: (doc) => doc.tenantId,
  questions: {
    refund: noul("Asking for a refund?"),
  },
  oversizedState: "truncate",
});

const triggers = new Triggers<HostDataModel>();
triggers.register("tickets", ticketDecisions.trigger());
const triggeredMutation = customMutation(
  app.mutation,
  customCtx(triggers.wrapDB),
);

const { api, createTest } = app.defineModules({
  tickets: {
    createExplicit: app.mutation({
      args: {
        tenantId: v.string(),
        subject: v.string(),
        body: v.string(),
      },
      returns: v.id("tickets"),
      handler: async (ctx, args) => {
        const docId = await ctx.db.insert("tickets", args);
        const doc = (await ctx.db.get(docId))!;
        await ticketDecisions.enqueue(ctx, { docId, doc });
        return docId;
      },
    }),
    updateExplicit: app.mutation({
      args: {
        docId: v.id("tickets"),
        subject: v.optional(v.string()),
        body: v.optional(v.string()),
        internalNote: v.optional(v.string()),
      },
      returns: v.any(),
      handler: async (ctx, { docId, ...patch }) => {
        await ctx.db.patch(docId, patch);
        const doc = (await ctx.db.get(docId))!;
        return await ticketDecisions.enqueue(ctx, { docId, doc });
      },
    }),
    retryExplicit: app.mutation({
      args: { docId: v.id("tickets") },
      returns: v.any(),
      handler: async (ctx, { docId }) => {
        const doc = (await ctx.db.get(docId))!;
        return await ticketDecisions.retry(ctx, { docId, doc });
      },
    }),
    removeExplicit: app.mutation({
      args: { docId: v.id("tickets"), scope: v.string() },
      returns: v.object({ removed: v.boolean() }),
      handler: async (ctx, { docId, scope }) => {
        await ctx.db.delete(docId);
        return await ticketDecisions.remove(ctx, { docId, scope });
      },
    }),
    createTruncated: app.mutation({
      args: {
        tenantId: v.string(),
        subject: v.string(),
        body: v.string(),
      },
      returns: v.any(),
      handler: async (ctx, args) => {
        const docId = await ctx.db.insert("tickets", args);
        const doc = (await ctx.db.get(docId))!;
        return await truncatedDecisions.enqueue(ctx, { docId, doc });
      },
    }),
    createTriggered: triggeredMutation({
      args: {
        tenantId: v.string(),
        subject: v.string(),
        body: v.string(),
      },
      returns: v.id("tickets"),
      handler: async (ctx, args) => {
        return await ctx.db.insert("tickets", args);
      },
    }),
    updateTriggered: triggeredMutation({
      args: {
        docId: v.id("tickets"),
        subject: v.optional(v.string()),
        internalNote: v.optional(v.string()),
      },
      returns: v.null(),
      handler: async (ctx, { docId, ...patch }) => {
        await ctx.db.patch(docId, patch);
        return null;
      },
    }),
    deleteTriggered: triggeredMutation({
      args: { docId: v.id("tickets") },
      returns: v.null(),
      handler: async (ctx, { docId }) => {
        await ctx.db.delete(docId);
        return null;
      },
    }),
  },
});

describe("Component schema and transactional write path", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setLayaTransportOverride(
      new FakeLayaTransport({
        predictBatch: async (reqs) => ({
          data: reqs.map((_, i) => ({
            ok: true,
            data: {
              id: `dec_enq_${i}`,
              model: "laya-rl-agent",
              answers: {
                department: {
                  type: "choice",
                  choice: "billing",
                  probabilities: { billing: 0.9, tech: 0.1 },
                  confidence: 0.85,
                },
                urgency: {
                  type: "score",
                  score: 1,
                  legend: { "0": "low", "1": "medium", "2": "high" },
                  probabilities: { "0": 0.1, "1": 0.8, "2": 0.1 },
                  confidence: 0.8,
                },
                refund: {
                  type: "noul",
                  noul: 0.85,
                  confidence: 0.85,
                },
              },
              usage: { input_tokens: 20, output_tokens: 0 },
            },
          })),
        }),
      }),
    );
  });

  afterEach(() => {
    setLayaTransportOverride(null);
    vi.useRealTimers();
  });

  it("enqueues pending decision, pendingInputs, indexes, and single-flight dispatcherState", async () => {
    const t = createTest();
    const docId = await t.mutation(api.tickets.createExplicit, {
      tenantId: "acme",
      subject: "Duplicate charge",
      body: "Charged twice on invoice #1",
    });

    const state = await runInLaya(t, async (ctx) => {
      const decisions = await ctx.db.query("decisions").collect();
      const pendingInputs = await ctx.db.query("pendingInputs").collect();
      const indexes = await ctx.db.query("indexes").collect();
      const dispatcher = await ctx.db.query("dispatcherState").collect();
      return { decisions, pendingInputs, indexes, dispatcher };
    });

    expect(state.decisions).toHaveLength(1);
    expect(state.decisions[0]).toMatchObject({
      scope: "acme",
      index: "tickets",
      docId,
      status: "pending",
      attempts: 0,
      needsReview: false,
      truncated: false,
    });
    expect(state.pendingInputs).toHaveLength(1);
    expect(state.pendingInputs[0].generation).toBe(
      state.decisions[0].generation,
    );
    expect(state.indexes).toHaveLength(1);
    expect(state.dispatcher).toHaveLength(1);
    expect(state.dispatcher[0].scheduled).toBe(true);

    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const afterDrain = await runInLaya(t, async (ctx) => {
      return await ctx.db.query("dispatcherState").unique();
    });
    expect(afterDrain?.scheduled).toBe(false);
    expect(afterDrain?.lastRunAt).toBeGreaterThan(0);
  });

  it("deduplicates identical projected state and unrelated field edits, while invalidating on projected edits", async () => {
    const t = createTest();
    const docId = await t.mutation(api.tickets.createExplicit, {
      tenantId: "acme",
      subject: "Login broken",
      body: "Cannot sign in",
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const first = await runInLaya(t, async (ctx) => {
      return await ctx.db.query("decisions").unique();
    });

    const unrelated = await t.mutation(api.tickets.updateExplicit, {
      docId,
      internalNote: "Assigned to tier-1",
    });
    expect(unrelated.status).toBe("deduped");
    expect(unrelated.generation).toBe(first!.generation);

    // Seed stale answerIndex row to verify projected edit clears it immediately.
    await runInLaya(t, async (ctx) => {
      await ctx.db.insert("answerIndex", {
        scope: "acme",
        index: "tickets",
        configHash: first!.configHash,
        docId,
        question: "department",
        label: "tech",
        value: 0.9,
        answerConfidence: 0.9,
      });
    });

    const changed = await t.mutation(api.tickets.updateExplicit, {
      docId,
      subject: "Refund requested instead",
    });
    expect(changed.status).toBe("enqueued");
    expect(changed.generation).not.toBe(first!.generation);

    const afterEdit = await runInLaya(t, async (ctx) => {
      const answerRows = await ctx.db.query("answerIndex").collect();
      const pendingRows = await ctx.db.query("pendingInputs").collect();
      const decision = await ctx.db.query("decisions").unique();
      return { answerRows, pendingRows, decision };
    });
    expect(afterEdit.answerRows).toHaveLength(0);
    expect(afterEdit.pendingRows).toHaveLength(1);
    expect(afterEdit.pendingRows[0].generation).toBe(changed.generation);
    expect(afterEdit.decision?.generation).toBe(changed.generation);

    await t.finishAllScheduledFunctions(vi.runAllTimers);
  });

  it("atomically cleans up all tables on remove() and bypasses dedup on retry()", async () => {
    const t = createTest();
    const docId = await t.mutation(api.tickets.createExplicit, {
      tenantId: "beta",
      subject: "Upgrade question",
      body: "Annual plan pricing",
    });

    const beforeRetry = await runInLaya(t, async (ctx) => {
      const row = (await ctx.db.query("decisions").unique())!;
      await ctx.db.patch(row._id, { attempts: 3, status: "failed" });
      await ctx.db.insert("answerIndex", {
        scope: "beta",
        index: "tickets",
        configHash: row.configHash,
        docId,
        question: "department",
        label: "sales",
        value: 0.85,
        answerConfidence: 0.85,
      });
      return row;
    });

    const retried = await t.mutation(api.tickets.retryExplicit, { docId });
    expect(retried.status).toBe("enqueued");
    expect(retried.generation).not.toBe(beforeRetry.generation);

    const afterRetry = await runInLaya(t, async (ctx) => {
      return await ctx.db.query("decisions").unique();
    });
    expect(afterRetry?.attempts).toBe(0);
    expect(afterRetry?.status).toBe("pending");

    const removed = await t.mutation(api.tickets.removeExplicit, {
      docId,
      scope: "beta",
    });
    expect(removed).toEqual({ removed: true });

    const remaining = await runInLaya(t, async (ctx) => ({
      decisions: await ctx.db.query("decisions").collect(),
      pendingInputs: await ctx.db.query("pendingInputs").collect(),
      answerIndex: await ctx.db.query("answerIndex").collect(),
    }));
    expect(remaining.decisions).toHaveLength(0);
    expect(remaining.pendingInputs).toHaveLength(0);
    expect(remaining.answerIndex).toHaveLength(0);

    await t.finishAllScheduledFunctions(vi.runAllTimers);
  });

  it("enforces oversizedState fail vs truncate policies", async () => {
    const t = createTest();
    const hugeBody = "x".repeat(MAX_STATE_CHARS + 500);

    await t.mutation(api.tickets.createExplicit, {
      tenantId: "acme",
      subject: "Too big",
      body: hugeBody,
    });
    const failedState = await runInLaya(t, async (ctx) => ({
      decisions: await ctx.db.query("decisions").collect(),
      pendingInputs: await ctx.db.query("pendingInputs").collect(),
    }));
    expect(failedState.decisions).toHaveLength(1);
    expect(failedState.decisions[0].status).toBe("failed");
    expect(failedState.decisions[0].error?.category).toBe("validation");
    expect(failedState.pendingInputs).toHaveLength(0);

    const truncatedRes = await t.mutation(api.tickets.createTruncated, {
      tenantId: "acme2",
      subject: "Truncated",
      body: hugeBody,
    });
    expect(truncatedRes.status).toBe("enqueued");

    const truncState = await runInLaya(t, async (ctx) => {
      const pending = await ctx.db.query("pendingInputs").collect();
      return { pending };
    });
    expect(truncState.pending).toHaveLength(1);
    expect(truncState.pending[0].preTruncated).toBe(true);
    expect(truncState.pending[0].serializedState.length).toBe(MAX_STATE_CHARS);

    await t.finishAllScheduledFunctions(vi.runAllTimers);
  });

  it("integrates with convex-helpers Triggers on insert, update, and delete", async () => {
    const t = createTest();
    const docId = await t.mutation(api.tickets.createTriggered, {
      tenantId: "trig",
      subject: "Auto trigger",
      body: "Created via Triggers",
    });

    const afterInsert = await runInLaya(t, async (ctx) =>
      ctx.db.query("decisions").unique(),
    );
    expect(afterInsert?.scope).toBe("trig");
    expect(afterInsert?.status).toBe("pending");

    await t.mutation(api.tickets.updateTriggered, {
      docId,
      internalNote: "Should dedup",
    });
    const afterUnrelatedUpdate = await runInLaya(t, async (ctx) =>
      ctx.db.query("decisions").unique(),
    );
    expect(afterUnrelatedUpdate?.generation).toBe(afterInsert?.generation);

    await t.mutation(api.tickets.updateTriggered, {
      docId,
      subject: "Edited subject via Triggers",
    });
    const afterProjectedUpdate = await runInLaya(t, async (ctx) =>
      ctx.db.query("decisions").unique(),
    );
    expect(afterProjectedUpdate?.generation).not.toBe(afterInsert?.generation);

    await t.mutation(api.tickets.deleteTriggered, { docId });
    const afterDelete = await runInLaya(t, async (ctx) => ({
      decisions: await ctx.db.query("decisions").collect(),
      pendingInputs: await ctx.db.query("pendingInputs").collect(),
    }));
    expect(afterDelete.decisions).toHaveLength(0);
    expect(afterDelete.pendingInputs).toHaveLength(0);

    await t.finishAllScheduledFunctions(vi.runAllTimers);
  });
});
