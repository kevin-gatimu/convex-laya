import type {
  Answers,
  NoulQuestion,
  Questions,
  ScoreAnswer,
} from "../shared/laya/types.js";
import { validateQuestionSet } from "../shared/limits.js";

/** Typed `choice` question specification preserving literal criteria keys. */
export type ChoiceQuestionSpec<
  C extends readonly string[] | Record<string, string | null> =
    readonly string[] | Record<string, string | null>,
> = {
  readonly type: "choice";
  readonly instructions: string;
  readonly criteria: C;
};

/** Typed `score` question specification preserving literal level tuple. */
export type ScoreQuestionSpec<S extends readonly string[] = readonly string[]> =
  {
    readonly type: "score";
    readonly instructions: string;
    readonly criteria: S;
  };

/** Typed `noul` question specification. */
export type NoulQuestionSpec = NoulQuestion;

/**
 * Declares a categorical `choice` question with literal union type inference.
 *
 * @example
 * ```ts
 * const dept = choice("Which team?", {
 *   billing: "Invoices and refunds",
 *   tech: "Bugs and outages",
 * });
 * ```
 */
export function choice<
  const C extends readonly string[] | Record<string, string | null>,
>(instructions: string, criteria: C): ChoiceQuestionSpec<C> {
  return {
    type: "choice",
    instructions,
    criteria,
  };
}

/**
 * Declares an ordered ordinal `score` question with typed `.level` inference.
 *
 * @example
 * ```ts
 * const urgency = score("How urgent?", ["low", "medium", "high", "critical"]);
 * ```
 */
export function score<const S extends readonly string[]>(
  instructions: string,
  levels: S,
): ScoreQuestionSpec<S> {
  return {
    type: "score",
    instructions,
    criteria: levels,
  };
}

/**
 * Declares a binary `noul` probability question (`P(yes)` in `[0, 1]`).
 *
 * @example
 * ```ts
 * const refund = noul("Is the customer asking for a refund?");
 * ```
 */
export function noul(
  instructions: string,
  criteria?: { readonly true?: string; readonly false?: string },
): NoulQuestionSpec {
  return {
    type: "noul",
    instructions,
    ...(criteria !== undefined ? { criteria } : {}),
  };
}

/**
 * Validates and preserves exact literal types for a reusable question map.
 */
export function defineQuestions<const Q extends Questions>(questions: Q): Q {
  validateQuestionSet(questions);
  return questions;
}

/**
 * Populates `.level` deterministically on every `score` answer from
 * `legend[String(Math.round(score))]` or the question's ordered `criteria`.
 */
export function augmentScoreLevels<Q extends Questions>(
  answers: Answers<Q>,
  questions: Q,
): Answers<Q> {
  const result: Record<string, unknown> = { ...answers };
  for (const key of Object.keys(questions)) {
    const question = questions[key];
    const rawAnswer = result[key];
    if (
      question.type === "score" &&
      rawAnswer !== null &&
      typeof rawAnswer === "object"
    ) {
      const scoreAnswer = rawAnswer as ScoreAnswer<string>;
      if (scoreAnswer.level === undefined) {
        const roundedIndex = Math.round(scoreAnswer.score);
        const fromLegend = scoreAnswer.legend?.[String(roundedIndex)];
        const fromCriteria = question.criteria[roundedIndex];
        const level = fromLegend ?? fromCriteria;
        if (level !== undefined) {
          result[key] = { ...scoreAnswer, level };
        }
      }
    }
  }
  return result as Answers<Q>;
}
