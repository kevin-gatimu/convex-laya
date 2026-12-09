/**
 * Vendored Laya wire types & contracts adapted from laya/sdk/typescript
 * Upstream: https://github.com/NandhaKishorM/laya (Apache-2.0)
 * OpenAPI reference: https://laya.studio/v1/openapi (3.1.0)
 * Provenance pin: laya-sdk-ts@v1-openapi-3.1.0
 */

/** JSON-serializable state payload sent to Laya Studio. */
export type State = string | Record<string, unknown> | unknown[];

/** Criteria accepted by a `choice` question: label list or label->description map. */
export type ChoiceCriteria<Label extends string = string> =
  readonly Label[] | Record<Label, string | null>;

/** Categorical choice question specification. */
export interface ChoiceQuestion<Label extends string = string> {
  readonly type: "choice";
  readonly instructions: string;
  readonly criteria: ChoiceCriteria<Label>;
}

/** Ordered ordinal score question specification. */
export interface ScoreQuestion<Level extends string = string> {
  readonly type: "score";
  readonly instructions: string;
  readonly criteria: readonly Level[];
}

/** Binary yes/no probability ("noul") question specification. */
export interface NoulQuestion {
  readonly type: "noul";
  readonly instructions: string;
  readonly criteria?:
    | { readonly true?: string | null; readonly false?: string | null }
    | Record<string, string | null>;
}

/** Union of all supported System 1 question specifications. */
export type Question = ChoiceQuestion | ScoreQuestion | NoulQuestion;

/** Map of question keys to question specifications. */
export type Questions = Record<string, Question>;

/** Abstention status for confidence-gated answers. */
export type AbstentionStatus = "passed" | "abstained" | "unevaluated";

/** Validated answer for a `choice` question. */
export interface ChoiceAnswer<Label extends string = string> {
  type: "choice";
  choice: Label;
  probabilities: Record<Label, number>;
  confidence: number;
  answer_confidence?: number;
  abstention?: AbstentionStatus;
  low_confidence?: boolean;
  action?: { act_probability: number };
}

/** Validated answer for a `score` question. */
export interface ScoreAnswer<Level extends string = string> {
  type: "score";
  score: number;
  level?: Level;
  legend: Record<string, string>;
  probabilities: Record<string, number>;
  confidence: number;
  answer_confidence?: number;
  abstention?: AbstentionStatus;
  low_confidence?: boolean;
  action?: { act_probability: number };
}

/** Validated answer for a `noul` question. */
export interface NoulAnswer {
  type: "noul";
  noul: number;
  confidence: number;
  answer_confidence?: number;
  abstention?: AbstentionStatus;
  low_confidence?: boolean;
  action?: { act_probability: number };
}

type ChoiceLabels<Q extends ChoiceQuestion> =
  Q["criteria"] extends readonly (infer L extends string)[]
    ? L
    : Q["criteria"] extends Record<infer L extends string, unknown>
      ? L
      : string;

type ScoreLevels<Q extends ScoreQuestion> =
  Q["criteria"] extends readonly (infer L extends string)[] ? L : string;

/** Maps a single Question definition to its typed Answer shape. */
export type Answer<Q extends Question = Question> = Q extends ChoiceQuestion
  ? ChoiceAnswer<ChoiceLabels<Q>>
  : Q extends ScoreQuestion
    ? ScoreAnswer<ScoreLevels<Q>>
    : Q extends NoulQuestion
      ? NoulAnswer
      : never;

/** Maps a Questions record to its strongly typed Answers record. */
export type Answers<Q extends Questions = Questions> = {
  [K in keyof Q]: Answer<Q[K]>;
};

/** Token usage and truncation metadata returned by Laya Studio. */
export interface Usage {
  input_tokens: number;
  output_tokens: number;
  state_tokens?: number;
  state_tokens_dropped?: number;
  truncated?: boolean;
  truncated_questions?: string[];
}

/** Routing provenance returned by Laya Studio. */
export interface RoutingInfo {
  model: string;
  reason: string;
  repo?: string;
}

/** Validated decision payload returned by `POST /v1/systemone`. */
export interface Prediction<Q extends Questions = Questions> {
  id: string;
  model: string;
  answers: Answers<Q>;
  usage: Usage;
  routing?: RoutingInfo;
}

/** Alias matching hosted Laya Studio OpenAPI terminology. */
export type DecisionResponse<Q extends Questions = Questions> = Prediction<Q>;

/** Per-item error entry inside a `POST /v1/systemone/batch` response. */
export interface BatchErrorItem {
  error: {
    code: string;
    message: string;
    [key: string]: unknown;
  };
}

/** Ordered entry inside a batch response: either a validated Prediction or a per-item error. */
export type BatchPredictionItem<Q extends Questions = Questions> =
  Prediction<Q> | BatchErrorItem;

/** Validated response envelope for `POST /v1/systemone/batch`. */
export interface BatchPredictionResponse<Q extends Questions = Questions> {
  id?: string;
  results: BatchPredictionItem<Q>[];
  total_usage: {
    input_tokens: number;
    output_tokens: number;
  };
}

/** Bucket keys supported in `MinConfidenceMap`. */
export type MinConfidenceBucketKey =
  | "default"
  | "noul"
  | "choice:2"
  | "choice:3-5"
  | "choice:6-10"
  | "choice:11-20"
  | "choice:21+"
  | "score:2-5"
  | "score:6-10"
  | "score:11+";

/** Per-bucket confidence threshold map. */
export type MinConfidenceMap = Partial<Record<MinConfidenceBucketKey, number>>;

/** Scalar or per-bucket confidence threshold configuration. */
export type MinConfidence = number | MinConfidenceMap;

/** Entry returned by `GET /v1/models`. */
export interface ModelInfo {
  id: string;
  repo?: string;
  backbone?: string;
  parameters?: string;
  context_tokens?: number;
  languages?: string;
  default?: boolean;
  note?: string;
  [key: string]: unknown;
}

/** Payload returned by `GET /v1/models`. */
export interface ModelsResponse {
  object: "list";
  routing?: string;
  data: ModelInfo[];
}

/** Daily usage breakdown entry returned by `GET /v1/usage`. */
export interface UsageDay {
  day: string;
  requests: number;
  questions: number;
  errors: number;
  input_tokens: number;
}

/** Payload returned by `GET /v1/usage`. */
export interface UsageResponse {
  credit_balance: number;
  free_runs_remaining: number;
  unit: string;
  plan: string;
  days: UsageDay[];
  [key: string]: unknown;
}
