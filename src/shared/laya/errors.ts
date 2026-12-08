/**
 * Vendored Laya error classes adapted from laya/sdk/typescript
 * Upstream: https://github.com/NandhaKishorM/laya (Apache-2.0)
 * OpenAPI reference: https://laya.studio/v1/openapi (3.1.0)
 * Provenance pin: laya-sdk-ts@v1-openapi-3.1.0
 */

/** Base error class for all Laya client and validation errors. */
export class LayaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** Error raised when the Laya Studio API returns a non-2xx HTTP status. */
export class LayaAPIError extends LayaError {
  readonly status: number;
  readonly code: string;
  readonly retryAfterMs?: number;

  constructor(
    status: number,
    code: string,
    message: string,
    retryAfterMs?: number,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    if (retryAfterMs !== undefined) {
      this.retryAfterMs = retryAfterMs;
    }
  }
}

/** Error raised when a Laya Studio request exceeds its timeout budget. */
export class LayaTimeoutError extends LayaError {
  readonly timeoutMs: number;

  constructor(
    timeoutMs: number,
    message = `Laya request timed out after ${timeoutMs}ms`,
  ) {
    super(message);
    this.timeoutMs = timeoutMs;
  }
}

/** Error raised on low-level network, DNS, or redirect errors. */
export class LayaConnectionError extends LayaError {}

/** Error raised when local inputs or upstream payloads violate Laya contracts. */
export class LayaValidationError extends LayaError {}
