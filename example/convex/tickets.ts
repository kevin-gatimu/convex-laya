import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { DecisionResult } from "convex-laya";
import {
  action,
  mutation,
  query,
  type ActionCtx,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server.js";
import { laya, ticketDecisions } from "./decisions.js";

const departmentValidator = v.union(
  v.literal("billing"),
  v.literal("tech"),
  v.literal("sales"),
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

async function requireTenantScope(
  _ctx: QueryCtx | MutationCtx | ActionCtx,
  tenantId: string,
): Promise<string> {
  // Production apps should also call ctx.auth.getUserIdentity() and verify tenant membership.
  const normalized = tenantId.trim();
  if (normalized.length === 0 || normalized.length > 128) {
    throw new ConvexError("tenantId must be 1..128 non-whitespace characters");
  }
  return normalized;
}

/** Creates a support ticket and atomically enqueues System 1 classification. */
export const create = mutation({
  args: {
    tenantId: v.string(),
    subject: v.string(),
    body: v.string(),
    plan: planValidator,
  },
  returns: v.id("tickets"),
  handler: async (ctx, args) => {
    const scope = await requireTenantScope(ctx, args.tenantId);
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
    await ticketDecisions.enqueue(ctx, { docId, doc, scope });
    return docId;
  },
});

/** Updates an existing tenant ticket and re-enqueues classification if indexed fields changed. */
export const update = mutation({
  args: {
    tenantId: v.string(),
    docId: v.id("tickets"),
    subject: v.optional(v.string()),
    body: v.optional(v.string()),
    plan: v.optional(planValidator),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const scope = await requireTenantScope(ctx, args.tenantId);
    const existing = await ctx.db.get("tickets", args.docId);
    if (!existing || existing.tenantId !== scope) {
      throw new ConvexError("Ticket not found for tenant");
    }
    await ctx.db.patch("tickets", args.docId, {
      ...(args.subject !== undefined ? { subject: args.subject } : {}),
      ...(args.body !== undefined ? { body: args.body } : {}),
      ...(args.plan !== undefined ? { plan: args.plan } : {}),
    });
    const updated = await ctx.db.get("tickets", args.docId);
    if (updated) {
      await ticketDecisions.enqueue(ctx, {
        docId: args.docId,
        doc: updated,
        scope,
      });
    }
    return null;
  },
});

/** Deletes a ticket and removes its Laya decision state and answer index rows. */
export const remove = mutation({
  args: {
    tenantId: v.string(),
    docId: v.id("tickets"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const scope = await requireTenantScope(ctx, args.tenantId);
    const existing = await ctx.db.get("tickets", args.docId);
    if (!existing || existing.tenantId !== scope) {
      throw new ConvexError("Ticket not found for tenant");
    }
    await ctx.db.delete("tickets", args.docId);
    await ticketDecisions.remove(ctx, { docId: args.docId, scope });
    return null;
  },
});

/** Lists up to 25 most recent tickets for a tenant. */
export const listRecent = query({
  args: {
    tenantId: v.string(),
  },
  returns: v.array(ticketDocValidator),
  handler: async (ctx, args) => {
    const scope = await requireTenantScope(ctx, args.tenantId);
    return await ctx.db
      .query("tickets")
      .withIndex("by_tenant", (q) => q.eq("tenantId", scope))
      .order("desc")
      .take(25);
  },
});

/** Reads a single ticket's live Laya classification state. */
export const getDecision = query({
  args: {
    tenantId: v.string(),
    docId: v.id("tickets"),
  },
  returns: v.any(),
  handler: async (
    ctx,
    args,
  ): Promise<DecisionResult<typeof ticketDecisions.config.questions>> => {
    const scope = await requireTenantScope(ctx, args.tenantId);
    const existing = await ctx.db.get("tickets", args.docId);
    if (!existing || existing.tenantId !== scope) {
      return {
        status: "missing",
        needsReview: false,
        truncated: false,
      };
    }
    return await ticketDecisions.get(ctx, { docId: args.docId, scope });
  },
});

/** Lists confident, auto-routed tickets for a specific department queue. */
export const listByDepartment = query({
  args: {
    tenantId: v.string(),
    department: departmentValidator,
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
    const scope = await requireTenantScope(ctx, args.tenantId);
    const result = await ticketDecisions.list(
      ctx,
      "department",
      { scope, label: args.department },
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

/** Lists the top urgent tickets in a tenant ranked by expected urgency score. */
export const topUrgent = query({
  args: {
    tenantId: v.string(),
    limit: v.optional(v.number()),
  },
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
    const scope = await requireTenantScope(ctx, args.tenantId);
    const entries = await ticketDecisions.top(ctx, "urgency", {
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

/** Paginated human review queue containing abstained and truncated tickets. */
export const reviewQueue = query({
  args: {
    tenantId: v.string(),
    paginationOpts: paginationOptsValidator,
  },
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
    const scope = await requireTenantScope(ctx, args.tenantId);
    const result = await ticketDecisions.needsReview(ctx, {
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

/** Executes a stateless one-off System 1 decision without persisting to tables. */
export const tryDecide = action({
  args: {
    tenantId: v.string(),
    subject: v.string(),
    body: v.string(),
    plan: planValidator,
  },
  returns: v.any(),
  handler: async (ctx, args) => {
    await requireTenantScope(ctx, args.tenantId);
    return await laya.decide(ctx, {
      state: {
        subject: args.subject,
        body: args.body,
        plan: args.plan,
      },
      questions: ticketDecisions.config.questions,
    });
  },
});
