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
        { models: Array<any> },
        Name
      >;
      usage: FunctionReference<
        "action",
        "internal",
        {},
        {
          credits_remaining: number;
          usage_30d?: { input_tokens: number; requests: number };
        },
        Name
      >;
    };
  };
