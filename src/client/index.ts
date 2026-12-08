import type { GenericActionCtx, GenericDataModel } from "convex/server";
import type { ComponentApi } from "../component/_generated/component.js";
import type {
  DecisionResponse,
  ModelsResponse,
  Questions,
  State,
  UsageResponse,
} from "../shared/laya/types.js";
import {
  serializeState,
  validateLang,
  validateQuestionSet,
  validateStateSize,
} from "../shared/limits.js";
import type {
  LayaModel,
  LayaResidency,
  TransportResult,
} from "../shared/transport.js";
import { augmentScoreLevels } from "./questions.js";

export * from "../shared/laya/index.js";
export * from "../shared/limits.js";
export * from "../shared/transport.js";
export * from "./questions.js";
export type { ComponentApi };

/** Minimal Convex context required to run `laya.decide()`, `models()`, and `usage()`. */
export type RunActionCtx = Pick<
  GenericActionCtx<GenericDataModel>,
  "runAction"
>;

/** Options configuring a `Laya` client instance. */
export interface LayaOptions {
  /** Maximum concurrent Workpool inference batches (used by batch dispatcher). */
  maxParallelism?: number;
  /** Maximum retry attempts for transient upstream errors. */
  maxAttempts?: number;
  /** Optional daily input-token spend circuit breaker across batches. */
  maxDailyInputTokens?: number;
}

/** Arguments passed to `laya.decide()`. */
export interface DecideArgs<Q extends Questions = Questions> {
  state: State;
  questions: Q;
  model?: LayaModel;
  lang?: string;
  residency?: LayaResidency;
}

/**
 * Typed client wrapper for the `convex-laya` Convex component.
 *
 * @example
 * ```ts
 * export const laya = new Laya<DataModel>(components.laya, {
 *   maxParallelism: 2,
 *   maxDailyInputTokens: 500_000,
 * });
 * ```
 */
export class Laya<DataModel extends GenericDataModel = GenericDataModel> {
  readonly component: ComponentApi;
  readonly options: LayaOptions;
  /** Phantom field anchoring the host `DataModel` type parameter. */
  declare readonly _dataModel?: DataModel;

  constructor(component: ComponentApi, options: LayaOptions = {}) {
    this.component = component;
    this.options = options;
  }

  /**
   * Runs a stateless one-off System 1 decision inside a Convex action.
   */
  async decide<const Q extends Questions>(
    ctx: RunActionCtx,
    args: DecideArgs<Q>,
  ): Promise<TransportResult<DecisionResponse<Q>>> {
    validateQuestionSet(args.questions);
    validateLang(args.lang);
    validateStateSize(serializeState(args.state));

    const result = await ctx.runAction(this.component.decide.decide, {
      state: args.state,
      questions: args.questions,
      ...(args.model !== undefined ? { model: args.model } : {}),
      ...(args.lang !== undefined ? { lang: args.lang } : {}),
      ...(args.residency !== undefined ? { residency: args.residency } : {}),
    });

    const prediction = result.data as DecisionResponse<Q>;
    return {
      ...result,
      data: {
        ...prediction,
        answers: augmentScoreLevels(prediction.answers, args.questions),
      },
    };
  }

  /**
   * Lists live Laya Studio checkpoints (`GET /v1/models`).
   */
  async models(ctx: RunActionCtx): Promise<ModelsResponse> {
    return (await ctx.runAction(
      this.component.decide.models,
      {},
    )) as ModelsResponse;
  }

  /**
   * Fetches workspace credit balance and 30-day usage (`GET /v1/usage`).
   */
  async usage(ctx: RunActionCtx): Promise<UsageResponse> {
    return await ctx.runAction(this.component.decide.usage, {});
  }
}
