import { describe, expect, it } from "vitest";
import {
  LayaValidationError,
  MAX_OPTIONS_PER_QUESTION,
  MAX_QUESTIONS,
  resolveMinConfidence,
  validateBatchPrediction,
  validateJson,
  validatePrediction,
  validateQuestions,
  type Questions,
} from "../../src/shared/laya/index.js";
import singleSuccess from "../../fixtures/single-success.json" with { type: "json" };
import batchSuccess from "../../fixtures/batch-success.json" with { type: "json" };
import gatedAbstention from "../../fixtures/gated-abstention.json" with { type: "json" };
import truncatedFixture from "../../fixtures/truncated.json" with { type: "json" };
import invalidMissingConfidence from "../../fixtures/invalid-missing-confidence.json" with { type: "json" };
import invalidMissingAbstention from "../../fixtures/invalid-missing-abstention.json" with { type: "json" };

const ticketQuestions = {
  department: {
    type: "choice",
    instructions: "Which team should handle this ticket?",
    criteria: {
      billing: "Invoices, charges, refunds",
      tech: "Bugs, outages, login problems",
      sales: "Pricing, upgrades, new purchases",
    },
  },
  urgency: {
    type: "score",
    instructions: "How urgent is this ticket?",
    criteria: ["low", "medium", "high", "critical"],
  },
  refund: {
    type: "noul",
    instructions: "Is the customer explicitly asking for a refund?",
  },
} as const satisfies Questions;

const deptOnlyQuestions = {
  department: ticketQuestions.department,
} as const satisfies Questions;

describe("Laya Studio fixture validation", () => {
  it("accepts single-success fixture with rounded probabilities not summing to 1.0", () => {
    const parsed = validatePrediction(singleSuccess, ticketQuestions);
    expect(parsed.id).toBe("dec_01j9example0001");
    expect(parsed.answers.department.choice).toBe("billing");
    expect(parsed.answers.urgency.score).toBe(2.15);
    expect(parsed.answers.refund.noul).toBe(0.91);
  });

  it("accepts batch-success fixture and bare ordered arrays with per-item errors", () => {
    const parsed = validateBatchPrediction(batchSuccess, [
      deptOnlyQuestions,
      deptOnlyQuestions,
      deptOnlyQuestions,
    ]);
    expect(parsed.results).toHaveLength(3);
    expect(parsed.total_usage.input_tokens).toBe(252);

    const bareWithError = validateBatchPrediction(
      [
        batchSuccess.results[0],
        { error: { code: "unprocessable_entity", message: "bad row" } },
      ],
      [deptOnlyQuestions, deptOnlyQuestions],
    );
    expect(bareWithError.results).toHaveLength(2);
    expect("error" in bareWithError.results[1]).toBe(true);
    expect(bareWithError.total_usage.input_tokens).toBe(84);
  });

  it("derives item ids from top-level batch id when hosted batch items omit id", () => {
    const liveEnvelope = {
      id: "dec_live_batch_001",
      results: [
        {
          model: "laya-rl-agent",
          answers: batchSuccess.results[0].answers,
          usage: { input_tokens: 22, output_tokens: 0 },
          routing: { model: "english", reason: "English Latin text" },
        },
      ],
    };
    const parsed = validateBatchPrediction(liveEnvelope, [deptOnlyQuestions]);
    expect(parsed.id).toBe("dec_live_batch_001");
    expect("answers" in parsed.results[0] && parsed.results[0].id).toBe(
      "dec_live_batch_001:0",
    );
    expect(parsed.total_usage.input_tokens).toBe(22);

    expect(() =>
      validateBatchPrediction({ results: [liveEnvelope.results[0]] }, [
        deptOnlyQuestions,
      ]),
    ).toThrow(LayaValidationError);
  });

  it("accepts gated-abstention fixture when expectAbstention is enabled", () => {
    const parsed = validatePrediction(gatedAbstention, ticketQuestions, {
      expectAbstention: true,
    });
    expect(parsed.answers.department.abstention).toBe("passed");
    expect(parsed.answers.urgency.abstention).toBe("abstained");
    expect(parsed.answers.refund.abstention).toBe("unevaluated");
  });

  it("accepts truncated fixture and preserves truncation metadata", () => {
    const parsed = validatePrediction(truncatedFixture, deptOnlyQuestions, {
      expectAbstention: true,
    });
    expect(parsed.usage.truncated).toBe(true);
    expect(parsed.usage.truncated_questions).toEqual(["department"]);
  });

  it("rejects missing confidence and missing abstention when gated", () => {
    expect(() =>
      validatePrediction(invalidMissingConfidence, deptOnlyQuestions),
    ).toThrow(LayaValidationError);

    expect(() =>
      validatePrediction(invalidMissingAbstention, deptOnlyQuestions, {
        expectAbstention: true,
      }),
    ).toThrow(LayaValidationError);
  });

  it("rejects invalid choice labels, non-finite probabilities, and mismatched batch counts", () => {
    const badLabel = structuredClone(singleSuccess);
    badLabel.answers.department.choice = "unknown_team";
    expect(() => validatePrediction(badLabel, ticketQuestions)).toThrow(
      LayaValidationError,
    );

    const badProb = structuredClone(singleSuccess);
    badProb.answers.department.probabilities.billing = 1.2;
    expect(() => validatePrediction(badProb, ticketQuestions)).toThrow(
      LayaValidationError,
    );

    expect(() =>
      validateBatchPrediction(batchSuccess, [deptOnlyQuestions]),
    ).toThrow(LayaValidationError);
  });
});

describe("Question, JSON, and bucket validators", () => {
  it("validates question and option limits strictly", () => {
    expect(() => validateQuestions(ticketQuestions)).not.toThrow();

    const tooManyQuestions: Questions = {};
    for (let i = 0; i <= MAX_QUESTIONS; i++) {
      tooManyQuestions[`q${i}`] = {
        type: "noul",
        instructions: `Check ${i}`,
      };
    }
    expect(() => validateQuestions(tooManyQuestions)).toThrow(
      LayaValidationError,
    );

    const tooManyOptions = Array.from(
      { length: MAX_OPTIONS_PER_QUESTION + 1 },
      (_, i) => `opt_${i}`,
    );
    expect(() =>
      validateQuestions({
        big: {
          type: "choice",
          instructions: "Pick one",
          criteria: tooManyOptions,
        },
      }),
    ).toThrow(LayaValidationError);

    expect(() =>
      validateQuestions({
        tiny: {
          type: "choice",
          instructions: "Pick one",
          criteria: ["only_one"],
        },
      }),
    ).toThrow(LayaValidationError);
  });

  it("rejects non-JSON values and circular references", () => {
    expect(() => validateJson({ ok: [1, "two", null, true] })).not.toThrow();
    expect(() => validateJson({ bad: Number.NaN })).toThrow(
      LayaValidationError,
    );
    expect(() => validateJson({ bad: undefined })).toThrow(LayaValidationError);

    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => validateJson(circular)).toThrow(LayaValidationError);
  });

  it("resolves scalar and bucketed minConfidence thresholds", () => {
    expect(resolveMinConfidence(0.7, ticketQuestions.department)).toBe(0.7);
    expect(
      resolveMinConfidence(
        { "choice:3-5": 0.85, "score:2-5": 0.75, noul: 0.8, default: 0.6 },
        ticketQuestions.department,
      ),
    ).toBe(0.85);
    expect(
      resolveMinConfidence(
        { "choice:3-5": 0.85, default: 0.6 },
        ticketQuestions.urgency,
      ),
    ).toBe(0.6);
  });
});
