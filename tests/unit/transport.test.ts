import { describe, expect, it, vi } from "vitest";
import {
  classifyError,
  FakeLayaTransport,
  HttpLayaTransport,
  LAYA_STUDIO_BASE_URL,
  LayaAPIError,
  LayaConnectionError,
  LayaTimeoutError,
  LayaValidationError,
  parseRetryAfterMs,
  type Questions,
} from "../../src/client/index.js";
import singleSuccess from "../../fixtures/single-success.json" with { type: "json" };
import batchSuccess from "../../fixtures/batch-success.json" with { type: "json" };
import modelsFixture from "../../fixtures/models.json" with { type: "json" };
import usageFixture from "../../fixtures/usage.json" with { type: "json" };
import invalidMissingConfidence from "../../fixtures/invalid-missing-confidence.json" with { type: "json" };

const ticketQuestions = {
  department: {
    type: "choice",
    instructions: "Which team?",
    criteria: {
      billing: "Invoices, refunds",
      tech: "Bugs, outages",
      sales: "Pricing, upgrades",
    },
  },
  urgency: {
    type: "score",
    instructions: "Urgency?",
    criteria: ["low", "medium", "high", "critical"],
  },
  refund: {
    type: "noul",
    instructions: "Asking for refund?",
  },
} as const satisfies Questions;

const deptQuestions = {
  department: ticketQuestions.department,
} as const satisfies Questions;

describe("HttpLayaTransport security & wire contract", () => {
  it("pins fixed https://api.laya.studio origin, sets redirect:error, residency header, and extracts metering headers", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchMock: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response(JSON.stringify(singleSuccess), {
        status: 200,
        headers: {
          "content-type": "application/json",
          "x-laya-region": "ch",
          "x-credits-charged": "118",
          "x-free-runs-remaining": "42",
        },
      });
    };

    const transport = new HttpLayaTransport({
      apiKey: "lsk_test_fake_key",
      residency: "ch",
      fetchFn: fetchMock,
    });
    const res = await transport.predict({
      state: { subject: "Double charge" },
      questions: ticketQuestions,
      model: "english",
      lang: "en",
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${LAYA_STUDIO_BASE_URL}/v1/systemone`);
    expect(calls[0].init?.redirect).toBe("error");
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer lsk_test_fake_key");
    expect(headers["x-laya-residency"]).toBe("ch");
    expect(res.region).toBe("ch");
    expect(res.creditsCharged).toBe(118);
    expect(res.freeRunsRemaining).toBe(42);
    expect(res.data.id).toBe("dec_01j9example0001");
  });

  it("omits Authorization header on public GET /v1/models and sends it on GET /v1/usage", async () => {
    const seenHeaders: Array<{ url: string; auth: string | undefined }> = [];
    const fetchMock: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = init?.headers as Record<string, string>;
      seenHeaders.push({ url, auth: headers?.Authorization });
      const payload = url.endsWith("/models") ? modelsFixture : usageFixture;
      return new Response(JSON.stringify(payload), { status: 200 });
    };

    const transport = new HttpLayaTransport({
      apiKey: "lsk_test_fake_key",
      fetchFn: fetchMock,
    });
    const models = await transport.models();
    const usage = await transport.usage();

    expect(models.models).toHaveLength(3);
    expect(usage.credits_remaining).toBe(48250);
    expect(seenHeaders[0]).toEqual({
      url: `${LAYA_STUDIO_BASE_URL}/v1/models`,
      auth: undefined,
    });
    expect(seenHeaders[1]).toEqual({
      url: `${LAYA_STUDIO_BASE_URL}/v1/usage`,
      auth: "Bearer lsk_test_fake_key",
    });
  });

  it("rejects redirects/network errors without leaking API key or state", async () => {
    const secretState = "PRIVATE_USER_PII_TOKEN_XYZ";
    const apiKey = "lsk_test_super_secret";
    const fetchMock: typeof fetch = async () => {
      throw new TypeError("redirect mode is set to error");
    };

    const transport = new HttpLayaTransport({ apiKey, fetchFn: fetchMock });
    let caught: unknown;
    try {
      await transport.predict({ state: secretState, questions: deptQuestions });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(LayaConnectionError);
    const classified = classifyError(caught);
    expect(classified.category).toBe("timeout");
    expect(classified.retryable).toBe(true);
    expect(classified.message).not.toContain(apiKey);
    expect(classified.message).not.toContain(secretState);
  });

  it("classifies 400/401/402/413/422/429/503, timeouts, and contract violations", async () => {
    const cases: Array<{
      status: number;
      code: string;
      retryAfter?: string;
      expectedCategory: string;
      expectedRetryable: boolean;
    }> = [
      {
        status: 400,
        code: "invalid_request",
        expectedCategory: "validation",
        expectedRetryable: false,
      },
      {
        status: 401,
        code: "unauthorized",
        expectedCategory: "config",
        expectedRetryable: false,
      },
      {
        status: 402,
        code: "insufficient_credits",
        expectedCategory: "quota",
        expectedRetryable: false,
      },
      {
        status: 413,
        code: "payload_too_large",
        expectedCategory: "validation",
        expectedRetryable: false,
      },
      {
        status: 422,
        code: "unprocessable_entity",
        expectedCategory: "validation",
        expectedRetryable: false,
      },
      {
        status: 429,
        code: "rate_limit_exceeded",
        retryAfter: "2",
        expectedCategory: "rate_limited",
        expectedRetryable: true,
      },
      {
        status: 503,
        code: "service_unavailable",
        retryAfter: "5",
        expectedCategory: "upstream",
        expectedRetryable: true,
      },
    ];

    for (const c of cases) {
      const transport = new HttpLayaTransport({
        apiKey: "lsk_test_fake",
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              error: { code: c.code, message: "secret upstream details" },
            }),
            {
              status: c.status,
              headers: c.retryAfter ? { "retry-after": c.retryAfter } : {},
            },
          ),
      });
      await expect(
        transport.predict({ state: "hi", questions: deptQuestions }),
      ).rejects.toBeInstanceOf(LayaAPIError);

      try {
        await transport.predict({ state: "hi", questions: deptQuestions });
      } catch (err) {
        const classified = classifyError(err);
        expect(classified.category).toBe(c.expectedCategory);
        expect(classified.retryable).toBe(c.expectedRetryable);
        expect(classified.message).not.toContain("secret upstream details");
        if (c.retryAfter) {
          expect(classified.retryAfterMs).toBe(Number(c.retryAfter) * 1000);
        }
      }
    }

    const contractTransport = new HttpLayaTransport({
      apiKey: "lsk_test_fake",
      fetchFn: async () =>
        new Response(JSON.stringify(invalidMissingConfidence), { status: 200 }),
    });
    await expect(
      contractTransport.predict({ state: "hi", questions: deptQuestions }),
    ).rejects.toBeInstanceOf(LayaValidationError);

    expect(classifyError(new LayaTimeoutError(30_000))).toMatchObject({
      category: "timeout",
      retryable: true,
    });
    expect(parseRetryAfterMs("3")).toBe(3000);
    expect(parseRetryAfterMs("invalid")).toBeUndefined();
  });

  it("handles predictBatch and abort timeouts", async () => {
    const batchTransport = new HttpLayaTransport({
      apiKey: "lsk_test_fake",
      fetchFn: async () =>
        new Response(JSON.stringify(batchSuccess), {
          status: 200,
          headers: { "x-laya-region": "ch" },
        }),
    });
    const batch = await batchTransport.predictBatch([
      { state: "one", questions: deptQuestions },
      { state: "two", questions: deptQuestions },
      { state: "three", questions: deptQuestions },
    ]);
    expect(batch.region).toBe("ch");
    expect(batch.data).toHaveLength(3);
    expect(batch.data.every((item) => item.ok)).toBe(true);

    vi.useFakeTimers();
    try {
      const slowTransport = new HttpLayaTransport({
        apiKey: "lsk_test_fake",
        timeoutMs: 25,
        fetchFn: (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              const abortErr = new Error("Aborted");
              abortErr.name = "AbortError";
              reject(abortErr);
            });
          }),
      });
      const pending = slowTransport.predict({
        state: "slow",
        questions: deptQuestions,
      });
      const assertion =
        expect(pending).rejects.toBeInstanceOf(LayaTimeoutError);
      await vi.advanceTimersByTimeAsync(30);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("FakeLayaTransport", () => {
  it("records calls and validates predict responses", async () => {
    const fake = new FakeLayaTransport({
      predict: async () => ({
        data: singleSuccess as never,
        region: "ch",
      }),
    });
    const res = await fake.predict({
      state: "refund please",
      questions: ticketQuestions,
    });
    expect(res.region).toBe("ch");
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0].method).toBe("predict");
  });
});
