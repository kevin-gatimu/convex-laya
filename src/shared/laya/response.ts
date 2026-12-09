/**
 * Vendored Laya response contract validators adapted from laya/sdk/typescript
 * Upstream: https://github.com/NandhaKishorM/laya (Apache-2.0)
 * OpenAPI reference: https://laya.studio/v1/openapi (3.1.0)
 * Provenance pin: laya-sdk-ts@v1-openapi-3.1.0
 */

import { LayaValidationError } from "./errors.js";
import type {
  AbstentionStatus,
  Answer,
  Answers,
  BatchErrorItem,
  BatchPredictionItem,
  BatchPredictionResponse,
  Question,
  Questions,
  Prediction,
  RoutingInfo,
  Usage,
} from "./types.js";
import { extractChoiceLabels } from "./validation.js";

/** Options controlling strict prediction contract validation. */
export interface ValidatePredictionOptions {
  /** When true, every answer must include a valid `abstention` field. */
  expectAbstention?: boolean;
}

const VALID_ABSTENTION = new Set<AbstentionStatus>([
  "passed",
  "abstained",
  "unevaluated",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertProbability(value: unknown, label: string): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 1
  ) {
    throw new LayaValidationError(
      `Invalid probability for "${label}": expected finite number in [0, 1]`,
    );
  }
  return value;
}

function validateAbstentionAndConfidence(
  rawAnswer: Record<string, unknown>,
  key: string,
  options?: ValidatePredictionOptions,
): { confidence: number; abstention?: AbstentionStatus } {
  const rawConfidence =
    rawAnswer.confidence !== undefined
      ? rawAnswer.confidence
      : rawAnswer.answer_confidence;
  if (
    typeof rawConfidence !== "number" ||
    !Number.isFinite(rawConfidence) ||
    rawConfidence < 0 ||
    rawConfidence > 1
  ) {
    throw new LayaValidationError(
      `Answer "${key}" is missing valid confidence / answer_confidence in [0, 1]`,
    );
  }

  let abstention: AbstentionStatus | undefined;
  if (rawAnswer.abstention !== undefined) {
    if (
      typeof rawAnswer.abstention !== "string" ||
      !VALID_ABSTENTION.has(rawAnswer.abstention as AbstentionStatus)
    ) {
      throw new LayaValidationError(
        `Answer "${key}" has invalid abstention status "${String(rawAnswer.abstention)}"`,
      );
    }
    abstention = rawAnswer.abstention as AbstentionStatus;
  } else if (options?.expectAbstention) {
    throw new LayaValidationError(
      `Answer "${key}" is missing required "abstention" field when gating is enabled`,
    );
  }

  return { confidence: rawConfidence, abstention };
}

function validateAnswer<Q extends Question>(
  key: string,
  question: Q,
  rawAnswer: unknown,
  options?: ValidatePredictionOptions,
): Answer<Q> {
  if (!isPlainObject(rawAnswer)) {
    throw new LayaValidationError(`Answer "${key}" must be an object`);
  }
  if (rawAnswer.type !== question.type) {
    throw new LayaValidationError(
      `Answer "${key}" type "${String(rawAnswer.type)}" does not match "${question.type}"`,
    );
  }

  const { confidence, abstention } = validateAbstentionAndConfidence(
    rawAnswer,
    key,
    options,
  );

  if (question.type === "choice") {
    const allowedLabels = extractChoiceLabels(question.criteria);
    if (
      typeof rawAnswer.choice !== "string" ||
      !allowedLabels.includes(rawAnswer.choice)
    ) {
      throw new LayaValidationError(
        `Answer "${key}" has invalid choice label "${String(rawAnswer.choice)}"`,
      );
    }
    if (!isPlainObject(rawAnswer.probabilities)) {
      throw new LayaValidationError(
        `Answer "${key}" is missing probabilities object`,
      );
    }
    const probs: Record<string, number> = {};
    for (const label of allowedLabels) {
      probs[label] = assertProbability(
        rawAnswer.probabilities[label],
        `${key}.${label}`,
      );
    }
    return {
      ...rawAnswer,
      type: "choice",
      choice: rawAnswer.choice,
      probabilities: probs,
      confidence,
      ...(abstention !== undefined ? { abstention } : {}),
    } as Answer<Q>;
  }

  if (question.type === "score") {
    const maxScore = question.criteria.length - 1;
    if (
      typeof rawAnswer.score !== "number" ||
      !Number.isFinite(rawAnswer.score) ||
      rawAnswer.score < 0 ||
      rawAnswer.score > maxScore
    ) {
      throw new LayaValidationError(
        `Answer "${key}" score must be finite in [0, ${maxScore}]`,
      );
    }
    if (!isPlainObject(rawAnswer.legend)) {
      throw new LayaValidationError(`Answer "${key}" is missing legend object`);
    }
    if (!isPlainObject(rawAnswer.probabilities)) {
      throw new LayaValidationError(
        `Answer "${key}" is missing probabilities object`,
      );
    }
    const probs: Record<string, number> = {};
    for (const probKey of Object.keys(rawAnswer.probabilities)) {
      probs[probKey] = assertProbability(
        rawAnswer.probabilities[probKey],
        `${key}.${probKey}`,
      );
    }
    if (Object.keys(probs).length === 0) {
      throw new LayaValidationError(
        `Answer "${key}" score probabilities must not be empty`,
      );
    }
    return {
      ...rawAnswer,
      type: "score",
      score: rawAnswer.score,
      probabilities: probs,
      confidence,
      ...(abstention !== undefined ? { abstention } : {}),
    } as Answer<Q>;
  }

  // noul
  assertProbability(rawAnswer.noul, `${key}.noul`);
  return {
    ...rawAnswer,
    type: "noul",
    noul: rawAnswer.noul as number,
    confidence,
    ...(abstention !== undefined ? { abstention } : {}),
  } as Answer<Q>;
}

function validateUsage(rawUsage: unknown): Usage {
  if (!isPlainObject(rawUsage)) {
    throw new LayaValidationError("Prediction is missing usage object");
  }
  if (
    typeof rawUsage.input_tokens !== "number" ||
    !Number.isFinite(rawUsage.input_tokens) ||
    rawUsage.input_tokens < 0
  ) {
    throw new LayaValidationError("Prediction usage.input_tokens must be >= 0");
  }
  const outputTokens =
    rawUsage.output_tokens === undefined ? 0 : rawUsage.output_tokens;
  if (
    typeof outputTokens !== "number" ||
    !Number.isFinite(outputTokens) ||
    outputTokens < 0
  ) {
    throw new LayaValidationError(
      "Prediction usage.output_tokens must be >= 0",
    );
  }
  return {
    ...rawUsage,
    input_tokens: rawUsage.input_tokens,
    output_tokens: outputTokens,
  } as Usage;
}

function validateRouting(rawRouting: unknown): RoutingInfo | undefined {
  if (rawRouting === undefined) return undefined;
  if (!isPlainObject(rawRouting) || typeof rawRouting.model !== "string") {
    throw new LayaValidationError("Prediction routing.model must be a string");
  }
  return rawRouting as unknown as RoutingInfo;
}

/**
 * Validates a single `POST /v1/systemone` response payload against the expected
 * question map and hosted Laya Studio wire invariants.
 */
export function validatePrediction<Q extends Questions>(
  raw: unknown,
  questions: Q,
  options?: ValidatePredictionOptions,
): Prediction<Q> {
  if (!isPlainObject(raw)) {
    throw new LayaValidationError("Prediction payload must be an object");
  }
  if (typeof raw.id !== "string" || raw.id.length === 0) {
    throw new LayaValidationError("Prediction is missing id");
  }
  if (typeof raw.model !== "string" || raw.model.length === 0) {
    throw new LayaValidationError("Prediction is missing model");
  }
  if (!isPlainObject(raw.answers)) {
    throw new LayaValidationError("Prediction is missing answers object");
  }

  const validatedAnswers: Record<string, Answer<Question>> = {};
  for (const key of Object.keys(questions)) {
    if (!(key in raw.answers)) {
      throw new LayaValidationError(
        `Prediction is missing answer for "${key}"`,
      );
    }
    validatedAnswers[key] = validateAnswer(
      key,
      questions[key],
      raw.answers[key],
      options,
    );
  }

  const usage = validateUsage(raw.usage);
  const routing = validateRouting(raw.routing);

  return {
    id: raw.id,
    model: raw.model,
    answers: validatedAnswers as Answers<Q>,
    usage,
    ...(routing !== undefined ? { routing } : {}),
  };
}

function isBatchErrorItem(raw: unknown): raw is BatchErrorItem {
  if (!isPlainObject(raw) || !isPlainObject(raw.error)) return false;
  return (
    typeof raw.error.code === "string" &&
    raw.error.code.length > 0 &&
    typeof raw.error.message === "string"
  );
}

/**
 * Validates a `POST /v1/systemone/batch` response (either an envelope with
 * `results` + `total_usage` or a bare ordered array) against `questionsList`.
 */
export function validateBatchPrediction<Q extends Questions>(
  raw: unknown,
  questionsList: readonly Q[],
  options?: ValidatePredictionOptions,
): BatchPredictionResponse<Q> {
  let rawResults: unknown;
  let rawTotalUsage: unknown;
  let batchId: string | undefined;

  if (Array.isArray(raw)) {
    rawResults = raw;
  } else if (isPlainObject(raw) && Array.isArray(raw.results)) {
    rawResults = raw.results;
    rawTotalUsage = raw.total_usage;
    if (typeof raw.id === "string" && raw.id.length > 0) {
      batchId = raw.id;
    }
  } else {
    throw new LayaValidationError(
      "Batch prediction payload must be an array or { results, total_usage }",
    );
  }

  const items = rawResults as unknown[];
  if (items.length !== questionsList.length) {
    throw new LayaValidationError(
      `Batch response length ${items.length} does not match request count ${questionsList.length}`,
    );
  }

  const results: BatchPredictionItem<Q>[] = [];
  let computedInputTokens = 0;
  let computedOutputTokens = 0;

  for (let i = 0; i < items.length; i++) {
    const entry = items[i];
    if (isBatchErrorItem(entry)) {
      results.push(entry);
    } else {
      const normalizedEntry =
        isPlainObject(entry) && entry.id === undefined && batchId !== undefined
          ? { ...entry, id: `${batchId}:${i}` }
          : entry;
      const prediction = validatePrediction(
        normalizedEntry,
        questionsList[i],
        options,
      );
      results.push(prediction);
      computedInputTokens += prediction.usage.input_tokens;
      computedOutputTokens += prediction.usage.output_tokens;
    }
  }

  const totalUsage =
    rawTotalUsage !== undefined
      ? validateUsage(rawTotalUsage)
      : {
          input_tokens: computedInputTokens,
          output_tokens: computedOutputTokens,
        };

  return {
    ...(batchId !== undefined ? { id: batchId } : {}),
    results,
    total_usage: {
      input_tokens: totalUsage.input_tokens,
      output_tokens: totalUsage.output_tokens,
    },
  };
}
