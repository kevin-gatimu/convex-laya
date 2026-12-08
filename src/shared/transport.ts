import {
  LayaAPIError,
  LayaConnectionError,
  LayaTimeoutError,
  LayaValidationError,
} from "./laya/errors.js";
import {
  validateBatchPrediction,
  validatePrediction,
} from "./laya/response.js";
import type {
  BatchErrorItem,
  ModelsResponse,
  Prediction,
  Questions,
  State,
  UsageResponse,
} from "./laya/types.js";
import {
  LAYA_STUDIO_BASE_URL,
  MAX_BATCH_REQUESTS,
  serializeState,
  validateLang,
  validateQuestionSet,
  validateRequestBodySize,
  validateStateSize,
} from "./limits.js";

/** Supported hosted Laya Studio model families. */
export type LayaModel = "english" | "multilingual" | "typed-decisions";

/** Supported data residency pin values. */
export type LayaResidency = "ch";

/** Request payload for `POST /v1/systemone` and batch items. */
export interface DecisionRequest<Q extends Questions = Questions> {
  state: State;
  questions: Q;
  model?: LayaModel;
  lang?: string;
}

/** Normalized per-item result from `POST /v1/systemone/batch`. */
export type BatchItemOutcome<Q extends Questions = Questions> =
  | { ok: true; data: Prediction<Q> }
  | { ok: false; error: { code: string; message: string } };

/** Response wrapper carrying validated data plus Laya Studio metering headers. */
export interface TransportResult<T> {
  data: T;
  region?: string;
  creditsCharged?: number;
  freeRunsRemaining?: number;
}

/** Sanitized error categories stored on `decisions.error` and returned to callers. */
export type LayaErrorCategory =
  | "validation"
  | "config"
  | "quota"
  | "rate_limited"
  | "timeout"
  | "upstream"
  | "contract";

/** Normalized error classification used for retry decisions and status reporting. */
export interface ClassifiedLayaError {
  category: LayaErrorCategory;
  status?: number;
  retryable: boolean;
  retryAfterMs?: number;
  message: string;
}

/** Abstraction over hosted Laya Studio HTTP calls for deterministic testing. */
export interface LayaTransport {
  predict<Q extends Questions>(
    req: DecisionRequest<Q>,
  ): Promise<TransportResult<Prediction<Q>>>;
  predictBatch<Q extends Questions>(
    requests: DecisionRequest<Q>[],
  ): Promise<TransportResult<BatchItemOutcome<Q>[]>>;
  models(): Promise<ModelsResponse>;
  usage(): Promise<UsageResponse>;
}

/** Options configuring `HttpLayaTransport`. */
export interface HttpLayaTransportOptions {
  apiKey?: string;
  residency?: LayaResidency;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

const DEFAULT_TIMEOUT_MS = 30_000;

/** Parses an HTTP `Retry-After` header (delta seconds or HTTP date) into ms. */
export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  nowMs: number = Date.now(),
): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (trimmed.length === 0) return undefined;
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const timestamp = Date.parse(trimmed);
  if (Number.isFinite(timestamp)) {
    return Math.max(0, timestamp - nowMs);
  }
  return undefined;
}

/**
 * Classifies an error thrown during Laya Studio transport into a sanitized,
 * non-secret category and retryability verdict.
 */
export function classifyError(err: unknown): ClassifiedLayaError {
  if (err instanceof LayaAPIError) {
    const { status, code, retryAfterMs } = err;
    if (status === 400 || status === 413 || status === 422) {
      return {
        category: "validation",
        status,
        retryable: false,
        message: `Laya Studio rejected request (${status}: ${code})`,
      };
    }
    if (status === 401 || status === 403) {
      return {
        category: "config",
        status,
        retryable: false,
        message: `Laya Studio authentication failed (${status}: ${code})`,
      };
    }
    if (status === 402) {
      return {
        category: "quota",
        status,
        retryable: false,
        message: `Laya Studio workspace has insufficient credits (${status}: ${code})`,
      };
    }
    if (status === 429) {
      return {
        category: "rate_limited",
        status,
        retryable: true,
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
        message: `Laya Studio rate limit exceeded (${status}: ${code})`,
      };
    }
    if (status >= 500) {
      return {
        category: "upstream",
        status,
        retryable: true,
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
        message: `Laya Studio upstream error (${status}: ${code})`,
      };
    }
    return {
      category: "validation",
      status,
      retryable: false,
      message: `Laya Studio request failed (${status}: ${code})`,
    };
  }
  if (err instanceof LayaValidationError) {
    return {
      category: "contract",
      retryable: false,
      message: err.message,
    };
  }
  if (
    err instanceof LayaTimeoutError ||
    err instanceof LayaConnectionError ||
    (err instanceof Error && err.name === "AbortError")
  ) {
    return {
      category: "timeout",
      retryable: true,
      message: err instanceof Error ? err.message : "Laya request timed out",
    };
  }
  return {
    category: "upstream",
    retryable: true,
    message: "Unexpected Laya transport failure",
  };
}

function parseOptionalIntHeader(value: string | null): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function extractHeadersMetadata(
  headers: Headers,
): Omit<TransportResult<never>, "data"> {
  const region = headers.get("x-laya-region") ?? undefined;
  const creditsCharged = parseOptionalIntHeader(
    headers.get("x-credits-charged"),
  );
  const freeRunsRemaining = parseOptionalIntHeader(
    headers.get("x-free-runs-remaining"),
  );
  return {
    ...(region !== undefined ? { region } : {}),
    ...(creditsCharged !== undefined ? { creditsCharged } : {}),
    ...(freeRunsRemaining !== undefined ? { freeRunsRemaining } : {}),
  };
}

async function readSafeErrorCode(response: Response): Promise<string> {
  try {
    const parsed = (await response.json()) as {
      error?: { code?: unknown };
    };
    const code = parsed?.error?.code;
    if (typeof code === "string" && /^[a-z0-9_.-]{1,64}$/i.test(code)) {
      return code;
    }
  } catch {
    // Non-JSON upstream error body; fall back to HTTP status label below.
  }
  return `http_${response.status}`;
}

function prepareDecisionPayload<Q extends Questions>(
  req: DecisionRequest<Q>,
): Record<string, unknown> {
  validateQuestionSet(req.questions);
  validateLang(req.lang);
  const serialized = serializeState(req.state);
  validateStateSize(serialized);
  const wireState = typeof req.state === "string" ? serialized : req.state;
  return {
    state: wireState,
    questions: req.questions,
    ...(req.model !== undefined ? { model: req.model } : {}),
    ...(req.lang !== undefined ? { lang: req.lang } : {}),
  };
}

/**
 * Hardened V8 `fetch()` transport locked to `https://api.laya.studio` with
 * `redirect: "error"` on every request and strict contract validation.
 */
export class HttpLayaTransport implements LayaTransport {
  readonly #apiKey: string | undefined;
  readonly #residency: LayaResidency | undefined;
  readonly #timeoutMs: number;
  readonly #fetchFn: typeof fetch;

  constructor(options: HttpLayaTransportOptions = {}) {
    this.#apiKey = options.apiKey;
    this.#residency = options.residency;
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.#fetchFn = options.fetchFn ?? globalThis.fetch;
  }

  async predict<Q extends Questions>(
    req: DecisionRequest<Q>,
  ): Promise<TransportResult<Prediction<Q>>> {
    const payload = prepareDecisionPayload(req);
    const body = JSON.stringify(payload);
    validateRequestBodySize(body);

    const { json, headers } = await this.#request("/v1/systemone", {
      method: "POST",
      body,
      requireAuth: true,
    });
    const data = validatePrediction(json, req.questions);
    return { data, ...extractHeadersMetadata(headers) };
  }

  async predictBatch<Q extends Questions>(
    requests: DecisionRequest<Q>[],
  ): Promise<TransportResult<BatchItemOutcome<Q>[]>> {
    if (!Array.isArray(requests) || requests.length === 0) {
      throw new LayaValidationError("Batch requests must be a non-empty array");
    }
    if (requests.length > MAX_BATCH_REQUESTS) {
      throw new LayaValidationError(
        `Batch exceeds maximum of ${MAX_BATCH_REQUESTS} requests (got ${requests.length})`,
      );
    }
    const prepared = requests.map((req) => prepareDecisionPayload(req));
    const body = JSON.stringify({ requests: prepared });
    validateRequestBodySize(body);

    const { json, headers } = await this.#request("/v1/systemone/batch", {
      method: "POST",
      body,
      requireAuth: true,
    });
    const parsed = validateBatchPrediction(
      json,
      requests.map((req) => req.questions),
    );
    const outcomes: BatchItemOutcome<Q>[] = parsed.results.map((entry) => {
      if ("error" in entry) {
        const errItem = entry as BatchErrorItem;
        return {
          ok: false,
          error: {
            code: errItem.error.code,
            message: errItem.error.message,
          },
        };
      }
      return { ok: true, data: entry };
    });
    return { data: outcomes, ...extractHeadersMetadata(headers) };
  }

  async models(): Promise<ModelsResponse> {
    const { json } = await this.#request("/v1/models", {
      method: "GET",
      requireAuth: false,
    });
    if (
      typeof json !== "object" ||
      json === null ||
      !Array.isArray((json as ModelsResponse).data)
    ) {
      throw new LayaValidationError("Invalid /v1/models response payload");
    }
    return json as ModelsResponse;
  }

  async usage(): Promise<UsageResponse> {
    const { json } = await this.#request("/v1/usage", {
      method: "GET",
      requireAuth: true,
    });
    if (
      typeof json !== "object" ||
      json === null ||
      typeof (json as UsageResponse).credit_balance !== "number" ||
      !Array.isArray((json as UsageResponse).days)
    ) {
      throw new LayaValidationError("Invalid /v1/usage response payload");
    }
    return json as UsageResponse;
  }

  async #request(
    path: `/${string}`,
    opts: { method: "GET" | "POST"; body?: string; requireAuth: boolean },
  ): Promise<{ json: unknown; headers: Headers }> {
    const headers: Record<string, string> = {};
    if (opts.requireAuth) {
      if (!this.#apiKey || this.#apiKey.trim().length === 0) {
        throw new LayaAPIError(
          401,
          "missing_api_key",
          "LAYA_API_KEY is not configured",
        );
      }
      headers.Authorization = `Bearer ${this.#apiKey}`;
    }
    if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (this.#residency === "ch") {
      headers["x-laya-residency"] = "ch";
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.#timeoutMs);
    let response: Response;
    try {
      response = await this.#fetchFn(`${LAYA_STUDIO_BASE_URL}${path}`, {
        method: opts.method,
        headers,
        ...(opts.body !== undefined ? { body: opts.body } : {}),
        redirect: "error",
        signal: controller.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        throw new LayaTimeoutError(this.#timeoutMs);
      }
      throw new LayaConnectionError(
        "Failed to reach Laya Studio API (network or redirect error)",
      );
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      const code = await readSafeErrorCode(response);
      const retryAfterMs = parseRetryAfterMs(
        response.headers.get("retry-after"),
      );
      throw new LayaAPIError(
        response.status,
        code,
        `Laya Studio HTTP ${response.status} (${code})`,
        retryAfterMs,
      );
    }

    try {
      const json: unknown = await response.json();
      return { json, headers: response.headers };
    } catch {
      throw new LayaValidationError(
        "Laya Studio returned malformed JSON response",
      );
    }
  }
}

/** Handler configuration for `FakeLayaTransport`. */
export interface FakeLayaTransportHandlers {
  predict?: <Q extends Questions>(
    req: DecisionRequest<Q>,
  ) =>
    | Promise<TransportResult<Prediction<any>>>
    | TransportResult<Prediction<any>>;
  predictBatch?: <Q extends Questions>(
    requests: DecisionRequest<Q>[],
  ) =>
    | Promise<TransportResult<BatchItemOutcome<any>[]>>
    | TransportResult<BatchItemOutcome<any>[]>;
  models?: () => Promise<ModelsResponse> | ModelsResponse;
  usage?: () => Promise<UsageResponse> | UsageResponse;
}

/** Deterministic in-memory `LayaTransport` for unit and `convex-test` suites. */
export class FakeLayaTransport implements LayaTransport {
  readonly calls: Array<{
    method: "predict" | "predictBatch" | "models" | "usage";
    payload?: unknown;
  }> = [];

  readonly #handlers: FakeLayaTransportHandlers;

  constructor(handlers: FakeLayaTransportHandlers = {}) {
    this.#handlers = handlers;
  }

  async predict<Q extends Questions>(
    req: DecisionRequest<Q>,
  ): Promise<TransportResult<Prediction<Q>>> {
    validateQuestionSet(req.questions);
    validateLang(req.lang);
    validateStateSize(serializeState(req.state));
    this.calls.push({ method: "predict", payload: req });
    if (this.#handlers.predict) {
      const result = await this.#handlers.predict(req);
      return {
        ...result,
        data: validatePrediction(result.data, req.questions),
      };
    }
    throw new LayaValidationError("FakeLayaTransport predict handler not set");
  }

  async predictBatch<Q extends Questions>(
    requests: DecisionRequest<Q>[],
  ): Promise<TransportResult<BatchItemOutcome<Q>[]>> {
    if (requests.length > MAX_BATCH_REQUESTS) {
      throw new LayaValidationError(
        `Batch exceeds maximum of ${MAX_BATCH_REQUESTS} requests`,
      );
    }
    for (const req of requests) {
      validateQuestionSet(req.questions);
      validateLang(req.lang);
      validateStateSize(serializeState(req.state));
    }
    this.calls.push({ method: "predictBatch", payload: requests });
    if (this.#handlers.predictBatch) {
      return (await this.#handlers.predictBatch(requests)) as TransportResult<
        BatchItemOutcome<Q>[]
      >;
    }
    throw new LayaValidationError(
      "FakeLayaTransport predictBatch handler not set",
    );
  }

  async models(): Promise<ModelsResponse> {
    this.calls.push({ method: "models" });
    if (this.#handlers.models) {
      return await this.#handlers.models();
    }
    return {
      object: "list",
      routing: 'auto (script + language detection) unless "model" is set',
      data: [
        { id: "english", context_tokens: 512, default: true },
        { id: "multilingual", context_tokens: 1024, default: false },
        { id: "typed-decisions", context_tokens: 1024, default: false },
      ],
    };
  }

  async usage(): Promise<UsageResponse> {
    this.calls.push({ method: "usage" });
    if (this.#handlers.usage) {
      return await this.#handlers.usage();
    }
    return {
      credit_balance: 10_000,
      free_runs_remaining: 0,
      unit: "input_token",
      plan: "free",
      days: [],
    };
  }
}

const TRANSPORT_OVERRIDE_KEY = Symbol.for("convex-laya.transportOverride");

/** Sets a process-local `LayaTransport` override for `convex-test` runs. */
export function setLayaTransportOverride(
  transport: LayaTransport | null,
): void {
  (globalThis as Record<symbol, LayaTransport | null | undefined>)[
    TRANSPORT_OVERRIDE_KEY
  ] = transport;
}

/** Returns the active test transport override if installed. */
export function getLayaTransportOverride(): LayaTransport | null {
  return (
    (globalThis as Record<symbol, LayaTransport | null | undefined>)[
      TRANSPORT_OVERRIDE_KEY
    ] ?? null
  );
}
