import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import {
  choice,
  defineQuestions,
  noul,
  score,
  type DecisionResult,
} from "convex-laya";
import { mutation, query } from "../_generated/server.js";
import { laya, requireScope } from "../decisions.js";

export const supportQuestions = defineQuestions({
  intent: choice("What does the customer want?", {
    refund: "Money back or duplicate charge reversed",
    technical_help: "Bug, outage, or login and API problem",
    cancellation: "Wants to cancel subscription or close account",
    billing: "Invoice copy, payment method, or plan billing question",
    other: "Anything else",
  }),
  urgency: score("How urgent is this support ticket?", [
    "routine",
    "soon",
    "urgent",
    "blocking",
  ]),
  frustration: score("How frustrated does the customer sound?", [
    "calm",
    "concerned",
    "annoyed",
    "very angry",
  ]),
  churnRisk: noul("Does the customer threaten to cancel or leave?"),
});

export const supportTicketDecisions = laya.index("tickets", {
  state: ({ subject, body, plan }) => ({ subject, body, plan }),
  scope: (doc) => doc.tenantId,
  questions: supportQuestions,
  minConfidence: {
    "choice:3-5": 0.8,
    default: 0.6,
  },
  reviewOnTruncated: true,
  reviewOnUnevaluated: true,
});

const intentValidator = v.union(
  v.literal("refund"),
  v.literal("technical_help"),
  v.literal("cancellation"),
  v.literal("billing"),
  v.literal("other"),
);

const planValidator = v.union(
  v.literal("free"),
  v.literal("pro"),
  v.literal("enterprise"),
);

const ticketDocValidator = v.object({
  _id: v.id("tickets"),
  _creationTime: v.number(),
  tenantId: v.string(),
  subject: v.string(),
  body: v.string(),
  plan: planValidator,
  createdAt: v.number(),
});

/** Creates a support ticket and transactionally enqueues multilingual classification. */
export const create = mutation({
  args: {
    tenantId: v.string(),
    subject: v.string(),
    body: v.string(),
    plan: planValidator,
  },
  returns: v.id("tickets"),
  handler: async (ctx, args) => {
    const scope = requireScope(args.tenantId, "tenantId");
    const docId = await ctx.db.insert("tickets", {
      tenantId: scope,
      subject: args.subject,
      body: args.body,
      plan: args.plan,
      createdAt: Date.now(),
    });
    const doc = await ctx.db.get("tickets", docId);
    if (!doc) {
      throw new ConvexError("Inserted ticket not found");
    }
    await supportTicketDecisions.enqueue(ctx, { docId, doc, scope });
    return docId;
  },
});

/** Deletes a support ticket and removes its Laya decision and answer index rows. */
export const remove = mutation({
  args: { tenantId: v.string(), docId: v.id("tickets") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const scope = requireScope(args.tenantId, "tenantId");
    const existing = await ctx.db.get("tickets", args.docId);
    if (!existing || existing.tenantId !== scope) {
      throw new ConvexError("Ticket not found for tenant");
    }
    await ctx.db.delete("tickets", args.docId);
    await supportTicketDecisions.remove(ctx, { docId: args.docId, scope });
    return null;
  },
});

/** Lists recent tickets for a tenant. */
export const listRecent = query({
  args: { tenantId: v.string() },
  returns: v.array(ticketDocValidator),
  handler: async (ctx, args) => {
    const scope = requireScope(args.tenantId, "tenantId");
    return await ctx.db
      .query("tickets")
      .withIndex("by_tenant", (q) => q.eq("tenantId", scope))
      .order("desc")
      .take(25);
  },
});

/** Reads live classification status and routing checkpoint for a ticket. */
export const getDecision = query({
  args: { tenantId: v.string(), docId: v.id("tickets") },
  returns: v.any(),
  handler: async (
    ctx,
    args,
  ): Promise<DecisionResult<typeof supportQuestions>> => {
    const scope = requireScope(args.tenantId, "tenantId");
    const existing = await ctx.db.get("tickets", args.docId);
    if (!existing || existing.tenantId !== scope) {
      return { status: "missing", needsReview: false, truncated: false };
    }
    return await supportTicketDecisions.get(ctx, { docId: args.docId, scope });
  },
});

/** Reactive cursor-paginated queue filtered by classified support intent. */
export const listByIntent = query({
  args: {
    tenantId: v.string(),
    intent: intentValidator,
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    page: v.array(
      v.object({
        docId: v.id("tickets"),
        label: v.string(),
        value: v.number(),
        answerConfidence: v.number(),
        ticket: v.union(ticketDocValidator, v.null()),
      }),
    ),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const scope = requireScope(args.tenantId, "tenantId");
    const result = await supportTicketDecisions.list(
      ctx,
      "intent",
      { scope, label: args.intent },
      args.paginationOpts,
    );
    const page = await Promise.all(
      result.page.map(async (entry) => ({
        ...entry,
        ticket: await ctx.db.get("tickets", entry.docId),
      })),
    );
    return {
      page,
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});

/** Bounded leaderboard of highest-urgency tickets. */
export const topUrgent = query({
  args: { tenantId: v.string(), limit: v.optional(v.number()) },
  returns: v.array(
    v.object({
      docId: v.id("tickets"),
      label: v.string(),
      value: v.number(),
      answerConfidence: v.number(),
      ticket: v.union(ticketDocValidator, v.null()),
    }),
  ),
  handler: async (ctx, args) => {
    const scope = requireScope(args.tenantId, "tenantId");
    const entries = await supportTicketDecisions.top(ctx, "urgency", {
      scope,
      limit: args.limit ?? 10,
    });
    return await Promise.all(
      entries.map(async (entry) => ({
        ...entry,
        ticket: await ctx.db.get("tickets", entry.docId),
      })),
    );
  },
});

/** Paginated human review queue for abstained or truncated support tickets. */
export const reviewQueue = query({
  args: { tenantId: v.string(), paginationOpts: paginationOptsValidator },
  returns: v.object({
    page: v.array(
      v.object({
        docId: v.id("tickets"),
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
        ticket: v.union(ticketDocValidator, v.null()),
      }),
    ),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const scope = requireScope(args.tenantId, "tenantId");
    const result = await supportTicketDecisions.needsReview(ctx, {
      scope,
      paginationOpts: args.paginationOpts,
    });
    const page = await Promise.all(
      result.page.map(async (entry) => ({
        ...entry,
        ticket: await ctx.db.get("tickets", entry.docId),
      })),
    );
    return {
      page,
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});
