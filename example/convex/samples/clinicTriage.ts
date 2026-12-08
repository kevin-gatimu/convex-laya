import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import {
  choice,
  defineQuestions,
  noul,
  score,
  type DecisionResult,
} from "convex-laya";
import { action, mutation, query } from "../_generated/server.js";
import { laya, requireScope } from "../decisions.js";

export const clinicQuestions = defineQuestions({
  department: choice("Which clinic desk should handle this message?", {
    general: "General practice, prescriptions, checkups",
    cardiology: "Chest pain, palpitations, blood pressure, cardiac symptoms",
    pediatrics: "Child symptoms, pediatric appointments, vaccinations",
    admin: "Scheduling, billing, insurance paperwork, hours",
  }),
  urgency: score("How urgent is this patient message?", [
    "routine",
    "same_week",
    "same_day",
    "emergency",
  ]),
  needsClinician: noul(
    "Does this message require a licensed clinician rather than admin staff?",
  ),
});

export const clinicDecisions = laya.index("patientMessages", {
  // Send only the sanitized message text; never project patient names, DOBs, or IDs.
  state: ({ message }) => ({ message }),
  scope: (doc) => doc.clinicId,
  questions: clinicQuestions,
  minConfidence: {
    "choice:3-5": 0.85,
    noul: 0.8,
    default: 0.75,
  },
  reviewOnTruncated: true,
  reviewOnUnevaluated: true,
});

const channelValidator = v.union(
  v.literal("portal"),
  v.literal("sms"),
  v.literal("email"),
);

const patientMessageValidator = v.object({
  _id: v.id("patientMessages"),
  _creationTime: v.number(),
  clinicId: v.string(),
  message: v.string(),
  channel: channelValidator,
  reviewedBy: v.optional(v.string()),
  reviewedAt: v.optional(v.number()),
  createdAt: v.number(),
});

/** Submits a patient message and enqueues PII-minimized triage. */
export const submit = mutation({
  args: {
    clinicId: v.string(),
    message: v.string(),
    channel: channelValidator,
  },
  returns: v.id("patientMessages"),
  handler: async (ctx, args) => {
    const scope = requireScope(args.clinicId, "clinicId");
    const docId = await ctx.db.insert("patientMessages", {
      clinicId: scope,
      message: args.message,
      channel: args.channel,
      createdAt: Date.now(),
    });
    const doc = await ctx.db.get("patientMessages", docId);
    if (!doc) {
      throw new ConvexError("Inserted patient message not found");
    }
    await clinicDecisions.enqueue(ctx, { docId, doc, scope });
    return docId;
  },
});

/** Records explicit clinician sign-off on a flagged patient message. */
export const markReviewed = mutation({
  args: {
    clinicId: v.string(),
    docId: v.id("patientMessages"),
    clinicianId: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const scope = requireScope(args.clinicId, "clinicId");
    const clinician = requireScope(args.clinicianId, "clinicianId");
    const existing = await ctx.db.get("patientMessages", args.docId);
    if (!existing || existing.clinicId !== scope) {
      throw new ConvexError("Patient message not found for clinic");
    }
    await ctx.db.patch("patientMessages", args.docId, {
      reviewedBy: clinician,
      reviewedAt: Date.now(),
    });
    return null;
  },
});

/** Lists recent messages submitted to a clinic. */
export const listRecent = query({
  args: { clinicId: v.string() },
  returns: v.array(patientMessageValidator),
  handler: async (ctx, args) => {
    const scope = requireScope(args.clinicId, "clinicId");
    return await ctx.db
      .query("patientMessages")
      .withIndex("by_clinic", (q) => q.eq("clinicId", scope))
      .order("desc")
      .take(25);
  },
});

/** Reads live triage decision and `region` provenance for a message. */
export const getDecision = query({
  args: { clinicId: v.string(), docId: v.id("patientMessages") },
  returns: v.any(),
  handler: async (
    ctx,
    args,
  ): Promise<DecisionResult<typeof clinicQuestions>> => {
    const scope = requireScope(args.clinicId, "clinicId");
    const existing = await ctx.db.get("patientMessages", args.docId);
    if (!existing || existing.clinicId !== scope) {
      return { status: "missing", needsReview: false, truncated: false };
    }
    return await clinicDecisions.get(ctx, { docId: args.docId, scope });
  },
});

/** Clinician-in-the-loop review queue for abstained or truncated messages. */
export const reviewQueue = query({
  args: { clinicId: v.string(), paginationOpts: paginationOptsValidator },
  returns: v.object({
    page: v.array(
      v.object({
        docId: v.id("patientMessages"),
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
        messageDoc: v.union(patientMessageValidator, v.null()),
      }),
    ),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const scope = requireScope(args.clinicId, "clinicId");
    const result = await clinicDecisions.needsReview(ctx, {
      scope,
      paginationOpts: args.paginationOpts,
    });
    const page = await Promise.all(
      result.page.map(async (entry) => ({
        ...entry,
        messageDoc: await ctx.db.get("patientMessages", entry.docId),
      })),
    );
    return {
      page,
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});

/** One-off Swiss-residency (`x-laya-residency: ch`) triage check without persistence. */
export const triageOneOff = action({
  args: { clinicId: v.string(), message: v.string() },
  returns: v.any(),
  handler: async (ctx, args) => {
    requireScope(args.clinicId, "clinicId");
    return await laya.decide(ctx, {
      state: { message: args.message },
      questions: clinicQuestions,
      residency: "ch",
    });
  },
});
