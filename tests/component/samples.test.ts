/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { api } from "../../example/convex/_generated/api.js";
import exampleSchema from "../../example/convex/schema.js";
import {
  FakeLayaTransport,
  setLayaTransportOverride,
  type BatchItemOutcome,
  type Questions,
} from "../../src/client/index.js";
import { register } from "../../src/test.js";

const exampleModules = import.meta.glob("../../example/convex/**/*.ts");

function setupExampleTest() {
  const t = convexTest(exampleSchema, exampleModules);
  register(t, "laya");
  return t;
}

async function flush(t: ReturnType<typeof setupExampleTest>): Promise<void> {
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

describe("5 Laya Studio category samples integration suite", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    setLayaTransportOverride(null);
    vi.useRealTimers();
  });

  it("1. Operations & support: enqueues multilingual tickets, filters by intent, ranks topUrgent, and gates reviewQueue", async () => {
    const t = setupExampleTest();
    setLayaTransportOverride(
      new FakeLayaTransport({
        predictBatch: async (items) => ({
          data: items.map((item, idx) => {
            const subj = String((item.state as { subject?: string }).subject);
            const isAmbiguous = subj.includes("Quick");
            const intent = subj.includes("Error") ? "technical_help" : "refund";
            return {
              ok: true as const,
              data: {
                id: `sup_${idx}`,
                model: "laya-rl-agent",
                answers: {
                  intent: {
                    type: "choice",
                    choice: intent,
                    probabilities: {
                      refund: intent === "refund" ? 0.92 : 0.02,
                      technical_help: intent === "technical_help" ? 0.91 : 0.02,
                      cancellation: 0.02,
                      billing: 0.02,
                      other: 0.02,
                    },
                    confidence: isAmbiguous ? 0.45 : 0.92,
                  },
                  urgency: {
                    type: "score",
                    score: intent === "technical_help" ? 2.8 : 1.7,
                    legend: {
                      "0": "routine",
                      "1": "soon",
                      "2": "urgent",
                      "3": "blocking",
                    },
                    probabilities: { "0": 0.05, "1": 0.1, "2": 0.65, "3": 0.2 },
                    confidence: 0.88,
                  },
                  frustration: {
                    type: "score",
                    score: 1.5,
                    legend: {
                      "0": "calm",
                      "1": "concerned",
                      "2": "annoyed",
                      "3": "very angry",
                    },
                    probabilities: { "0": 0.1, "1": 0.4, "2": 0.4, "3": 0.1 },
                    confidence: 0.85,
                  },
                  churnRisk: {
                    type: "noul",
                    noul: 0.2,
                    confidence: 0.85,
                  },
                },
                usage: { input_tokens: 25, output_tokens: 0 },
                routing: {
                  model: subj.includes("Error")
                    ? "laya/systemone-ml-v1"
                    : "laya/systemone-en-v1",
                  reason: subj.includes("Error") ? "multilingual" : "english",
                },
              },
            };
          }) as BatchItemOutcome<Questions>[],
        }),
      }),
    );

    const enId = await t.mutation(api.samples.supportTickets.create, {
      tenantId: "acme",
      subject: "Charged twice",
      body: "Please refund duplicate charge",
      plan: "pro",
    });
    const esId = await t.mutation(api.samples.supportTickets.create, {
      tenantId: "acme",
      subject: "Error 503 produccion",
      body: "OAuth devuelve 503",
      plan: "enterprise",
    });
    const ambId = await t.mutation(api.samples.supportTickets.create, {
      tenantId: "acme",
      subject: "Quick note",
      body: "Checking status",
      plan: "free",
    });
    await flush(t);

    const esDecision = await t.query(api.samples.supportTickets.getDecision, {
      tenantId: "acme",
      docId: esId,
    });
    expect(esDecision.checkpoint).toBe("laya/systemone-ml-v1");

    const refunds = await t.query(api.samples.supportTickets.listByIntent, {
      tenantId: "acme",
      intent: "refund",
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(refunds.page.map((r) => r.docId)).toEqual([enId]);

    const urgent = await t.query(api.samples.supportTickets.topUrgent, {
      tenantId: "acme",
      limit: 5,
    });
    expect(urgent[0]?.docId).toBe(esId);

    const review = await t.query(api.samples.supportTickets.reviewQueue, {
      tenantId: "acme",
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(review.page.map((r) => r.docId)).toEqual([ambId]);
  });

  it("2. Understanding text (CH): sends only PII-minimized message, persists region=ch, and supports clinician sign-off", async () => {
    const t = setupExampleTest();
    const seenStates: unknown[] = [];

    setLayaTransportOverride(
      new FakeLayaTransport({
        predictBatch: async (items) => {
          for (const item of items) {
            seenStates.push(item.state);
          }
          return {
            region: "ch",
            data: items.map((_, idx) => ({
              ok: true as const,
              data: {
                id: `ch_${idx}`,
                model: "laya-rl-agent",
                answers: {
                  department: {
                    type: "choice",
                    choice: "cardiology",
                    probabilities: {
                      general: 0.1,
                      cardiology: 0.8,
                      pediatrics: 0.05,
                      admin: 0.05,
                    },
                    confidence: 0.72,
                  },
                  urgency: {
                    type: "score",
                    score: 2.7,
                    legend: {
                      "0": "routine",
                      "1": "same_week",
                      "2": "same_day",
                      "3": "emergency",
                    },
                    probabilities: { "0": 0, "1": 0.1, "2": 0.2, "3": 0.7 },
                    confidence: 0.91,
                  },
                  needsClinician: {
                    type: "noul",
                    noul: 0.94,
                    confidence: 0.92,
                  },
                },
                usage: { input_tokens: 18, output_tokens: 0 },
              },
            })) as BatchItemOutcome<Questions>[],
          };
        },
        predict: async () => ({
          region: "ch",
          data: {
            id: "ch_oneoff",
            model: "laya-rl-agent",
            answers: {
              department: {
                type: "choice",
                choice: "cardiology",
                probabilities: {
                  general: 0.1,
                  cardiology: 0.85,
                  pediatrics: 0.03,
                  admin: 0.02,
                },
                confidence: 0.9,
              },
              urgency: {
                type: "score",
                score: 2.8,
                legend: {
                  "0": "routine",
                  "1": "same_week",
                  "2": "same_day",
                  "3": "emergency",
                },
                probabilities: { "0": 0, "1": 0.05, "2": 0.15, "3": 0.8 },
                confidence: 0.91,
              },
              needsClinician: { type: "noul", noul: 0.96, confidence: 0.94 },
            } as never,
            usage: { input_tokens: 18, output_tokens: 0 },
          },
        }),
      }),
    );

    const msgId = await t.mutation(api.samples.clinicTriage.submit, {
      clinicId: "zurich-clinic",
      message: "Chest tightness climbing stairs since morning.",
      channel: "portal",
    });
    await flush(t);

    expect(seenStates).toEqual([
      { message: "Chest tightness climbing stairs since morning." },
    ]);

    const decision = await t.query(api.samples.clinicTriage.getDecision, {
      clinicId: "zurich-clinic",
      docId: msgId,
    });
    expect(decision.status).toBe("decided");
    expect(decision.region).toBe("ch");
    expect(decision.needsReview).toBe(true);

    const queue = await t.query(api.samples.clinicTriage.reviewQueue, {
      clinicId: "zurich-clinic",
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(queue.page.map((entry) => entry.docId)).toEqual([msgId]);

    await t.mutation(api.samples.clinicTriage.markReviewed, {
      clinicId: "zurich-clinic",
      docId: msgId,
      clinicianId: "dr-muller",
    });
    const recent = await t.query(api.samples.clinicTriage.listRecent, {
      clinicId: "zurich-clinic",
    });
    expect(recent[0]?.reviewedBy).toBe("dr-muller");

    const oneOff = await t.action(api.samples.clinicTriage.triageOneOff, {
      clinicId: "zurich-clinic",
      message: "Mild headache",
    });
    expect((oneOff as { region?: string }).region).toBe("ch");
  });

  it("3. Trust & safety: Triggers + onDecided transition posts to published, needs_review, and removed", async () => {
    const t = setupExampleTest();
    setLayaTransportOverride(
      new FakeLayaTransport({
        predictBatch: async (items) => ({
          data: items.map((item, idx) => {
            const body = String((item.state as { body?: string }).body);
            const isToxic = body.includes("threat");
            const isAmbiguous = body.includes("unclear");
            return {
              ok: true as const,
              data: {
                id: `mod_${idx}`,
                model: "laya-rl-agent",
                answers: {
                  toxicity: {
                    type: "score",
                    score: isToxic ? 2.6 : 0.1,
                    legend: {
                      "0": "clean",
                      "1": "mild",
                      "2": "toxic",
                      "3": "severe",
                    },
                    probabilities: isToxic
                      ? { "0": 0.05, "1": 0.05, "2": 0.2, "3": 0.7 }
                      : { "0": 0.9, "1": 0.08, "2": 0.02, "3": 0 },
                    confidence: isAmbiguous ? 0.4 : 0.92,
                  },
                  harassment: {
                    type: "noul",
                    noul: isToxic ? 0.85 : 0.04,
                    confidence: 0.9,
                  },
                  threats: {
                    type: "noul",
                    noul: isToxic ? 0.88 : 0.02,
                    confidence: 0.9,
                  },
                  spam: {
                    type: "noul",
                    noul: 0.03,
                    confidence: 0.9,
                  },
                },
                usage: { input_tokens: 20, output_tokens: 0 },
              },
            };
          }) as BatchItemOutcome<Questions>[],
        }),
      }),
    );

    const pClean = await t.mutation(api.samples.contentModeration.createPost, {
      workspaceId: "ws1",
      authorId: "u1",
      body: "Helpful benchmark summary.",
    });
    const pToxic = await t.mutation(api.samples.contentModeration.createPost, {
      workspaceId: "ws1",
      authorId: "u2",
      body: "Explicit violence threat message.",
    });
    const pReview = await t.mutation(api.samples.contentModeration.createPost, {
      workspaceId: "ws1",
      authorId: "u3",
      body: "Sarcastic unclear banter",
    });
    await flush(t);

    const published = await t.query(api.samples.contentModeration.listFeed, {
      workspaceId: "ws1",
      visibility: "published",
    });
    const removed = await t.query(api.samples.contentModeration.listFeed, {
      workspaceId: "ws1",
      visibility: "removed",
    });
    const needsReview = await t.query(api.samples.contentModeration.listFeed, {
      workspaceId: "ws1",
      visibility: "needs_review",
    });

    expect(published.map((p) => p._id)).toEqual([pClean]);
    expect(removed.map((p) => p._id)).toEqual([pToxic]);
    expect(needsReview.map((p) => p._id)).toEqual([pReview]);
  });

  it("4. Sales: topLeads ranks fit descending and byStage filters by buyingStage", async () => {
    const t = setupExampleTest();
    setLayaTransportOverride(
      new FakeLayaTransport({
        predictBatch: async (items) => ({
          data: items.map((item, idx) => {
            const company = String(
              (item.state as { company?: string }).company,
            );
            const ideal = company === "Enterprise Co";
            return {
              ok: true as const,
              data: {
                id: `lead_${idx}`,
                model: "laya-rl-agent",
                answers: {
                  fit: {
                    type: "score",
                    score: ideal ? 2.9 : 1.2,
                    legend: {
                      "0": "poor",
                      "1": "weak",
                      "2": "good",
                      "3": "ideal",
                    },
                    probabilities: ideal
                      ? { "0": 0, "1": 0.05, "2": 0.15, "3": 0.8 }
                      : { "0": 0.2, "1": 0.5, "2": 0.25, "3": 0.05 },
                    confidence: 0.88,
                  },
                  buyingStage: {
                    type: "choice",
                    choice: ideal ? "ready_to_buy" : "awareness",
                    probabilities: {
                      awareness: ideal ? 0.03 : 0.85,
                      research: 0.05,
                      evaluating: 0.05,
                      ready_to_buy: ideal ? 0.87 : 0.05,
                    },
                    confidence: 0.85,
                  },
                  persona: {
                    type: "choice",
                    choice: ideal ? "executive" : "student",
                    probabilities: {
                      executive: ideal ? 0.85 : 0.05,
                      engineer: 0.05,
                      operator: 0.05,
                      student: ideal ? 0.02 : 0.8,
                      other: 0.03,
                    },
                    confidence: 0.82,
                  },
                },
                usage: { input_tokens: 22, output_tokens: 0 },
              },
            };
          }) as BatchItemOutcome<Questions>[],
        }),
      }),
    );

    const lowId = await t.mutation(api.samples.leadScoring.upsert, {
      orgId: "sales1",
      company: "Hobby Project",
      notes: "Just exploring documentation",
      source: "web_form",
    });
    const highId = await t.mutation(api.samples.leadScoring.upsert, {
      orgId: "sales1",
      company: "Enterprise Co",
      notes: "VP Eng wants annual SOC2 contract for 200 seats",
      source: "demo_request",
    });
    await flush(t);

    const leaderboard = await t.query(api.samples.leadScoring.topLeads, {
      orgId: "sales1",
      limit: 10,
    });
    expect(leaderboard.map((l) => l.docId)).toEqual([highId, lowId]);
    expect(leaderboard[0]?.value).toBeGreaterThan(leaderboard[1]!.value);

    const ready = await t.query(api.samples.leadScoring.byStage, {
      orgId: "sales1",
      buyingStage: "ready_to_buy",
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(ready.page.map((l) => l.docId)).toEqual([highId]);
  });

  it("5. AI agents: synchronous routeStep picks fast, reasoning, or human_handoff tier and logs runs", async () => {
    const t = setupExampleTest();
    setLayaTransportOverride(
      new FakeLayaTransport({
        predict: async (req) => {
          const msg = String(req.state);
          if (msg.includes("invoice")) {
            return {
              data: {
                id: "ag_fast",
                model: "laya-rl-agent",
                answers: {
                  difficulty: {
                    type: "score",
                    score: 0.4,
                    legend: {
                      "0": "trivial",
                      "1": "standard",
                      "2": "complex",
                      "3": "expert",
                    },
                    probabilities: { "0": 0.7, "1": 0.2, "2": 0.1, "3": 0 },
                    confidence: 0.91,
                  },
                  domain: {
                    type: "choice",
                    choice: "billing_action",
                    probabilities: {
                      docs_lookup: 0.05,
                      billing_action: 0.9,
                      code_debug: 0.02,
                      general_chat: 0.03,
                    },
                    confidence: 0.92,
                  },
                  tool: {
                    type: "choice",
                    choice: "get_invoice",
                    probabilities: {
                      search_kb: 0.05,
                      get_invoice: 0.91,
                      run_diagnostics: 0.02,
                      reply_directly: 0.02,
                    },
                    confidence: 0.93,
                  },
                } as never,
                usage: { input_tokens: 14, output_tokens: 0 },
              },
            };
          }
          if (msg.includes("unclear")) {
            return {
              data: {
                id: "ag_handoff",
                model: "laya-rl-agent",
                answers: {
                  difficulty: {
                    type: "score",
                    score: 1.8,
                    legend: {
                      "0": "trivial",
                      "1": "standard",
                      "2": "complex",
                      "3": "expert",
                    },
                    probabilities: { "0": 0.1, "1": 0.3, "2": 0.4, "3": 0.2 },
                    confidence: 0.42,
                  },
                  domain: {
                    type: "choice",
                    choice: "general_chat",
                    probabilities: {
                      docs_lookup: 0.25,
                      billing_action: 0.25,
                      code_debug: 0.25,
                      general_chat: 0.25,
                    },
                    confidence: 0.4,
                  },
                  tool: {
                    type: "choice",
                    choice: "reply_directly",
                    probabilities: {
                      search_kb: 0.25,
                      get_invoice: 0.25,
                      run_diagnostics: 0.25,
                      reply_directly: 0.25,
                    },
                    confidence: 0.4,
                  },
                } as never,
                usage: { input_tokens: 10, output_tokens: 0 },
              },
            };
          }
          return {
            data: {
              id: "ag_reason",
              model: "laya-rl-agent",
              answers: {
                difficulty: {
                  type: "score",
                  score: 2.5,
                  legend: {
                    "0": "trivial",
                    "1": "standard",
                    "2": "complex",
                    "3": "expert",
                  },
                  probabilities: { "0": 0, "1": 0.1, "2": 0.3, "3": 0.6 },
                  confidence: 0.89,
                },
                domain: {
                  type: "choice",
                  choice: "code_debug",
                  probabilities: {
                    docs_lookup: 0.05,
                    billing_action: 0.02,
                    code_debug: 0.9,
                    general_chat: 0.03,
                  },
                  confidence: 0.9,
                },
                tool: {
                  type: "choice",
                  choice: "run_diagnostics",
                  probabilities: {
                    search_kb: 0.05,
                    get_invoice: 0.02,
                    run_diagnostics: 0.9,
                    reply_directly: 0.03,
                  },
                  confidence: 0.9,
                },
              } as never,
              usage: { input_tokens: 18, output_tokens: 0 },
            },
          };
        },
      }),
    );

    const rFast = await t.action(api.samples.agentRouter.routeStep, {
      sessionId: "sess_1",
      userMessage: "Download my last invoice",
    });
    expect(rFast.modelTier).toBe("fast");
    expect(rFast.chosenTool).toBe("get_invoice");

    const rReason = await t.action(api.samples.agentRouter.routeStep, {
      sessionId: "sess_1",
      userMessage: "Debug multi-region lease race in production",
    });
    expect(rReason.modelTier).toBe("reasoning");
    expect(rReason.chosenTool).toBe("run_diagnostics");

    const rHandoff = await t.action(api.samples.agentRouter.routeStep, {
      sessionId: "sess_1",
      userMessage: "unclear request",
    });
    expect(rHandoff.modelTier).toBe("human_handoff");
    expect(rHandoff.chosenTool).toBe("escalate_human");

    const runs = await t.query(api.samples.agentRouter.listRuns, {
      sessionId: "sess_1",
    });
    expect(runs).toHaveLength(3);
  });
});
