import { ConvexError } from "convex/values";
import { Laya, choice, noul, score } from "convex-laya";
import { components } from "./_generated/api.js";
import type { DataModel } from "./_generated/dataModel.js";

export function requireScope(value: string, label: string = "scope"): string {
  // Production apps should also check ctx.auth.getUserIdentity() for tenant membership.
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > 128) {
    throw new ConvexError(`${label} must be 1..128 non-whitespace characters`);
  }
  return normalized;
}

export const laya = new Laya<DataModel>(components.laya, {
  maxParallelism: 2,
  maxDailyInputTokens: 500_000,
});

export const ticketDecisions = laya.index("tickets", {
  state: ({ subject, body, plan }) => ({ subject, body, plan }),
  scope: (doc) => doc.tenantId,
  questions: {
    department: choice("Which support department should handle this ticket?", {
      billing: "Invoices, charges, refunds, or subscription billing",
      tech: "Bugs, outages, errors, or login and integration issues",
      sales: "Pricing, upgrades, enterprise plans, or new purchases",
    }),
    urgency: score("How urgent is this support ticket?", [
      "low",
      "medium",
      "high",
      "critical",
    ]),
    refund: noul("Is the customer explicitly asking for a refund?"),
  },
  minConfidence: {
    "choice:3-5": 0.85,
    default: 0.6,
  },
  reviewOnTruncated: true,
  reviewOnUnevaluated: true,
});
