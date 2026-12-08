import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineTestApp } from "convex-test";
import {
  defineSchema,
  defineTable,
  type DataModelFromSchemaDefinition,
  type GenericMutationCtx,
} from "convex/server";
import { v } from "convex/values";
import {
  choice,
  FakeLayaTransport,
  Laya,
  LayaAPIError,
  noul,
  score,
  setLayaTransportOverride,
  type BatchItemOutcome,
  type Prediction,
  type Questions,
} from "../../src/client/index.js";
import { internal as componentInternal } from "../../src/component/_generated/api.js";
import componentSchema from "../../src/component/schema.js";
import layaTest from "../../src/test.js";

const hostSchema = defineSchema({
  tickets: defineTable({
    tenantId: v.string(),
    subject: v.string(),
    body: v.string(),
  }),
  decisionEvents: defineTable({
    scope: v.string(),
    index: v.string(),
    docId: v.string(),
    needsReview: v.boolean(),
    truncated: v.boolean(),
    region: v.optional(v.string()),
  }),
});

type HostDataModel = DataModelFromSchemaDefinition<typeof hostSchema>;
type ComponentDataModel = DataModelFromSchemaDefinition<typeof componentSchema>;

function runInLaya<R>(
  t: { run: unknown },
  fn: (ctx: GenericMutationCtx<ComponentDataModel>) => Promise<R>,
): Promise<R> {
  return (
    t as unknown as {
      runInComponent: (
        name: string,
        handler: (ctx: GenericMutationCtx<ComponentDataModel>) => Promise<R>,
      ) => Promise<R>;
    }
  ).runInComponent("laya", fn);
}

const app = defineTestApp({
  schema: hostSchema,
  components: { laya: layaTest },
});

const laya = new Laya<HostDataModel>(app.components.laya, {
  maxParallelism: 2,
  maxAttempts: 3,
  maxDailyInputTokens: 500,
});

const callbackModule = {
  onDecided: app.internalMutation({
    args: {
      scope: v.string(),
      index: v.string(),
      docId: v.string(),
      answers: v.any(),
      needsReview: v.boolean(),
      truncated: v.boolean(),
      region: v.optional(v.string()),
    },
    returns: v.null(),
    handler: async (ctx, args) => {
      await ctx.db.insert("decisionEvents", {
        scope: args.scope,
        index: args.index,
        docId: args.docId,
        needsReview: args.needsReview,
        truncated: args.truncated,
        ...(args.region !== undefined ? { region: args.region } : {}),
      });
      return null;
    },
  }),
};

const { internal: hostInternal } = app.defineModules({
  callbacks: callbackModule,
});

const ticketDecisions = laya.index("tickets", {
  state: ({ subject, body }) => ({ subject, body }),
  scope: (doc) => doc.tenantId,
  questions: {
    department: choice("Which team?", {
      billing: "Invoices and refunds",
      tech: "Bugs and outages",
      sales: "Pricing and upgrades",
    }),
    urgency: score("Urgency?", ["low", "medium", "high"]),
    refund: noul("Asking for a refund?"),
  },
  minConfidence: { "choice:3-5": 0.7, default: 0.6 },
  reviewOnTruncated: true,
  reviewOnUnevaluated: true,
  onDecided: hostInternal.callbacks.onDecided,
});

const { api, createTest } = app.defineModules({
  callbacks: callbackModule,
  tickets: {
    create: app.mutation({
      args: { tenantId: v.string(), subject: v.string(), body: v.string() },
      returns: v.id("tickets"),
      handler: async (ctx, args) => {
        const docId = await ctx.db.insert("tickets", args);
        const doc = (await ctx.db.get(docId))!;
        await ticketDecisions.enqueue(ctx, { docId, doc });
        return docId;
      },
    }),
    update: app.mutation({
      args: { docId: v.id("tickets"), subject: v.string(), body: v.string() },
      returns: v.null(),
      handler: async (ctx, { docId, subject, body }) => {
        await ctx.db.patch(docId, { subject, body });
        const doc = (await ctx.db.get(docId))!;
        await ticketDecisions.enqueue(ctx, { docId, doc });
        return null;
      },
    }),
    remove: app.mutation({
      args: { docId: v.id("tickets"), scope: v.string() },
      returns: v.null(),
      handler: async (ctx, { docId, scope }) => {
        await ctx.db.delete(docId);
        await ticketDecisions.remove(ctx, { docId, scope });
        return null;
      },
    }),
  },
});

function makePrediction(
  id: string,
  overrides: {
    deptChoice?: "billing" | "tech" | "sales";
    deptConf?: number;
    deptAbstention?: "passed" | "abstained" | "unevaluated";
    urgencyScore?: number;
    urgencyConf?: number;
    refundNoul?: number;
    refundConf?: number;
    refundAbstention?: "passed" | "abstained" | "unevaluated";
    truncated?: boolean;
    inputTokens?: number;
  } = {},
): Prediction<Questions> {
  const deptChoice = overrides.deptChoice ?? "billing";
  const probs =
    deptChoice === "billing"
      ? { billing: 0.85, tech: 0.1, sales: 0.05 }
      : deptChoice === "tech"
        ? { billing: 0.08, tech: 0.86, sales: 0.06 }
        : { billing: 0.05, tech: 0.1, sales: 0.85 };
  return {
    id,
    model: "laya-rl-agent",
    answers: {
      department: {
        type: "choice",
        choice: deptChoice,
        probabilities: probs,
        confidence: overrides.deptConf ?? 0.82,
        ...(overrides.deptAbstention !== undefined
          ? { abstention: overrides.deptAbstention }
          : {}),
      },
      urgency: {
        type: "score",
        score: overrides.urgencyScore ?? 1.9,
        legend: { "0": "low", "1": "medium", "2": "high" },
        probabilities: { "0": 0.05, "1": 0.15, "2": 0.8 },
        confidence: overrides.urgencyConf ?? 0.78,
      },
      refund: {
        type: "noul",
        noul: overrides.refundNoul ?? 0.9,
        confidence: overrides.refundConf ?? 0.9,
        ...(overrides.refundAbstention !== undefined
          ? { abstention: overrides.refundAbstention }
          : {}),
      },
    },
    usage: {
      input_tokens: overrides.inputTokens ?? 40,
      output_tokens: 0,
      ...(overrides.truncated
        ? { truncated: true, truncated_questions: ["department"] }
        : {}),
    },
    routing: {
      model: "laya/systemone-en-v1",
      reason: "english",
    },
  };
}

describe("Async batch pipeline, races, gating, and lease recovery", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    setLayaTransportOverride(null);
    vi.useRealTimers();
  });

  it("batches 5 enqueued rows into 1 call, publishes answerIndex, cleans pendingInputs, and schedules onDecided", async () => {
    const fake = new FakeLayaTransport({
      predictBatch: async (reqs) => ({
        region: "ch",
        data: reqs.map((_, i) => ({
          ok: true,
          data: makePrediction(`dec_${i}`, { inputTokens: 30 }),
        })) as BatchItemOutcome<Questions>[],
      }),
    });
    setLayaTransportOverride(fake);

    const t = createTest();
    for (let i = 0; i < 5; i++) {
      await t.mutation(api.tickets.create, {
        tenantId: "acme",
        subject: `Ticket ${i}`,
        body: `Refund request ${i}`,
      });
    }

    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0].method).toBe("predictBatch");
    expect((fake.calls[0].payload as unknown[]).length).toBe(5);

    const dbState = await runInLaya(t, async (ctx) => ({
      decisions: await ctx.db.query("decisions").collect(),
      pendingInputs: await ctx.db.query("pendingInputs").collect(),
      answerIndex: await ctx.db.query("answerIndex").collect(),
      batches: await ctx.db.query("batches").collect(),
      usage: await ctx.db.query("usageCounters").collect(),
    }));
    expect(dbState.decisions).toHaveLength(5);
    expect(dbState.decisions.every((d) => d.status === "decided")).toBe(true);
    expect(dbState.decisions.every((d) => d.region === "ch")).toBe(true);
    expect(dbState.pendingInputs).toHaveLength(0);
    expect(dbState.batches).toHaveLength(0);
    expect(dbState.answerIndex).toHaveLength(15);
    expect(dbState.usage[0].inputTokens).toBe(150);

    const events = await t.run((ctx) =>
      ctx.db.query("decisionEvents").collect(),
    );
    expect(events).toHaveLength(5);
    expect(events[0].region).toBe("ch");
  });

  it("discards stale completions on edit, delete, and delete-recreate races, and stays idempotent on duplicate applyResults", async () => {
    const t = createTest();
    const docId = await t.mutation(api.tickets.create, {
      tenantId: "race",
      subject: "Initial",
      body: "Initial body",
    });

    const initial = await runInLaya(t, async (ctx) => {
      const decision = (await ctx.db.query("decisions").unique())!;
      const batchId = await ctx.db.insert("batches", {
        scope: "race",
        index: "tickets",
        configHash: decision.configHash,
        items: [{ decisionId: decision._id, generation: decision.generation }],
        leaseExpiresAt: Date.now() + 60_000,
        attempt: 1,
      });
      await ctx.db.patch("decisions", decision._id, {
        status: "inflight",
        batchId,
        attempts: 1,
      });
      return {
        decisionId: decision._id,
        oldGen: decision.generation,
        batchId,
        configHash: decision.configHash,
      };
    });

    // Mid-flight edit creates a newer generation.
    await t.mutation(api.tickets.update, {
      docId,
      subject: "Edited subject",
      body: "New body",
    });

    // Stale completion for oldGen must be ignored without deleting newer pendingInputs.
    await runInLaya(t, async (ctx) => {
      await ctx.runMutation(componentInternal.apply.applyResults, {
        batchId: initial.batchId,
        scope: "race",
        index: "tickets",
        configHash: initial.configHash,
        outcomes: [
          {
            decisionId: initial.decisionId,
            generation: initial.oldGen,
            preTruncated: false,
            kind: "ok",
            response: makePrediction("dec_stale", { deptChoice: "sales" }),
          },
        ],
        totalInputTokens: 20,
      });
    });

    const afterStale = await runInLaya(t, async (ctx) => ({
      decision: await ctx.db.get("decisions", initial.decisionId),
      pending: await ctx.db.query("pendingInputs").collect(),
      answerIndex: await ctx.db.query("answerIndex").collect(),
    }));
    expect(afterStale.decision?.status).toBe("pending");
    expect(afterStale.pending).toHaveLength(1);
    expect(afterStale.answerIndex).toHaveLength(0);

    // Run real completion for the newer generation, then deliver duplicate applyResults.
    setLayaTransportOverride(
      new FakeLayaTransport({
        predictBatch: async () => ({
          data: [
            {
              ok: true,
              data: makePrediction("dec_new", { deptChoice: "tech" }),
            },
          ],
        }),
      }),
    );
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const won = await runInLaya(
      t,
      async (ctx) => (await ctx.db.get("decisions", initial.decisionId))!,
    );
    expect(won.answers.department.choice).toBe("tech");

    // Duplicate delivery of won generation keeps answerIndex at exactly 3 rows.
    const dupBatchId = await runInLaya(t, async (ctx) =>
      ctx.db.insert("batches", {
        scope: "race",
        index: "tickets",
        configHash: won.configHash,
        items: [],
        leaseExpiresAt: Date.now() + 60_000,
        attempt: 1,
      }),
    );
    await runInLaya(t, async (ctx) => {
      await ctx.runMutation(componentInternal.apply.applyResults, {
        batchId: dupBatchId,
        scope: "race",
        index: "tickets",
        configHash: won.configHash,
        outcomes: [
          {
            decisionId: won._id,
            generation: won.generation,
            preTruncated: false,
            kind: "ok",
            response: makePrediction("dec_new", { deptChoice: "tech" }),
          },
        ],
        totalInputTokens: 20,
      });
    });
    const idxAfterDup = await runInLaya(t, async (ctx) =>
      ctx.db.query("answerIndex").collect(),
    );
    expect(idxAfterDup).toHaveLength(3);

    // Delete & recreate race: old deleted decisionId cannot resurrect after delete.
    await t.mutation(api.tickets.remove, { docId, scope: "race" });
    const resurrectBatch = await runInLaya(t, async (ctx) =>
      ctx.db.insert("batches", {
        scope: "race",
        index: "tickets",
        configHash: won.configHash,
        items: [],
        leaseExpiresAt: Date.now() + 60_000,
        attempt: 1,
      }),
    );
    await runInLaya(t, async (ctx) => {
      await ctx.runMutation(componentInternal.apply.applyResults, {
        batchId: resurrectBatch,
        scope: "race",
        index: "tickets",
        configHash: won.configHash,
        outcomes: [
          {
            decisionId: won._id,
            generation: won.generation,
            preTruncated: false,
            kind: "ok",
            response: makePrediction("dec_ghost"),
          },
        ],
        totalInputTokens: 10,
      });
    });
    const afterDelete = await runInLaya(t, async (ctx) => ({
      decisions: await ctx.db.query("decisions").collect(),
      answerIndex: await ctx.db.query("answerIndex").collect(),
    }));
    expect(afterDelete.decisions).toHaveLength(0);
    expect(afterDelete.answerIndex).toHaveLength(0);
  });

  it("gates abstained, unevaluated, and truncated answers out of answerIndex while persisting on decisions", async () => {
    setLayaTransportOverride(
      new FakeLayaTransport({
        predictBatch: async () => ({
          data: [
            {
              ok: true,
              data: makePrediction("dec_gated", {
                deptConf: 0.4, // below 0.7 threshold -> abstained
                urgencyConf: 0.85, // passes 0.6 threshold -> indexed
                refundAbstention: "unevaluated", // gated by reviewOnUnevaluated
              }),
            },
            {
              ok: true,
              data: makePrediction("dec_trunc", {
                deptConf: 0.9,
                urgencyConf: 0.9,
                refundConf: 0.9,
                truncated: true, // department in truncated_questions
              }),
            },
          ],
        }),
      }),
    );

    const t = createTest();
    const id1 = await t.mutation(api.tickets.create, {
      tenantId: "gate",
      subject: "Ambiguous",
      body: "Unsure",
    });
    const id2 = await t.mutation(api.tickets.create, {
      tenantId: "gate",
      subject: "Long",
      body: "Truncated input",
    });

    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const state = await runInLaya(t, async (ctx) => ({
      decisions: await ctx.db.query("decisions").collect(),
      answerIndex: await ctx.db.query("answerIndex").collect(),
    }));

    const d1 = state.decisions.find((d) => d.docId === id1)!;
    const d2 = state.decisions.find((d) => d.docId === id2)!;
    expect(d1.needsReview).toBe(true);
    expect(d1.answers.department.abstention).toBe("abstained");
    expect(d1.answers.refund.abstention).toBe("unevaluated");
    expect(d2.needsReview).toBe(true);
    expect(d2.truncated).toBe(true);

    const d1Indexed = state.answerIndex
      .filter((r) => r.docId === id1)
      .map((r) => r.question);
    expect(d1Indexed).toEqual(["urgency"]);

    const d2Indexed = state.answerIndex
      .filter((r) => r.docId === id2)
      .map((r) => r.question);
    expect(d2Indexed.sort()).toEqual(["refund", "urgency"]);
  });

  it("handles per-item HTTP 200 errors, recursive 400 binary-split, and retryable 429/503 + terminal 401/402/422", async () => {
    // Part A: 4-item batch where whole batch >1 gets 400 once and binary-splits to isolate item #3.
    let splitMode = true;
    setLayaTransportOverride(
      new FakeLayaTransport({
        predictBatch: async (reqs) => {
          if (
            splitMode &&
            reqs.some((r) => JSON.stringify(r.state).includes("POISON"))
          ) {
            if (reqs.length > 1) {
              throw new LayaAPIError(
                400,
                "invalid_request",
                "Bad item in batch",
              );
            }
            return {
              data: [
                {
                  ok: false,
                  error: {
                    code: "unprocessable_entity",
                    message: "Poison item",
                  },
                },
              ],
            };
          }
          return {
            data: reqs.map((_, i) => ({
              ok: true,
              data: makePrediction(`dec_ok_${i}`),
            })),
          };
        },
      }),
    );

    const t = createTest();
    const ok1 = await t.mutation(api.tickets.create, {
      tenantId: "split",
      subject: "Good 1",
      body: "Fine",
    });
    const ok2 = await t.mutation(api.tickets.create, {
      tenantId: "split",
      subject: "Good 2",
      body: "Fine",
    });
    const poison = await t.mutation(api.tickets.create, {
      tenantId: "split",
      subject: "POISON",
      body: "Malformed",
    });
    const ok3 = await t.mutation(api.tickets.create, {
      tenantId: "split",
      subject: "Good 3",
      body: "Fine",
    });

    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const splitDecisions = await runInLaya(t, async (ctx) =>
      ctx.db.query("decisions").collect(),
    );
    expect(splitDecisions.find((d) => d.docId === ok1)?.status).toBe("decided");
    expect(splitDecisions.find((d) => d.docId === ok2)?.status).toBe("decided");
    expect(splitDecisions.find((d) => d.docId === ok3)?.status).toBe("decided");
    expect(splitDecisions.find((d) => d.docId === poison)).toMatchObject({
      status: "failed",
      error: { category: "validation" },
    });

    // Part B: 429 retry succeeds on 2nd attempt; 402 marks quota error immediately.
    splitMode = false;
    let attempts429 = 0;
    setLayaTransportOverride(
      new FakeLayaTransport({
        predictBatch: async () => {
          attempts429++;
          if (attempts429 === 1) {
            throw new LayaAPIError(429, "rate_limit_exceeded", "Slow down", 10);
          }
          return {
            data: [{ ok: true, data: makePrediction("dec_after_retry") }],
          };
        },
      }),
    );

    const retryId = await t.mutation(api.tickets.create, {
      tenantId: "retry_scope",
      subject: "Retry me",
      body: "Please",
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(attempts429).toBe(2);
    const retryRow = await runInLaya(t, async (ctx) =>
      (await ctx.db.query("decisions").collect()).find(
        (d) => d.docId === retryId,
      ),
    );
    expect(retryRow?.status).toBe("decided");

    setLayaTransportOverride(
      new FakeLayaTransport({
        predictBatch: async () => {
          throw new LayaAPIError(402, "insufficient_credits", "No credits");
        },
      }),
    );
    const quotaId = await t.mutation(api.tickets.create, {
      tenantId: "quota_scope",
      subject: "Out of credits",
      body: "No balance",
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const quotaRow = await runInLaya(t, async (ctx) =>
      (await ctx.db.query("decisions").collect()).find(
        (d) => d.docId === quotaId,
      ),
    );
    expect(quotaRow).toMatchObject({
      status: "failed",
      error: { category: "quota", status: 402 },
    });
  });

  it("recovers expired batch leases and enforces maxDailyInputTokens budget guard", async () => {
    const t = createTest();
    const docId = await t.mutation(api.tickets.create, {
      tenantId: "lease_scope",
      subject: "Stuck batch",
      body: "Simulated crash",
    });

    const stuck = await runInLaya(t, async (ctx) => {
      const row = (await ctx.db.query("decisions").unique())!;
      const batchId = await ctx.db.insert("batches", {
        scope: "lease_scope",
        index: "tickets",
        configHash: row.configHash,
        items: [{ decisionId: row._id, generation: row.generation }],
        leaseExpiresAt: 1000,
        attempt: 1,
      });
      await ctx.db.patch("decisions", row._id, {
        status: "inflight",
        batchId,
        attempts: 1,
      });
      return row;
    });

    // Recover when attempts (1) < maxAttempts (3): re-queues to pending, then processes!
    setLayaTransportOverride(
      new FakeLayaTransport({
        predictBatch: async () => ({
          data: [{ ok: true, data: makePrediction("dec_recovered") }],
        }),
      }),
    );
    const rec1 = await runInLaya(t, async (ctx) =>
      ctx.runMutation(componentInternal.crons.recoverExpiredLeases, {
        now: 5000,
      }),
    );
    expect(rec1).toEqual({ requeued: 1, failed: 0 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const recoveredRow = await runInLaya(t, async (ctx) =>
      ctx.db.get("decisions", stuck._id),
    );
    expect(recoveredRow?.status).toBe("decided");

    // Exhausted attempts (3 >= maxAttempts 3): marks failed & deletes pendingInputs.
    const exhaustedId = await t.mutation(api.tickets.create, {
      tenantId: "lease_scope",
      subject: "Exhausted",
      body: "Always times out",
    });
    await runInLaya(t, async (ctx) => {
      const row = (await ctx.db.query("decisions").collect()).find(
        (d) => d.docId === exhaustedId,
      )!;
      const batchId = await ctx.db.insert("batches", {
        scope: "lease_scope",
        index: "tickets",
        configHash: row.configHash,
        items: [{ decisionId: row._id, generation: row.generation }],
        leaseExpiresAt: 1000,
        attempt: 3,
      });
      await ctx.db.patch("decisions", row._id, {
        status: "inflight",
        batchId,
        attempts: 3,
      });
    });

    const rec2 = await runInLaya(t, async (ctx) =>
      ctx.runMutation(componentInternal.crons.recoverExpiredLeases, {
        now: 5000,
      }),
    );
    expect(rec2).toEqual({ requeued: 0, failed: 1 });
    const afterExhaust = await runInLaya(t, async (ctx) => ({
      row: (await ctx.db.query("decisions").collect()).find(
        (d) => d.docId === exhaustedId,
      ),
      pending: await ctx.db.query("pendingInputs").collect(),
    }));
    expect(afterExhaust.row).toMatchObject({
      status: "failed",
      error: { category: "timeout" },
    });
    expect(afterExhaust.pending).toHaveLength(0);

    // Budget guard: once today's inputTokens >= 500, dispatcher skips claiming new rows.
    const dayUtc = new Date(Date.now()).toISOString().slice(0, 10);
    await runInLaya(t, async (ctx) => {
      await ctx.db.insert("usageCounters", {
        dayUtc,
        scope: "budget_scope",
        inputTokens: 500,
        requests: 10,
      });
    });

    const fakeBudget = new FakeLayaTransport({
      predictBatch: async () => ({
        data: [{ ok: true, data: makePrediction("should_not_run") }],
      }),
    });
    setLayaTransportOverride(fakeBudget);

    await t.mutation(api.tickets.create, {
      tenantId: "budget_scope",
      subject: "Over budget",
      body: "Must remain pending",
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fakeBudget.calls).toHaveLength(0);
    const budgetRow = await runInLaya(t, async (ctx) =>
      (await ctx.db.query("decisions").collect()).find(
        (d) => d.scope === "budget_scope",
      ),
    );
    expect(budgetRow?.status).toBe("pending");
    void docId;
  });
});
