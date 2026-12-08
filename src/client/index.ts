import {
  createFunctionHandle,
  type DocumentByName,
  type FunctionReference,
  type GenericActionCtx,
  type GenericDataModel,
  type GenericMutationCtx,
  type TableNamesInDataModel,
} from "convex/server";
import type { GenericId } from "convex/values";
import type { ComponentApi } from "../component/_generated/component.js";
import type {
  DecisionResponse,
  MinConfidence,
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

/** Minimal Convex context required to run `LayaIndex` write operations. */
export type RunMutationCtx = Pick<
  GenericMutationCtx<GenericDataModel>,
  "runMutation"
>;

/** Options configuring a `Laya` client instance. */
export interface LayaOptions {
  /** Maximum concurrent Workpool inference batches (default: `2`). */
  maxParallelism?: number;
  /** Maximum retry attempts for transient upstream errors (default: `5`). */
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

/** Configuration for a reactive decision index bound to a Convex table. */
export interface LayaIndexConfig<
  DataModel extends GenericDataModel,
  TableName extends TableNamesInDataModel<DataModel>,
  Q extends Questions,
> {
  /** Projects the host document into the exact state sent to Laya Studio. */
  state: (doc: DocumentByName<DataModel, TableName>) => State;
  /** Optional tenant partition extractor (defaults to `"default"`). */
  scope?: (doc: DocumentByName<DataModel, TableName>) => string;
  /** Typed `choice`, `score`, and `noul` questions evaluated for each record. */
  questions: Q;
  /** Optional model family (`"english" | "multilingual" | "typed-decisions"`). */
  model?: LayaModel;
  /** Optional BCP-47 language tag (max 16 chars). */
  lang?: string;
  /** Scalar or per-bucket confidence threshold for abstention gating. */
  minConfidence?: MinConfidence;
  /** Metric compared against `minConfidence` (default: `"confidence"`). */
  confidenceMetric?: "confidence" | "maxProbability";
  /** Route truncated predictions to `needsReview()` instead of `answerIndex` (default: `true`). */
  reviewOnTruncated?: boolean;
  /** Route unevaluated answers to `needsReview()` instead of `answerIndex` (default: `true`). */
  reviewOnUnevaluated?: boolean;
  /** Policy when serialized state exceeds 50,000 characters (default: `"fail"`). */
  oversizedState?: "fail" | "truncate";
  /** Maximum records per batch (capped at 64). */
  batchSize?: number;
  /** Optional host internal mutation scheduled when a decision completes. */
  onDecided?: FunctionReference<"mutation", "internal", any, any>;
}

/** Structural `convex-helpers` `Triggers` change event shape. */
export type LayaTriggerChange<
  DataModel extends GenericDataModel,
  TableName extends TableNamesInDataModel<DataModel>,
> = {
  id: GenericId<TableName>;
} & (
  | {
      operation: "insert";
      oldDoc: null;
      newDoc: DocumentByName<DataModel, TableName>;
    }
  | {
      operation: "update";
      oldDoc: DocumentByName<DataModel, TableName>;
      newDoc: DocumentByName<DataModel, TableName>;
    }
  | {
      operation: "delete";
      oldDoc: DocumentByName<DataModel, TableName>;
      newDoc: null;
    }
);

/** Return value of `LayaIndex.enqueue()` and `LayaIndex.retry()`. */
export interface EnqueueResult {
  status: "enqueued" | "deduped" | "failed";
  generation: string;
  configHash: string;
}

/**
 * Typed reactive decision index bound to a single Convex table.
 */
export class LayaIndex<
  DataModel extends GenericDataModel,
  TableName extends TableNamesInDataModel<DataModel>,
  Q extends Questions,
> {
  readonly component: ComponentApi;
  readonly tableName: TableName;
  readonly config: LayaIndexConfig<DataModel, TableName, Q>;
  readonly #runtimeOptions: {
    maxParallelism?: number;
    maxAttempts?: number;
    maxDailyInputTokens?: number;
  };
  readonly #baseOptionsPayload: {
    model?: string;
    lang?: string;
    minConfidence?: number | Record<string, number>;
    confidenceMetric?: "confidence" | "maxProbability";
    batchSize?: number;
    reviewOnTruncated: boolean;
    reviewOnUnevaluated: boolean;
  };

  constructor(
    component: ComponentApi,
    tableName: TableName,
    config: LayaIndexConfig<DataModel, TableName, Q>,
    runtimeOptions: LayaOptions = {},
  ) {
    validateQuestionSet(config.questions);
    validateLang(config.lang);
    this.component = component;
    this.tableName = tableName;
    this.config = config;
    this.#runtimeOptions = {
      ...(runtimeOptions.maxParallelism !== undefined
        ? { maxParallelism: runtimeOptions.maxParallelism }
        : {}),
      ...(runtimeOptions.maxAttempts !== undefined
        ? { maxAttempts: runtimeOptions.maxAttempts }
        : {}),
      ...(runtimeOptions.maxDailyInputTokens !== undefined
        ? { maxDailyInputTokens: runtimeOptions.maxDailyInputTokens }
        : {}),
    };
    this.#baseOptionsPayload = {
      ...(config.model !== undefined ? { model: config.model } : {}),
      ...(config.lang !== undefined ? { lang: config.lang } : {}),
      ...(config.minConfidence !== undefined
        ? {
            minConfidence: config.minConfidence as
              number | Record<string, number>,
          }
        : {}),
      ...(config.confidenceMetric !== undefined
        ? { confidenceMetric: config.confidenceMetric }
        : {}),
      ...(config.batchSize !== undefined
        ? { batchSize: config.batchSize }
        : {}),
      reviewOnTruncated: config.reviewOnTruncated ?? true,
      reviewOnUnevaluated: config.reviewOnUnevaluated ?? true,
    };
  }

  async #resolveOptionsPayload() {
    if (!this.config.onDecided) {
      return this.#baseOptionsPayload;
    }
    const onDecidedHandle = await createFunctionHandle(this.config.onDecided);
    return {
      ...this.#baseOptionsPayload,
      onDecidedHandle: String(onDecidedHandle),
    };
  }

  /**
   * Projects `args.doc` and atomically enqueues or deduplicates inference in
   * the current mutation transaction.
   */
  async enqueue(
    ctx: RunMutationCtx,
    args: {
      docId: GenericId<TableName>;
      doc: DocumentByName<DataModel, TableName>;
      scope?: string;
    },
  ): Promise<EnqueueResult> {
    const scope = args.scope ?? this.config.scope?.(args.doc) ?? "default";
    const serializedState = serializeState(this.config.state(args.doc));
    const options = await this.#resolveOptionsPayload();
    return await ctx.runMutation(this.component.enqueue.enqueue, {
      scope,
      index: this.tableName,
      docId: args.docId,
      questions: this.config.questions,
      options,
      ...(Object.keys(this.#runtimeOptions).length > 0
        ? { runtimeOptions: this.#runtimeOptions }
        : {}),
      serializedState,
      oversizedState: this.config.oversizedState ?? "fail",
    });
  }

  /**
   * Atomically deletes decision state, ephemeral inputs, and `answerIndex`
   * entries for `args.docId`.
   */
  async remove(
    ctx: RunMutationCtx,
    args: {
      docId: GenericId<TableName>;
      scope?: string;
    },
  ): Promise<{ removed: boolean }> {
    return await ctx.runMutation(this.component.enqueue.remove, {
      scope: args.scope ?? "default",
      index: this.tableName,
      docId: args.docId,
    });
  }

  /**
   * Forces a new generation for `args.docId`, bypassing `inputHash` dedup.
   */
  async retry(
    ctx: RunMutationCtx,
    args: {
      docId: GenericId<TableName>;
      doc: DocumentByName<DataModel, TableName>;
      scope?: string;
    },
  ): Promise<EnqueueResult> {
    const scope = args.scope ?? this.config.scope?.(args.doc) ?? "default";
    const serializedState = serializeState(this.config.state(args.doc));
    const options = await this.#resolveOptionsPayload();
    return await ctx.runMutation(this.component.enqueue.retry, {
      scope,
      index: this.tableName,
      docId: args.docId,
      questions: this.config.questions,
      options,
      ...(Object.keys(this.#runtimeOptions).length > 0
        ? { runtimeOptions: this.#runtimeOptions }
        : {}),
      serializedState,
      oversizedState: this.config.oversizedState ?? "fail",
    });
  }

  /**
   * Returns a `convex-helpers` `Triggers` handler wiring inserts/updates to
   * `enqueue()` and deletes to `remove()`.
   */
  trigger(): (
    ctx: RunMutationCtx,
    change: LayaTriggerChange<DataModel, TableName>,
  ) => Promise<void> {
    return async (ctx, change) => {
      if (change.operation === "delete") {
        await this.remove(ctx, {
          docId: change.id,
          scope: this.config.scope?.(change.oldDoc) ?? "default",
        });
        return;
      }
      await this.enqueue(ctx, {
        docId: change.id,
        doc: change.newDoc,
      });
    };
  }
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
   * Defines a typed, tenant- and revision-isolated decision index over a host
   * Convex table.
   */
  index<
    TableName extends TableNamesInDataModel<DataModel>,
    const Q extends Questions,
  >(
    tableName: TableName,
    config: LayaIndexConfig<DataModel, TableName, Q>,
  ): LayaIndex<DataModel, TableName, Q> {
    return new LayaIndex(this.component, tableName, config, this.options);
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
   * Fetches workspace credit balance and daily usage (`GET /v1/usage`).
   */
  async usage(ctx: RunActionCtx): Promise<UsageResponse> {
    return await ctx.runAction(this.component.decide.usage, {});
  }
}
