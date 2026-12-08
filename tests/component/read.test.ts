import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineTestApp } from "convex-test";
import {
  defineSchema,
  defineTable,
  paginationOptsValidator,
  type DataModelFromSchemaDefinition,
  type GenericDatabaseWriter,
} from "convex/server";
import { v } from "convex/values";
import {
  choice,
  FakeLayaTransport,
  Laya,
  noul,
  score,
  setLayaTransportOverride,
  type BatchItemOutcome,
  type ChoiceAnswer,
  type NoulAnswer,
  type Questions,
  type ScoreAnswer,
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
  }),
});

type HostDataModel = DataModelFromSchemaDefinition<typeof hostSchema>;

const app = defineTestApp({
  schema: hostSchema,
  components: { laya: layaTest },
});

const laya = new Laya<HostDataModel>(app.components.laya);

const ticketsV1 = laya.index("tickets", {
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
  minConfidence: 0.75,
});

const ticketsV1WithCallback = laya.index("tickets", {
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
  minConfidence: 0.75,
  onDecided: undefined,
});

const ticketsV2 = laya.index("tickets", {
  state: ({ subject, body }) => ({ subject, body }),
  scope: (doc) => doc.tenantId,
  questions: {
    department: choice("Which team?", {
      billing: "Invoices and refunds",
      tech: "Bugs and outages",
      sales: "Pricing and plans",
    }),
    urgency: score("Urgency?", ["low", "medium", "high"]),
    refund: noul("Asking for a refund?"),
  },
  minConfidence: 0.75,
});

const { api, createTest } = app.defineModules({
  tickets: {
    create: app.mutation({
      args: {
        tenantId: v.string(),
        subject: v.string(),
        body: v.string(),
      },
      returns: v.id("tickets"),
      handler: async (ctx, args) => {
        const docId = await ctx.db.insert("tickets", args);
        const doc = (await ctx.db.get(docId))!;
        await ticketsV1.enqueue(ctx, { docId, doc });
        return docId;
      },
    }),
    getV1: app.query({
      args: { docId: v.id("tickets"), scope: v.string() },
      returns: v.any(),
      handler: async (ctx, args) => await ticketsV1.get(ctx, args),
    }),
    getV1WithCallbackConfig: app.query({
      args: { docId: v.id("tickets"), scope: v.string() },
      returns: v.any(),
      handler: async (ctx, args) => await ticketsV1WithCallback.get(ctx, args),
    }),
    getV2: app.query({
      args: { docId: v.id("tickets"), scope: v.string() },
      returns: v.any(),
      handler: async (ctx, args) => await ticketsV2.get(ctx, args),
    }),
    getManyV1: app.query({
      args: { docIds: v.array(v.id("tickets")), scope: v.string() },
      returns: v.any(),
      handler: async (ctx, args) => await ticketsV1.getMany(ctx, args),
    }),
    listChoice: app.query({
      args: {
        scope: v.string(),
        label: v.union(v.literal("billing"), v.literal("tech")),
        min: v.optional(v.number()),
        max: v.optional(v.number()),
        order: v.optional(v.union(v.literal("asc"), v.literal("desc"))),
        paginationOpts: paginationOptsValidator,
      },
      returns: v.any(),
      handler: async (ctx, args) =>
        await ticketsV1.list(
          ctx,
          "department",
          {
            scope: args.scope,
            label: args.label,
            ...(args.min !== undefined ? { min: args.min } : {}),
            ...(args.max !== undefined ? { max: args.max } : {}),
            ...(args.order !== undefined ? { order: args.order } : {}),
          },
          args.paginationOpts,
        ),
    }),
    listUrgency: app.query({
      args: {
        scope: v.string(),
        min: v.optional(v.number()),
        max: v.optional(v.number()),
        order: v.optional(v.union(v.literal("asc"), v.literal("desc"))),
        paginationOpts: paginationOptsValidator,
      },
      returns: v.any(),
      handler: async (ctx, args) =>
        await ticketsV1.list(
          ctx,
          "urgency",
          {
            scope: args.scope,
            ...(args.min !== undefined ? { min: args.min } : {}),
            ...(args.max !== undefined ? { max: args.max } : {}),
            ...(args.order !== undefined ? { order: args.order } : {}),
          },
          args.paginationOpts,
        ),
    }),
    listV2Choice: app.query({
      args: {
        scope: v.string(),
        label: v.union(
          v.literal("billing"),
          v.literal("tech"),
          v.literal("sales"),
        ),
        paginationOpts: paginationOptsValidator,
      },
      returns: v.any(),
      handler: async (ctx, args) =>
        await ticketsV2.list(
          ctx,
          "department",
          { scope: args.scope, label: args.label },
          args.paginationOpts,
        ),
    }),
    topChoice: app.query({
      args: {
        scope: v.string(),
        label: v.union(v.literal("billing"), v.literal("tech")),
        limit: v.optional(v.number()),
        order: v.optional(v.union(v.literal("asc"), v.literal("desc"))),
      },
      returns: v.any(),
      handler: async (ctx, args) =>
        await ticketsV1.top(ctx, "department", {
          scope: args.scope,
          label: args.label,
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
          ...(args.order !== undefined ? { order: args.order } : {}),
        }),
    }),
    topNoul: app.query({
      args: {
        scope: v.string(),
        min: v.optional(v.number()),
        limit: v.optional(v.number()),
      },
      returns: v.any(),
      handler: async (ctx, args) =>
        await ticketsV1.top(ctx, "refund", {
          scope: args.scope,
          ...(args.min !== undefined ? { min: args.min } : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
        }),
    }),
    needsReviewV1: app.query({
      args: { scope: v.string(), paginationOpts: paginationOptsValidator },
      returns: v.any(),
      handler: async (ctx, args) => await ticketsV1.needsReview(ctx, args),
    }),
    needsReviewV2: app.query({
      args: { scope: v.string(), paginationOpts: paginationOptsValidator },
      returns: v.any(),
      handler: async (ctx, args) => await ticketsV2.needsReview(ctx, args),
    }),
    pruneV2: app.mutation({
      args: { scope: v.string(), limit: v.optional(v.number()) },
      returns: v.object({ deleted: v.number(), hasMore: v.boolean() }),
      handler: async (ctx, args) =>
        await ticketsV2.pruneStaleRevisions(ctx, args),
    }),
  },
});

function makePrediction(opts: {
  id: string;
  billingProb: number;
  deptConfidence: number;
  urgencyScore: number;
  urgencyConfidence?: number;
  refundProb: number;
  refundConfidence?: number;
  abstention?: "passed" | "abstained" | "unevaluated";
  truncated?: boolean;
}) {
  const dept: ChoiceAnswer<"billing" | "tech"> = {
    type: "choice",
    choice: opts.billingProb >= 0.5 ? "billing" : "tech",
    probabilities: {
      billing: opts.billingProb,
      tech: Number((1 - opts.billingProb).toFixed(4)),
    },
    confidence: opts.deptConfidence,
    ...(opts.abstention ? { abstention: opts.abstention } : {}),
  };
  const urgency: ScoreAnswer = {
    type: "score",
    score: opts.urgencyScore,
    legend: { "0": "low", "1": "medium", "2": "high" },
    probabilities: { "0": 0.1, "1": 0.2, "2": 0.7 },
    confidence: opts.urgencyConfidence ?? 0.9,
  };
  const refund: NoulAnswer = {
    type: "noul",
    noul: opts.refundProb,
    confidence: opts.refundConfidence ?? 0.9,
  };
  return {
    id: opts.id,
    model: "laya-rl-agent",
    answers: { department: dept, urgency, refund },
    usage: {
      input_tokens: 15,
      output_tokens: 0,
      ...(opts.truncated
        ? {
            truncated: true,
            truncated_questions: ["department", "urgency", "refund"],
          }
        : {}),
    },
  };
}

async function flushPipeline(t: ReturnType<typeof createTest>): Promise<void> {
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

describe("Reactive component reads, isolation, pagination, and revision pruning", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    setLayaTransportOverride(null);
    vi.useRealTimers();
  });

  it("isolates get, getMany, list, top, and needsReview strictly by scope", async () => {
    const t = createTest();
    setLayaTransportOverride(
      new FakeLayaTransport({
        predictBatch: async (items) => ({
          data: items.map((item, idx) => {
            const subj = (item.state as { subject?: string }).subject;
            return {
              ok: true as const,
              data: makePrediction({
                id: `dec_${idx}`,
                billingProb: subj === "review-a" ? 0.45 : 0.92,
                deptConfidence: subj === "review-a" ? 0.5 : 0.95,
                urgencyScore: 1.8,
                refundProb: 0.88,
              }),
            };
          }) as BatchItemOutcome<Questions>[],
          region: "ch",
        }),
      }),
    );

    const a1 = await t.mutation(api.tickets.create, {
      tenantId: "tenant_a",
      subject: "billing-a1",
      body: "Invoice question",
    });
    const aReview = await t.mutation(api.tickets.create, {
      tenantId: "tenant_a",
      subject: "review-a",
      body: "Ambiguous ticket",
    });
    const b1 = await t.mutation(api.tickets.create, {
      tenantId: "tenant_b",
      subject: "billing-b1",
      body: "Tenant B invoice",
    });
    await flushPipeline(t);

    // Cross-tenant get() returns missing
    const wrongTenant = await t.query(api.tickets.getV1, {
      docId: b1,
      scope: "tenant_a",
    });
    expect(wrongTenant).toEqual({
      status: "missing",
      needsReview: false,
      truncated: false,
    });

    const rightTenant = await t.query(api.tickets.getV1, {
      docId: a1,
      scope: "tenant_a",
    });
    expect(rightTenant.status).toBe("decided");
    expect(rightTenant.answers?.urgency.level).toBe("high");
    expect(rightTenant.region).toBe("ch");

    // getMany aligns 1:1 including missing cross-tenant docs
    const many = await t.query(api.tickets.getManyV1, {
      docIds: [a1, b1, aReview],
      scope: "tenant_a",
    });
    expect(many.map((r: { status: string }) => r.status)).toEqual([
      "decided",
      "missing",
      "decided",
    ]);

    // list & top strictly isolate tenant_a vs tenant_b
    const pageA = await t.query(api.tickets.listChoice, {
      scope: "tenant_a",
      label: "billing",
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(pageA.page.map((r: { docId: string }) => r.docId)).toEqual([a1]);

    const topB = await t.query(api.tickets.topChoice, {
      scope: "tenant_b",
      label: "billing",
    });
    expect(topB.map((r: { docId: string }) => r.docId)).toEqual([b1]);

    // needsReview isolates tenant_a's review item from tenant_b
    const reviewA = await t.query(api.tickets.needsReviewV1, {
      scope: "tenant_a",
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(reviewA.page.map((r: { docId: string }) => r.docId)).toEqual([
      aReview,
    ]);
    const reviewB = await t.query(api.tickets.needsReviewV1, {
      scope: "tenant_b",
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(reviewB.page).toHaveLength(0);
  });

  it("isolates active revision from retired revisions and prunes stale answerIndex in batches", async () => {
    const t = createTest();
    setLayaTransportOverride(
      new FakeLayaTransport({
        predictBatch: async (items) => ({
          data: items.map((_, idx) => ({
            ok: true as const,
            data: makePrediction({
              id: `rev_${idx}`,
              billingProb: 0.91,
              deptConfidence: 0.92,
              urgencyScore: 1.9,
              refundProb: 0.85,
            }),
          })) as BatchItemOutcome<Questions>[],
        }),
      }),
    );

    const d1 = await t.mutation(api.tickets.create, {
      tenantId: "org_rev",
      subject: "s1",
      body: "b1",
    });
    const d2 = await t.mutation(api.tickets.create, {
      tenantId: "org_rev",
      subject: "s2",
      body: "b2",
    });
    await flushPipeline(t);

    // Same question/options hash matches even when comparing base config
    const v1Match = await t.query(api.tickets.getV1WithCallbackConfig, {
      docId: d1,
      scope: "org_rev",
    });
    expect(v1Match.status).toBe("decided");

    // V2 sees V1 predictions as stale and excludes them from list & needsReview
    const staleGet = await t.query(api.tickets.getV2, {
      docId: d1,
      scope: "org_rev",
    });
    expect(staleGet).toEqual({
      status: "stale",
      needsReview: false,
      truncated: false,
    });

    const v2List = await t.query(api.tickets.listV2Choice, {
      scope: "org_rev",
      label: "billing",
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(v2List.page).toHaveLength(0);

    // 2 docs * 3 questions = 6 stale answerIndex rows in org_rev
    const beforePrune = await runInLaya(t, async (ctx) =>
      ctx.db
        .query("answerIndex")
        .withIndex("by_scope_index_doc", (q) =>
          q.eq("scope", "org_rev").eq("index", "tickets"),
        )
        .collect(),
    );
    expect(beforePrune).toHaveLength(6);

    const pruneBatch1 = await t.mutation(api.tickets.pruneV2, {
      scope: "org_rev",
      limit: 4,
    });
    expect(pruneBatch1).toEqual({ deleted: 4, hasMore: true });

    const pruneBatch2 = await t.mutation(api.tickets.pruneV2, {
      scope: "org_rev",
      limit: 4,
    });
    expect(pruneBatch2).toEqual({ deleted: 2, hasMore: false });

    const afterPrune = await runInLaya(t, async (ctx) =>
      ctx.db
        .query("answerIndex")
        .withIndex("by_scope_index_doc", (q) =>
          q.eq("scope", "org_rev").eq("index", "tickets"),
        )
        .collect(),
    );
    expect(afterPrune).toHaveLength(0);
    expect(d2).toBeTruthy();
  });

  it("excludes abstained, unevaluated, and truncated answers from list/top and surfaces them in needsReview", async () => {
    const t = createTest();
    setLayaTransportOverride(
      new FakeLayaTransport({
        predictBatch: async (items) => ({
          data: items.map((item, idx) => {
            const subj = String((item.state as { subject?: string }).subject);
            if (subj === "abstained") {
              return {
                ok: true as const,
                data: makePrediction({
                  id: `abs_${idx}`,
                  billingProb: 0.9,
                  deptConfidence: 0.4,
                  urgencyScore: 1.5,
                  refundProb: 0.9,
                  abstention: "abstained",
                }),
              };
            }
            if (subj === "unevaluated") {
              return {
                ok: true as const,
                data: makePrediction({
                  id: `unev_${idx}`,
                  billingProb: 0.9,
                  deptConfidence: 0.9,
                  urgencyScore: 1.5,
                  refundProb: 0.9,
                  abstention: "unevaluated",
                }),
              };
            }
            if (subj === "truncated") {
              return {
                ok: true as const,
                data: makePrediction({
                  id: `trunc_${idx}`,
                  billingProb: 0.95,
                  deptConfidence: 0.95,
                  urgencyScore: 2.0,
                  refundProb: 0.95,
                  truncated: true,
                }),
              };
            }
            return {
              ok: true as const,
              data: makePrediction({
                id: `clean_${idx}`,
                billingProb: 0.88,
                deptConfidence: 0.93,
                urgencyScore: 1.7,
                refundProb: 0.82,
              }),
            };
          }) as BatchItemOutcome<Questions>[],
        }),
      }),
    );

    const dAbs = await t.mutation(api.tickets.create, {
      tenantId: "t_gate",
      subject: "abstained",
      body: "x",
    });
    const dUnev = await t.mutation(api.tickets.create, {
      tenantId: "t_gate",
      subject: "unevaluated",
      body: "x",
    });
    const dTrunc = await t.mutation(api.tickets.create, {
      tenantId: "t_gate",
      subject: "truncated",
      body: "x",
    });
    const dClean = await t.mutation(api.tickets.create, {
      tenantId: "t_gate",
      subject: "clean",
      body: "x",
    });
    await flushPipeline(t);

    const billingList = await t.query(api.tickets.listChoice, {
      scope: "t_gate",
      label: "billing",
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(billingList.page.map((r: { docId: string }) => r.docId)).toEqual([
      dClean,
    ]);

    const billingTop = await t.query(api.tickets.topChoice, {
      scope: "t_gate",
      label: "billing",
    });
    expect(billingTop.map((r: { docId: string }) => r.docId)).toEqual([dClean]);

    // Clean urgency & refund are NOT gated for abstained/unevaluated department,
    // whereas truncated gated ALL questions.
    const noulTop = await t.query(api.tickets.topNoul, {
      scope: "t_gate",
      min: 0.8,
    });
    const noulDocIds = noulTop.map((r: { docId: string }) => r.docId);
    expect(noulDocIds).toContain(dClean);
    expect(noulDocIds).not.toContain(dTrunc);

    const review = await t.query(api.tickets.needsReviewV1, {
      scope: "t_gate",
      paginationOpts: { numItems: 10, cursor: null },
    });
    const reviewIds = review.page.map((r: { docId: string }) => r.docId);
    expect(reviewIds).toHaveLength(3);
    expect(reviewIds).toContain(dAbs);
    expect(reviewIds).toContain(dUnev);
    expect(reviewIds).toContain(dTrunc);
    expect(reviewIds).not.toContain(dClean);
  });

  it("paginates list() and needsReview() across multiple pages with zero gaps or duplicates", async () => {
    const t = createTest();
    const probBySubject: Record<string, number> = {
      t1: 0.91,
      t2: 0.95,
      t3: 0.93,
      t4: 0.99,
      t5: 0.92,
      r1: 0.4,
      r2: 0.42,
      r3: 0.44,
    };
    setLayaTransportOverride(
      new FakeLayaTransport({
        predictBatch: async (items) => ({
          data: items.map((item, idx) => {
            const subj = String((item.state as { subject?: string }).subject);
            const isReview = subj.startsWith("r");
            return {
              ok: true as const,
              data: makePrediction({
                id: `pg_${idx}`,
                billingProb: probBySubject[subj] ?? 0.9,
                deptConfidence: isReview ? 0.4 : 0.92,
                urgencyScore: Number((probBySubject[subj] * 2).toFixed(2)),
                urgencyConfidence: isReview ? 0.4 : 0.92,
                refundProb: probBySubject[subj] ?? 0.9,
                refundConfidence: isReview ? 0.4 : 0.92,
              }),
            };
          }) as BatchItemOutcome<Questions>[],
        }),
      }),
    );

    const ids: string[] = [];
    for (const subject of ["t1", "t2", "t3", "t4", "t5"]) {
      const id = await t.mutation(api.tickets.create, {
        tenantId: "t_page",
        subject,
        body: subject,
      });
      ids.push(id);
    }
    await flushPipeline(t);

    // Settle review docs in separate advances to verify decidedAt descending order
    const reviewCreated: string[] = [];
    for (const subject of ["r1", "r2", "r3"]) {
      vi.advanceTimersByTime(1000);
      const id = await t.mutation(api.tickets.create, {
        tenantId: "t_page",
        subject,
        body: subject,
      });
      reviewCreated.push(id);
      await flushPipeline(t);
    }

    // Collect paginated list() with numItems: 2 (5 items -> 2 + 2 + 1)
    const listIds: string[] = [];
    const listValues: number[] = [];
    let cursor: string | null = null;
    for (let pageCount = 0; pageCount < 5; pageCount++) {
      const res: {
        page: Array<{ docId: string; value: number }>;
        isDone: boolean;
        continueCursor: string;
      } = await t.query(api.tickets.listChoice, {
        scope: "t_page",
        label: "billing",
        min: 0.9,
        order: "desc",
        paginationOpts: { numItems: 2, cursor },
      });
      for (const item of res.page) {
        listIds.push(item.docId);
        listValues.push(item.value);
      }
      if (res.isDone) break;
      cursor = res.continueCursor;
    }

    expect(listIds).toHaveLength(5);
    expect(new Set(listIds)).toEqual(new Set(ids));
    expect(listValues).toEqual([0.99, 0.95, 0.93, 0.92, 0.91]);

    // Bounded score query with min/max bounds and asc order
    const urgencyAsc = await t.query(api.tickets.listUrgency, {
      scope: "t_page",
      min: 1.84,
      max: 1.92,
      order: "asc",
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(urgencyAsc.page.map((r: { value: number }) => r.value)).toEqual([
      1.84, 1.86, 1.9,
    ]);

    // Paginate needsReview across multiple pages (2 + 1) ordered newest first
    const reviewPages: string[] = [];
    let revCursor: string | null = null;
    for (let pageCount = 0; pageCount < 4; pageCount++) {
      const res: {
        page: Array<{ docId: string }>;
        isDone: boolean;
        continueCursor: string;
      } = await t.query(api.tickets.needsReviewV1, {
        scope: "t_page",
        paginationOpts: { numItems: 2, cursor: revCursor },
      });
      for (const item of res.page) {
        reviewPages.push(item.docId);
      }
      if (res.isDone) break;
      revCursor = res.continueCursor;
    }
    expect(reviewPages).toEqual([
      reviewCreated[2],
      reviewCreated[1],
      reviewCreated[0],
    ]);

    // Decode answers() helper populates score .level
    const decoded = ticketsV1.answers({
      department: {
        type: "choice",
        choice: "billing",
        probabilities: { billing: 0.9, tech: 0.1 },
        confidence: 0.9,
      },
      urgency: {
        type: "score",
        score: 2,
        legend: { "0": "low", "1": "medium", "2": "high" },
        probabilities: { "0": 0, "1": 0, "2": 1 },
        confidence: 0.9,
      },
      refund: {
        type: "noul",
        noul: 0.9,
        confidence: 0.9,
      },
    });
    expect(decoded.urgency.level).toBe("high");
  });
});
