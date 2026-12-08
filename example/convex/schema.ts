import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  tickets: defineTable({
    tenantId: v.string(),
    subject: v.string(),
    body: v.string(),
    plan: v.union(v.literal("free"), v.literal("pro"), v.literal("enterprise")),
    createdAt: v.number(),
  }).index("by_tenant", ["tenantId", "createdAt"]),

  patientMessages: defineTable({
    clinicId: v.string(),
    message: v.string(),
    channel: v.union(v.literal("portal"), v.literal("sms"), v.literal("email")),
    reviewedBy: v.optional(v.string()),
    reviewedAt: v.optional(v.number()),
    createdAt: v.number(),
  }).index("by_clinic", ["clinicId", "createdAt"]),

  posts: defineTable({
    workspaceId: v.string(),
    authorId: v.string(),
    body: v.string(),
    visibility: v.union(
      v.literal("pending"),
      v.literal("published"),
      v.literal("needs_review"),
      v.literal("removed"),
    ),
    createdAt: v.number(),
  })
    .index("by_workspace", ["workspaceId", "createdAt"])
    .index("by_workspace_visibility", [
      "workspaceId",
      "visibility",
      "createdAt",
    ]),

  leads: defineTable({
    orgId: v.string(),
    company: v.string(),
    notes: v.string(),
    source: v.union(
      v.literal("web_form"),
      v.literal("demo_request"),
      v.literal("crm_note"),
    ),
    createdAt: v.number(),
  }).index("by_org", ["orgId", "createdAt"]),

  agentRuns: defineTable({
    sessionId: v.string(),
    userMessage: v.string(),
    chosenTool: v.string(),
    modelTier: v.union(
      v.literal("fast"),
      v.literal("reasoning"),
      v.literal("human_handoff"),
    ),
    confidence: v.number(),
    latencyMs: v.number(),
    createdAt: v.number(),
  }).index("by_session", ["sessionId", "createdAt"]),
});
