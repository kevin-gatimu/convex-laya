import { describe, expect, it } from "vitest";
import {
  computeConfigHash,
  computeInputHash,
  LayaValidationError,
  MAX_BODY_BYTES,
  MAX_OPTIONS_PER_QUESTION,
  MAX_QUESTIONS,
  MAX_STATE_CHARS,
  MAX_TOTAL_OPTIONS,
  measureUtf8Bytes,
  serializeState,
  validateLang,
  validateQuestionSet,
  validateRequestBodySize,
  validateStateSize,
  type Questions,
} from "../../src/client/index.js";

describe("Hosted Laya Studio pre-flight limits", () => {
  it("enforces max 32 questions, max 64 options/question, and max 512 total options", () => {
    const tooManyQs: Questions = {};
    for (let i = 0; i <= MAX_QUESTIONS; i++) {
      tooManyQs[`q${i}`] = { type: "noul", instructions: `Question ${i}` };
    }
    expect(() => validateQuestionSet(tooManyQs)).toThrow(LayaValidationError);

    const tooManyOpts = Array.from(
      { length: MAX_OPTIONS_PER_QUESTION + 1 },
      (_, i) => `o${i}`,
    );
    expect(() =>
      validateQuestionSet({
        big: { type: "choice", instructions: "Pick", criteria: tooManyOpts },
      }),
    ).toThrow(LayaValidationError);

    const fiftyOptions = Array.from({ length: 50 }, (_, i) => `o${i}`);
    const exceedsTotal: Questions = {};
    for (let i = 0; i < 11; i++) {
      exceedsTotal[`q${i}`] = {
        type: "choice",
        instructions: `Pick ${i}`,
        criteria: fiftyOptions,
      };
    }
    expect(11 * 50).toBeGreaterThan(MAX_TOTAL_OPTIONS);
    expect(() => validateQuestionSet(exceedsTotal)).toThrow(
      LayaValidationError,
    );
  });

  it("enforces state char limit, lang length, and 512 KB UTF-8 body limit", () => {
    expect(() => validateStateSize("a".repeat(MAX_STATE_CHARS))).not.toThrow();
    expect(() => validateStateSize("a".repeat(MAX_STATE_CHARS + 1))).toThrow(
      LayaValidationError,
    );

    expect(() => validateLang("de-CH")).not.toThrow();
    expect(() => validateLang("")).toThrow(LayaValidationError);
    expect(() => validateLang("a".repeat(17))).toThrow(LayaValidationError);

    const multiByte = "ü".repeat(256 * 1024);
    expect(measureUtf8Bytes(multiByte)).toBe(MAX_BODY_BYTES);
    expect(() => validateRequestBodySize(multiByte)).not.toThrow();
    expect(() => validateRequestBodySize(`${multiByte}x`)).toThrow(
      LayaValidationError,
    );
  });
});

describe("Deterministic hashing and exact state serialization", () => {
  it("preserves JSON key order in serializeState and computeInputHash", async () => {
    const first = { subject: "Refund", body: "Duplicate charge" };
    const second = { body: "Duplicate charge", subject: "Refund" };

    const s1 = serializeState(first);
    const s2 = serializeState(second);
    expect(s1).toBe('{"subject":"Refund","body":"Duplicate charge"}');
    expect(s2).toBe('{"body":"Duplicate charge","subject":"Refund"}');
    expect(s1).not.toBe(s2);

    const cfgHash = await computeConfigHash(
      { intent: { type: "noul", instructions: "Refund?" } },
      { model: "english" },
      "v1",
    );
    const h1 = await computeInputHash(cfgHash, s1);
    const h2 = await computeInputHash(cfgHash, s2);
    expect(h1).toHaveLength(64);
    expect(h1).not.toBe(h2);
  });

  it("changes configHash on backendRevision or option changes and stays stable across option key order", async () => {
    const q: Questions = {
      intent: {
        type: "choice",
        instructions: "Classify",
        criteria: { billing: "Billing", tech: "Tech" },
      },
    };
    const a = await computeConfigHash(
      q,
      { model: "english", minConfidence: 0.7 },
      "v1",
    );
    const b = await computeConfigHash(
      q,
      { minConfidence: 0.7, model: "english" },
      "v1",
    );
    const c = await computeConfigHash(
      q,
      { model: "english", minConfidence: 0.7 },
      "v2",
    );
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});
