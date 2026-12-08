/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as decisions from "../decisions.js";
import type * as samples_agentRouter from "../samples/agentRouter.js";
import type * as samples_clinicTriage from "../samples/clinicTriage.js";
import type * as samples_contentModeration from "../samples/contentModeration.js";
import type * as samples_leadScoring from "../samples/leadScoring.js";
import type * as samples_supportTickets from "../samples/supportTickets.js";
import type * as tickets from "../tickets.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  decisions: typeof decisions;
  "samples/agentRouter": typeof samples_agentRouter;
  "samples/clinicTriage": typeof samples_clinicTriage;
  "samples/contentModeration": typeof samples_contentModeration;
  "samples/leadScoring": typeof samples_leadScoring;
  "samples/supportTickets": typeof samples_supportTickets;
  tickets: typeof tickets;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  laya: import("convex-laya/_generated/component.js").ComponentApi<"laya">;
};
