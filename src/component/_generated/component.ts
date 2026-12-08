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
  };
