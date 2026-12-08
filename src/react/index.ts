import type {
  DefaultFunctionArgs,
  FunctionReference,
  FunctionReturnType,
} from "convex/server";
import {
  usePaginatedQuery,
  useQuery,
  type OptionalRestArgsOrSkip,
  type PaginatedQueryArgs,
  type PaginatedQueryItem,
  type PaginatedQueryReference,
  type UsePaginatedQueryResult,
} from "convex/react";
import type {
  DecisionError,
  DecisionResult,
  DecisionStatus,
  ReviewQueueEntry,
} from "../client/index.js";
import type {
  Answers,
  DecisionResponse,
  Prediction,
  Questions,
} from "../shared/laya/types.js";

export type {
  Answers,
  DecisionError,
  DecisionResponse,
  DecisionResult,
  DecisionStatus,
  Prediction,
  ReviewQueueEntry,
};

/** Version tag for the optional `convex-laya/react` hooks entry point. */
export const REACT_HOOKS_VERSION = "0.1.0-alpha.0";

/** Public Convex query returning a typed `DecisionResult`. */
export type DecisionQueryReference<Q extends Questions = Questions> =
  FunctionReference<"query", "public", DefaultFunctionArgs, DecisionResult<Q>>;

/** Normalized reactive state returned by {@link useDecision}. */
export interface UseDecisionState<Q extends Questions = Questions> {
  isLoading: boolean;
  data: DecisionResult<Q> | undefined;
  status: DecisionStatus | "loading";
  answers: Answers<Q> | undefined;
  needsReview: boolean;
  truncated: boolean;
  error: DecisionError | undefined;
}

/**
 * Subscribes to a host Convex query returning a `LayaIndex.get()` result and
 * exposes normalized status, typed `answers`, `needsReview`, and loading state.
 *
 * @example
 * ```tsx
 * const decision = useDecision(api.tickets.getDecision, { ticketId });
 * if (decision.isLoading) return <span>Classifying...</span>;
 * return <span>{decision.answers?.department.choice}</span>;
 * ```
 */
export function useDecision<Query extends DecisionQueryReference>(
  queryRef: Query,
  ...args: OptionalRestArgsOrSkip<Query>
): UseDecisionState<
  FunctionReturnType<Query> extends DecisionResult<infer Q> ? Q : Questions
> {
  type InferredQ =
    FunctionReturnType<Query> extends DecisionResult<infer Q> ? Q : Questions;
  const result = useQuery(queryRef, ...args) as
    DecisionResult<InferredQ> | undefined;
  if (result === undefined) {
    return {
      isLoading: true,
      data: undefined,
      status: "loading",
      answers: undefined,
      needsReview: false,
      truncated: false,
      error: undefined,
    };
  }
  return {
    isLoading: result.status === "pending" || result.status === "inflight",
    data: result,
    status: result.status,
    answers: result.answers,
    needsReview: result.needsReview,
    truncated: result.truncated,
    error: result.error,
  };
}

/**
 * Subscribes to a paginated review-queue Convex query backed by
 * `LayaIndex.needsReview()`.
 *
 * @example
 * ```tsx
 * const { results, status, loadMore } = useReviewQueue(
 *   api.tickets.listReviewQueue,
 *   { tenantId },
 *   { initialNumItems: 20 },
 * );
 * ```
 */
export function useReviewQueue<Query extends PaginatedQueryReference>(
  queryRef: Query,
  args: PaginatedQueryArgs<Query> | "skip",
  options: { initialNumItems: number },
): UsePaginatedQueryResult<PaginatedQueryItem<Query>> {
  return usePaginatedQuery(queryRef, args, options);
}
