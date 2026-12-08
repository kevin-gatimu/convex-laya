import { getOptionCount } from "./laya/buckets.js";
import { LayaValidationError } from "./laya/errors.js";
import type { Questions, State } from "./laya/types.js";
import {
  MAX_OPTIONS_PER_QUESTION,
  MAX_QUESTIONS,
  validateJson,
  validateQuestions,
} from "./laya/validation.js";

/** Fixed hosted Laya Studio API origin (HTTPS only). */
export const LAYA_STUDIO_BASE_URL = "https://api.laya.studio";

/** Maximum JSON body bytes allowed per hosted Laya Studio request (512 KB). */
export const MAX_BODY_BYTES = 512 * 1024;

/** Maximum total options/levels across all questions in a single request. */
export const MAX_TOTAL_OPTIONS = 512;

/** Maximum serialized state character length for component inputs. */
export const MAX_STATE_CHARS = 50_000;

/** Maximum requests allowed in a single `/v1/systemone/batch` call. */
export const MAX_BATCH_REQUESTS = 64;

/** Maximum `lang` tag length accepted by Laya Studio. */
export const MAX_LANG_LENGTH = 16;

export { MAX_OPTIONS_PER_QUESTION, MAX_QUESTIONS };

/**
 * Validates a question map against hosted Laya Studio limits: `1..32` questions,
 * `<= 64` options/levels per question, and `<= 512` total options across all
 * questions.
 */
export function validateQuestionSet(questions: Questions): void {
  validateQuestions(questions);
  let totalOptions = 0;
  for (const key of Object.keys(questions)) {
    totalOptions += getOptionCount(questions[key]);
  }
  if (totalOptions > MAX_TOTAL_OPTIONS) {
    throw new LayaValidationError(
      `Total options across all questions exceed ${MAX_TOTAL_OPTIONS} (got ${totalOptions})`,
    );
  }
}

/**
 * Validates `lang` when provided (`1..16` characters).
 */
export function validateLang(lang: string | undefined): void {
  if (lang === undefined) return;
  if (
    typeof lang !== "string" ||
    lang.length === 0 ||
    lang.length > MAX_LANG_LENGTH
  ) {
    throw new LayaValidationError(
      `Invalid lang "${String(lang)}": expected 1..${MAX_LANG_LENGTH} characters`,
    );
  }
}

/**
 * Serializes a state value to the exact wire string without sorting JSON
 * object keys, preserving wire key order for encoder consistency.
 */
export function serializeState(state: State): string {
  validateJson(state);
  if (typeof state === "string") {
    return state;
  }
  return JSON.stringify(state);
}

/**
 * Validates that a serialized state string fits within `MAX_STATE_CHARS`.
 */
export function validateStateSize(serializedState: string): void {
  if (serializedState.length > MAX_STATE_CHARS) {
    throw new LayaValidationError(
      `Serialized state exceeds ${MAX_STATE_CHARS} characters (got ${serializedState.length})`,
    );
  }
}

/**
 * Measures UTF-8 byte length using V8's `TextEncoder` (no Node `Buffer`).
 */
export function measureUtf8Bytes(input: string): number {
  return new TextEncoder().encode(input).byteLength;
}

/**
 * Validates that a serialized JSON request body fits within `MAX_BODY_BYTES`.
 */
export function validateRequestBodySize(body: string): void {
  const bytes = measureUtf8Bytes(body);
  if (bytes > MAX_BODY_BYTES) {
    throw new LayaValidationError(
      `Request body exceeds ${MAX_BODY_BYTES} bytes (got ${bytes})`,
    );
  }
}

function canonicalizeConfigValue(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeConfigValue(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  const entries = keys.map(
    (key) => `${JSON.stringify(key)}:${canonicalizeConfigValue(record[key])}`,
  );
  return `{${entries.join(",")}}`;
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/**
 * Computes a deterministic SHA-256 configuration hash over questions, index
 * options, and `backendRevision` for revision isolation.
 */
export async function computeConfigHash(
  questions: Questions,
  options: Record<string, unknown>,
  backendRevision: string,
): Promise<string> {
  const { onDecidedHandle: _ignoredHandle, ...hashableOptions } = options;
  void _ignoredHandle;
  const canonical = canonicalizeConfigValue({
    backendRevision,
    questions,
    options: hashableOptions,
  });
  return sha256Hex(canonical);
}

/**
 * Computes `sha256(configHash + "\0" + serializedState)` without sorting state
 * keys so deduplication matches the exact serialized wire payload.
 */
export async function computeInputHash(
  configHash: string,
  serializedState: string,
): Promise<string> {
  return sha256Hex(`${configHash}\0${serializedState}`);
}
