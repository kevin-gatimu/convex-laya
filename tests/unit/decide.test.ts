import { afterEach, describe, expect, it } from "vitest";
import { defineTestApp } from "convex-test";
import { defineSchema } from "convex/server";
import { ConvexError, type Value } from "convex/values";
import {
  choice,
  defineQuestions,
  FakeLayaTransport,
  Laya,
  LayaAPIError,
  noul,
  score,
  setLayaTransportOverride,
} from "../../src/client/index.js";
import layaTest from "../../src/test.js";
import singleSuccess from "../../fixtures/single-success.json" with { type: "json" };

const app = defineTestApp({
  schema: defineSchema({}),
  components: { laya: layaTest },
});
const { createTest } = app.defineModules({});
const laya = new Laya(app.components.laya);

const ticketQuestions = defineQuestions({
  department: choice("Which team should handle this ticket?", {
    billing: "Invoices, charges, refunds",
    tech: "Bugs, outages, login problems",
    sales: "Pricing, upgrades, new purchases",
  }),
  urgency: score("How urgent is this ticket?", [
    "low",
    "medium",
    "high",
    "critical",
  ]),
  refund: noul("Is the customer explicitly asking for a refund?"),
});

afterEach(() => {
  setLayaTransportOverride(null);
});

describe("Component decide, models, and usage actions", () => {
  it("runs laya.decide(), laya.models(), and laya.usage() through convex-test", async () => {
    const withoutLevel = structuredClone(singleSuccess) as Record<string, any>;
    delete withoutLevel.answers.urgency.level;

    const fake = new FakeLayaTransport({
      predict: async () => ({
        data: withoutLevel as never,
        region: "ch",
        creditsCharged: 118,
        freeRunsRemaining: 99,
      }),
    });
    setLayaTransportOverride(fake);

    const t = createTest();
    const result = await t.action(async (ctx) => {
      return await laya.decide(ctx, {
        state: { subject: "Duplicate charge", body: "Charged twice" },
        questions: ticketQuestions,
        model: "english",
        lang: "en",
        residency: "ch",
      });
    });

    expect(result.region).toBe("ch");
    expect(result.creditsCharged).toBe(118);
    expect(result.freeRunsRemaining).toBe(99);
    expect(result.data.answers.department.choice).toBe("billing");
    expect(result.data.answers.urgency.score).toBe(2.15);
    expect(result.data.answers.urgency.level).toBe("high");
    expect(result.data.answers.refund.noul).toBe(0.91);

    const models = await t.action(async (ctx) => laya.models(ctx));
    expect(models.models.map((m) => m.id)).toContain("english");

    const usage = await t.action(async (ctx) => laya.usage(ctx));
    expect(usage.credits_remaining).toBe(10_000);
  });

  it("throws sanitized ConvexError on upstream quota failures without leaking state", async () => {
    const sensitiveInput = "SECRET_BODY_PII_DO_NOT_LOG";
    setLayaTransportOverride(
      new FakeLayaTransport({
        predict: async () => {
          throw new LayaAPIError(
            402,
            "insufficient_credits",
            "Insufficient credits",
          );
        },
      }),
    );

    const t = createTest();
    let caught: unknown;
    try {
      await t.action(async (ctx) => {
        return await laya.decide(ctx, {
          state: sensitiveInput,
          questions: { refund: ticketQuestions.refund },
        });
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ConvexError);
    const data = (caught as ConvexError<Record<string, Value>>).data;
    expect(data.category).toBe("quota");
    expect(data.retryable).toBe(false);
    expect(JSON.stringify(data)).not.toContain(sensitiveInput);
  });

  it("throws sanitized config ConvexError when LAYA_API_KEY is missing", async () => {
    const t = createTest();
    let caught: unknown;
    try {
      await t.action(async (ctx) => {
        return await laya.usage(ctx);
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ConvexError);
    const data = (caught as ConvexError<Record<string, Value>>).data;
    expect(data.category).toBe("config");
    expect(data.status).toBe(401);
    expect(data.retryable).toBe(false);
  });
});
