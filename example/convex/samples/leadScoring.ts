import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import { choice, defineQuestions, score } from "convex-laya";
import { mutation, query } from "../_generated/server.js";
import { laya, requireScope } from "../decisions.js";

export const leadQuestions = defineQuestions({
  fit: score("How strong is this lead for our B2B SaaS platform?", [
    "poor",
    "weak",
    "good",
    "ideal",
  ]),
  buyingStage: choice("What buying stage does this lead reflect?", {
    awareness: "Early problem awareness or newsletter interest",
    research: "Evaluating capabilities and comparing approaches",
    evaluating: "Active technical/security review or POC",
    ready_to_buy: "Requesting pricing, procurement, or contract now",
  }),
  persona: choice("What buyer persona is this contact?", {
    executive: "VP, CTO, Founder, or Head of department",
    engineer: "Software engineer, architect, or SRE",
    operator: "RevOps, support lead, or product manager",
    student: "Academic, student, or hobbyist",
    other: "Unknown or outside categories",
  }),
});

export const leadDecisions = laya.index("leads", {
  state: ({ company, notes, source }) => ({ company, notes, source }),
  scope: (doc) => doc.orgId,
  questions: leadQuestions,
  minConfidence: 0.55,
});

const sourceValidator = v.union(
  v.literal("web_form"),
  v.literal("demo_request"),
  v.literal("crm_note"),
);

const buyingStageValidator = v.union(
  v.literal("awareness"),
  v.literal("research"),
  v.literal("evaluating"),
  v.literal("ready_to_buy"),
);

const leadDocValidator = v.object({
  _id: v.id("leads"),
  _creationTime: v.number(),
  orgId: v.string(),
  company: v.string(),
  notes: v.string(),
  source: sourceValidator,
  createdAt: v.number(),
});

/** Saves or updates a sales lead and enqueues free-text lead scoring. */
export const upsert = mutation({
  args: {
    orgId: v.string(),
    docId: v.optional(v.id("leads")),
    company: v.string(),
    notes: v.string(),
    source: sourceValidator,
  },
  returns: v.id("leads"),
  handler: async (ctx, args) => {
    const scope = requireScope(args.orgId, "orgId");
    let docId = args.docId;
    if (docId) {
      const existing = await ctx.db.get("leads", docId);
      if (!existing || existing.orgId !== scope) {
        throw new ConvexError("Lead not found for org");
      }
      await ctx.db.patch("leads", docId, {
        company: args.company,
        notes: args.notes,
        source: args.source,
      });
    } else {
      docId = await ctx.db.insert("leads", {
        orgId: scope,
        company: args.company,
        notes: args.notes,
        source: args.source,
        createdAt: Date.now(),
      });
    }
    const doc = await ctx.db.get("leads", docId);
    if (!doc) {
      throw new ConvexError("Lead not found after upsert");
    }
    await leadDecisions.enqueue(ctx, { docId, doc, scope });
    return docId;
  },
});

/** Removes a lead and deletes its Laya scoring index rows. */
export const remove = mutation({
  args: { orgId: v.string(), docId: v.id("leads") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const scope = requireScope(args.orgId, "orgId");
    const existing = await ctx.db.get("leads", args.docId);
    if (!existing || existing.orgId !== scope) {
      throw new ConvexError("Lead not found for org");
    }
    await ctx.db.delete("leads", args.docId);
    await leadDecisions.remove(ctx, { docId: args.docId, scope });
    return null;
  },
});

/** Live zero-polling sales leaderboard ordered by `fit` score descending. */
export const topLeads = query({
  args: { orgId: v.string(), limit: v.optional(v.number()) },
  returns: v.array(
    v.object({
      docId: v.id("leads"),
      label: v.string(),
      value: v.number(),
      answerConfidence: v.number(),
      lead: v.union(leadDocValidator, v.null()),
    }),
  ),
  handler: async (ctx, args) => {
    const scope = requireScope(args.orgId, "orgId");
    const rows = await leadDecisions.top(ctx, "fit", {
      scope,
      order: "desc",
      limit: args.limit ?? 25,
    });
    return await Promise.all(
      rows.map(async (entry) => ({
        ...entry,
        lead: await ctx.db.get("leads", entry.docId),
      })),
    );
  },
});

/** Cursor-paginated leads filtered by `buyingStage` choice label. */
export const byStage = query({
  args: {
    orgId: v.string(),
    buyingStage: buyingStageValidator,
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({
    page: v.array(
      v.object({
        docId: v.id("leads"),
        label: v.string(),
        value: v.number(),
        answerConfidence: v.number(),
        lead: v.union(leadDocValidator, v.null()),
      }),
    ),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const scope = requireScope(args.orgId, "orgId");
    const result = await leadDecisions.list(
      ctx,
      "buyingStage",
      { scope, label: args.buyingStage },
      args.paginationOpts,
    );
    const page = await Promise.all(
      result.page.map(async (entry) => ({
        ...entry,
        lead: await ctx.db.get("leads", entry.docId),
      })),
    );
    return {
      page,
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});
