/* eslint-disable */
/**
 * Generated `ComponentApi` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type { FunctionReference } from "convex/server";

/**
 * A utility for referencing a Convex component's exposed API.
 *
 * Useful when expecting a parameter like `components.myComponent`.
 * Usage:
 * ```ts
 * async function myFunction(ctx: QueryCtx, component: ComponentApi) {
 *   return ctx.runQuery(component.someFile.someQuery, { ...args });
 * }
 * ```
 */
export type ComponentApi<Name extends string | undefined = string | undefined> =
  {
    decide: {
      decide: FunctionReference<
        "action",
        "internal",
        {
          lang?: string;
          model?: "english" | "multilingual" | "typed-decisions";
          questions: Record<string, any>;
          residency?: "ch";
          state: any;
        },
        {
          creditsCharged?: number;
          data: any;
          freeRunsRemaining?: number;
          region?: string;
        },
        Name
      >;
      models: FunctionReference<
        "action",
        "internal",
        {},
        { data: Array<any>; object: string; routing?: string },
        Name
      >;
      usage: FunctionReference<
        "action",
        "internal",
        {},
        {
          credit_balance: number;
          days: Array<{
            day: string;
            errors: number;
            input_tokens: number;
            questions: number;
            requests: number;
          }>;
          free_runs_remaining: number;
          plan: string;
          unit: string;
        },
        Name
      >;
    };
    enqueue: {
      enqueue: FunctionReference<
        "mutation",
        "internal",
        {
          configHash?: string;
          docId: string;
          forceRetry?: boolean;
          index: string;
          options: {
            batchSize?: number;
            confidenceMetric?: "confidence" | "maxProbability";
            headMaxLen?: number;
            lang?: string;
            maxLen?: number;
            minConfidence?: number | Record<string, number>;
            model?: string;
            onDecidedHandle?: string;
            reviewOnTruncated: boolean;
            reviewOnUnevaluated: boolean;
            task?: string;
          };
          oversizedState?: "fail" | "truncate";
          questions: Record<string, any>;
          runtimeOptions?: {
            maxAttempts?: number;
            maxDailyInputTokens?: number;
            maxParallelism?: number;
          };
          scope: string;
          serializedState: string;
        },
        {
          configHash: string;
          generation: string;
          status: "enqueued" | "deduped" | "failed";
        },
        Name
      >;
      remove: FunctionReference<
        "mutation",
        "internal",
        { docId: string; index: string; scope: string },
        { removed: boolean },
        Name
      >;
      retry: FunctionReference<
        "mutation",
        "internal",
        {
          configHash?: string;
          docId: string;
          forceRetry?: boolean;
          index: string;
          options: {
            batchSize?: number;
            confidenceMetric?: "confidence" | "maxProbability";
            headMaxLen?: number;
            lang?: string;
            maxLen?: number;
            minConfidence?: number | Record<string, number>;
            model?: string;
            onDecidedHandle?: string;
            reviewOnTruncated: boolean;
            reviewOnUnevaluated: boolean;
            task?: string;
          };
          oversizedState?: "fail" | "truncate";
          questions: Record<string, any>;
          runtimeOptions?: {
            maxAttempts?: number;
            maxDailyInputTokens?: number;
            maxParallelism?: number;
          };
          scope: string;
          serializedState: string;
        },
        {
          configHash: string;
          generation: string;
          status: "enqueued" | "deduped" | "failed";
        },
        Name
      >;
    };
    read: {
      get: FunctionReference<
        "query",
        "internal",
        {
          configHash?: string;
          docId: string;
          index: string;
          options?: {
            batchSize?: number;
            confidenceMetric?: "confidence" | "maxProbability";
            headMaxLen?: number;
            lang?: string;
            maxLen?: number;
            minConfidence?: number | Record<string, number>;
            model?: string;
            onDecidedHandle?: string;
            reviewOnTruncated: boolean;
            reviewOnUnevaluated: boolean;
            task?: string;
          };
          questions?: Record<string, any>;
          scope: string;
        },
        {
          answers?: any;
          checkpoint?: string;
          decidedAt?: number;
          error?: {
            category:
              | "validation"
              | "config"
              | "quota"
              | "rate_limited"
              | "timeout"
              | "upstream"
              | "contract";
            message: string;
            status?: number;
          };
          needsReview: boolean;
          region?: string;
          status:
            "missing" | "stale" | "pending" | "inflight" | "decided" | "failed";
          truncated: boolean;
        },
        Name
      >;
      getMany: FunctionReference<
        "query",
        "internal",
        {
          configHash?: string;
          docIds: Array<string>;
          index: string;
          options?: {
            batchSize?: number;
            confidenceMetric?: "confidence" | "maxProbability";
            headMaxLen?: number;
            lang?: string;
            maxLen?: number;
            minConfidence?: number | Record<string, number>;
            model?: string;
            onDecidedHandle?: string;
            reviewOnTruncated: boolean;
            reviewOnUnevaluated: boolean;
            task?: string;
          };
          questions?: Record<string, any>;
          scope: string;
        },
        Array<{
          answers?: any;
          checkpoint?: string;
          decidedAt?: number;
          error?: {
            category:
              | "validation"
              | "config"
              | "quota"
              | "rate_limited"
              | "timeout"
              | "upstream"
              | "contract";
            message: string;
            status?: number;
          };
          needsReview: boolean;
          region?: string;
          status:
            "missing" | "stale" | "pending" | "inflight" | "decided" | "failed";
          truncated: boolean;
        }>,
        Name
      >;
      list: FunctionReference<
        "query",
        "internal",
        {
          configHash?: string;
          filter: { label?: string; max?: number; min?: number };
          index: string;
          options?: {
            batchSize?: number;
            confidenceMetric?: "confidence" | "maxProbability";
            headMaxLen?: number;
            lang?: string;
            maxLen?: number;
            minConfidence?: number | Record<string, number>;
            model?: string;
            onDecidedHandle?: string;
            reviewOnTruncated: boolean;
            reviewOnUnevaluated: boolean;
            task?: string;
          };
          order?: "asc" | "desc";
          paginationOpts: {
            cursor: string | null;
            endCursor?: string | null;
            id?: number;
            maximumBytesRead?: number;
            maximumRowsRead?: number;
            numItems: number;
          };
          question: string;
          questionType: "choice" | "score" | "noul";
          questions?: Record<string, any>;
          scope: string;
        },
        {
          continueCursor: string;
          isDone: boolean;
          page: Array<{
            answerConfidence: number;
            docId: string;
            label: string;
            value: number;
          }>;
        },
        Name
      >;
      needsReview: FunctionReference<
        "query",
        "internal",
        {
          configHash?: string;
          index: string;
          options?: {
            batchSize?: number;
            confidenceMetric?: "confidence" | "maxProbability";
            headMaxLen?: number;
            lang?: string;
            maxLen?: number;
            minConfidence?: number | Record<string, number>;
            model?: string;
            onDecidedHandle?: string;
            reviewOnTruncated: boolean;
            reviewOnUnevaluated: boolean;
            task?: string;
          };
          paginationOpts: {
            cursor: string | null;
            endCursor?: string | null;
            id?: number;
            maximumBytesRead?: number;
            maximumRowsRead?: number;
            numItems: number;
          };
          questions?: Record<string, any>;
          scope: string;
        },
        {
          continueCursor: string;
          isDone: boolean;
          page: Array<{
            answers?: any;
            checkpoint?: string;
            decidedAt?: number;
            docId: string;
            status: "pending" | "inflight" | "decided" | "failed";
            truncated: boolean;
          }>;
        },
        Name
      >;
      pruneStaleRevisions: FunctionReference<
        "mutation",
        "internal",
        {
          activeConfigHash?: string;
          index: string;
          limit?: number;
          options?: {
            batchSize?: number;
            confidenceMetric?: "confidence" | "maxProbability";
            headMaxLen?: number;
            lang?: string;
            maxLen?: number;
            minConfidence?: number | Record<string, number>;
            model?: string;
            onDecidedHandle?: string;
            reviewOnTruncated: boolean;
            reviewOnUnevaluated: boolean;
            task?: string;
          };
          questions?: Record<string, any>;
          scope: string;
        },
        { deleted: number; hasMore: boolean },
        Name
      >;
      top: FunctionReference<
        "query",
        "internal",
        {
          configHash?: string;
          filter: { label?: string; max?: number; min?: number };
          index: string;
          limit?: number;
          options?: {
            batchSize?: number;
            confidenceMetric?: "confidence" | "maxProbability";
            headMaxLen?: number;
            lang?: string;
            maxLen?: number;
            minConfidence?: number | Record<string, number>;
            model?: string;
            onDecidedHandle?: string;
            reviewOnTruncated: boolean;
            reviewOnUnevaluated: boolean;
            task?: string;
          };
          order?: "asc" | "desc";
          question: string;
          questionType: "choice" | "score" | "noul";
          questions?: Record<string, any>;
          scope: string;
        },
        Array<{
          answerConfidence: number;
          docId: string;
          label: string;
          value: number;
        }>,
        Name
      >;
    };
  };
