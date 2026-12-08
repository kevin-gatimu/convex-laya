/**
 * Vendored Laya request/JSON validators adapted from laya/sdk/typescript
 * Upstream: https://github.com/NandhaKishorM/laya (Apache-2.0)
 * OpenAPI reference: https://laya.studio/v1/openapi (3.1.0)
 * Provenance pin: laya-sdk-ts@v1-openapi-3.1.0
 */

import { LayaValidationError } from "./errors.js";
import type { Question, Questions } from "./types.js";

/** Maximum questions permitted per request by hosted Laya Studio. */
export const MAX_QUESTIONS = 32;

/** Maximum options/levels permitted per question by hosted Laya Studio. */
export const MAX_OPTIONS_PER_QUESTION = 64;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Extracts ordered label strings from a `choice` question's criteria. */
export function extractChoiceLabels(criteria: unknown): string[] {
  if (Array.isArray(criteria)) {
    return criteria.map((item, idx) => {
      if (typeof item !== "string" || item.length === 0) {
        throw new LayaValidationError(
          `Choice criteria[${idx}] must be a non-empty string`,
        );
      }
      return item;
    });
  }
  if (isPlainObject(criteria)) {
    return Object.keys(criteria).map((key) => {
      if (key.length === 0) {
        throw new LayaValidationError("Choice label keys must be non-empty");
      }
      const desc = criteria[key];
      if (desc !== null && desc !== undefined && typeof desc !== "string") {
        throw new LayaValidationError(
          `Choice criteria["${key}"] description must be string or null`,
        );
      }
      return key;
    });
  }
  throw new LayaValidationError(
    "Choice question criteria must be a string[] or Record<string, string | null>",
  );
}

function validateSingleQuestion(key: string, question: Question): void {
  if (!isPlainObject(question)) {
    throw new LayaValidationError(`Question "${key}" must be an object`);
  }
  if (
    typeof question.instructions !== "string" ||
    question.instructions.trim().length === 0
  ) {
    throw new LayaValidationError(
      `Question "${key}" must have non-empty instructions`,
    );
  }
  if (question.type === "choice") {
    const labels = extractChoiceLabels(question.criteria);
    if (labels.length < 2) {
      throw new LayaValidationError(
        `Choice question "${key}" must define at least 2 options`,
      );
    }
    if (labels.length > MAX_OPTIONS_PER_QUESTION) {
      throw new LayaValidationError(
        `Choice question "${key}" exceeds ${MAX_OPTIONS_PER_QUESTION} options (got ${labels.length})`,
      );
    }
    if (new Set(labels).size !== labels.length) {
      throw new LayaValidationError(
        `Choice question "${key}" contains duplicate labels`,
      );
    }
    return;
  }
  if (question.type === "score") {
    if (!Array.isArray(question.criteria)) {
      throw new LayaValidationError(
        `Score question "${key}" criteria must be a string[]`,
      );
    }
    const levels = question.criteria;
    if (levels.length < 2) {
      throw new LayaValidationError(
        `Score question "${key}" must define at least 2 levels`,
      );
    }
    if (levels.length > MAX_OPTIONS_PER_QUESTION) {
      throw new LayaValidationError(
        `Score question "${key}" exceeds ${MAX_OPTIONS_PER_QUESTION} levels (got ${levels.length})`,
      );
    }
    for (let i = 0; i < levels.length; i++) {
      if (typeof levels[i] !== "string" || levels[i].length === 0) {
        throw new LayaValidationError(
          `Score question "${key}" criteria[${i}] must be a non-empty string`,
        );
      }
    }
    if (new Set(levels).size !== levels.length) {
      throw new LayaValidationError(
        `Score question "${key}" contains duplicate levels`,
      );
    }
    return;
  }
  if (question.type === "noul") {
    if (question.criteria !== undefined && !isPlainObject(question.criteria)) {
      throw new LayaValidationError(
        `Noul question "${key}" criteria must be an object when provided`,
      );
    }
    return;
  }
  throw new LayaValidationError(`Question "${key}" has unknown type`);
}

/**
 * Validates a question map against hosted Laya Studio constraints (1..32
 * questions, <=64 options/levels per question, valid types and labels).
 */
export function validateQuestions(questions: Questions): void {
  if (!isPlainObject(questions)) {
    throw new LayaValidationError("Questions must be a plain object");
  }
  const keys = Object.keys(questions);
  if (keys.length === 0) {
    throw new LayaValidationError(
      "Questions must define at least one question",
    );
  }
  if (keys.length > MAX_QUESTIONS) {
    throw new LayaValidationError(
      `Questions exceed maximum of ${MAX_QUESTIONS} (got ${keys.length})`,
    );
  }
  for (const key of keys) {
    if (key.length === 0) {
      throw new LayaValidationError("Question keys must be non-empty");
    }
    validateSingleQuestion(key, questions[key]);
  }
}

/**
 * Verifies that a value is strictly JSON-serializable (rejecting `undefined`,
 * `NaN`, `Infinity`, functions, symbols, bigints, and circular references).
 */
export function validateJson(
  value: unknown,
  path: string = "$",
  seen: Set<object> = new Set(),
): void {
  if (value === null) return;
  const kind = typeof value;
  if (kind === "string" || kind === "boolean") return;
  if (kind === "number") {
    if (!Number.isFinite(value)) {
      throw new LayaValidationError(`Non-finite number at ${path}`);
    }
    return;
  }
  if (kind !== "object") {
    throw new LayaValidationError(`Unsupported JSON type "${kind}" at ${path}`);
  }
  const obj = value as object;
  if (seen.has(obj)) {
    throw new LayaValidationError(`Circular reference detected at ${path}`);
  }
  seen.add(obj);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      validateJson(value[i], `${path}[${i}]`, seen);
    }
  } else {
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      validateJson(record[key], `${path}.${key}`, seen);
    }
  }
  seen.delete(obj);
}
