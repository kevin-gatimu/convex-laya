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
});
