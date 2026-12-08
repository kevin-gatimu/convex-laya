/**
 * Vendored Laya bucket resolution helpers adapted from laya/sdk/typescript
 * Upstream: https://github.com/NandhaKishorM/laya (Apache-2.0)
 * OpenAPI reference: https://laya.studio/v1/openapi (3.1.0)
 * Provenance pin: laya-sdk-ts@v1-openapi-3.1.0
 */

import type {
  MinConfidence,
  MinConfidenceBucketKey,
  Question,
} from "./types.js";

/** Returns the bucket key for a `choice` question based on its option count. */
export function choiceBucketKey(optionCount: number): MinConfidenceBucketKey {
  if (optionCount <= 2) return "choice:2";
  if (optionCount <= 5) return "choice:3-5";
  if (optionCount <= 10) return "choice:6-10";
  if (optionCount <= 20) return "choice:11-20";
  return "choice:21+";
}

/** Returns the bucket key for a `score` question based on its level count. */
export function scoreBucketKey(levelCount: number): MinConfidenceBucketKey {
  if (levelCount <= 5) return "score:2-5";
  if (levelCount <= 10) return "score:6-10";
  return "score:11+";
}

/** Returns the option/level count for a `choice` or `score` question. */
export function getOptionCount(question: Question): number {
  if (question.type === "noul") return 2;
  if (Array.isArray(question.criteria)) {
    return question.criteria.length;
  }
  return Object.keys(question.criteria).length;
}

/**
 * Resolves the applicable `minConfidence` threshold for a single question from
 * either a scalar threshold or a bucketed `MinConfidenceMap`.
 */
export function resolveMinConfidence(
  minConfidence: MinConfidence | undefined,
  question: Question,
): number | undefined {
  if (minConfidence === undefined) {
    return undefined;
  }
  if (typeof minConfidence === "number") {
    return minConfidence;
  }
  if (question.type === "noul") {
    return minConfidence.noul ?? minConfidence.default;
  }
  const count = getOptionCount(question);
  const bucketKey =
    question.type === "choice" ? choiceBucketKey(count) : scoreBucketKey(count);
  return minConfidence[bucketKey] ?? minConfidence.default;
}
