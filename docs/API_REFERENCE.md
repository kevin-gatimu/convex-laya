# `convex-laya` API Reference

Complete technical reference for all package exports, classes, functions, types,
environment variables, error classes, and database tables in `convex-laya`.

---

## Package Entry Points

| Import Path                           | Environment                             | Purpose                                                                                                                                   |
| ------------------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `convex-laya`                         | Convex server & shared                  | `Laya`, `LayaIndex`, `choice`, `score`, `noul`, `defineQuestions`, validators, limits, hashing, error classes, transport utilities, types |
| `convex-laya/convex.config` (`.js`)   | `convex/convex.config.ts`               | Convex component definition installed via `app.use(laya, { env })`                                                                        |
| `convex-laya/react`                   | Browser / React (`react` optional peer) | `useDecision`, `useReviewQueue`, `REACT_HOOKS_VERSION`, `UseDecisionState`                                                                |
| `convex-laya/test`                    | Vitest / `convex-test`                  | `register(t, name?)` and default `{ register, schema, modules }` component bundle                                                         |
| `convex-laya/_generated/component.js` | Generated type consumers                | `ComponentApi` type matching `components.laya`                                                                                            |

Core (`convex-laya`) has **zero React dependencies**.

---

## 1. Component Installation & Environment Variables

Install in `convex/convex.config.ts`:

```ts
import { defineApp } from "convex/server";
import { v } from "convex/values";
import laya from "convex-laya/convex.config.js";

const app = defineApp({
  env: {
    LAYA_API_KEY: v.optional(v.string()),
    LAYA_BACKEND_REVISION: v.optional(v.string()),
    LAYA_RESIDENCY: v.optional(v.literal("ch")),
    LAYA_TIMEOUT_MS: v.optional(v.string()),
  },
});

app.use(laya, {
  env: {
    LAYA_API_KEY: app.env.LAYA_API_KEY,
    LAYA_BACKEND_REVISION: app.env.LAYA_BACKEND_REVISION,
    LAYA_RESIDENCY: app.env.LAYA_RESIDENCY,
    LAYA_TIMEOUT_MS: app.env.LAYA_TIMEOUT_MS,
  },
});

export default app;
```

### Component `env` Variables

Convex component env declarations allow `v.string()` and `v.literal(...)`
validators only.

| Variable                | Validator                     | Default                    | Purpose                                                                  |
| ----------------------- | ----------------------------- | -------------------------- | ------------------------------------------------------------------------ |
| `LAYA_API_KEY`          | `v.optional(v.string())`      | Required at action runtime | Hosted Laya Studio secret (`lsk_live_...`), read strictly inside actions |
| `LAYA_BACKEND_REVISION` | `v.optional(v.string())`      | `"v1"`                     | Part of `configHash`; bump to isolate new model/schema revisions         |
| `LAYA_RESIDENCY`        | `v.optional(v.literal("ch"))` | Unset (default routing)    | When `"ch"`, sends `x-laya-residency: ch` for Swiss-only GPUs            |
| `LAYA_TIMEOUT_MS`       | `v.optional(v.string())`      | `"30000"`                  | Stringified positive integer milliseconds timeout for upstream requests  |

---

## 2. Question Builders & Helpers

### `choice(instructions, criteria)`

Declares a categorical `choice` question preserving literal union keys.

- **`instructions: string`** — Non-empty classification instruction.
- **`criteria: readonly string[] | Record<string, string | null>`** — `2..64`
  labels or `{ label: description }` map.
- **Returns:** `ChoiceQuestionSpec<C>`. Answer `.choice` narrows to the exact
  union of label keys; `.probabilities` contains `[0, 1]` probability per label.

### `score(instructions, levels)`

Declares an ordered ordinal `score` question preserving level tuple types.

- **`instructions: string`** — Non-empty ordinal question.
- **`levels: readonly string[]`** — `2..64` ordered levels (lowest to highest,
  no duplicates).
- **Returns:** `ScoreQuestionSpec<S>`. Answer `.score` is expected float in
  `[0, levels.length - 1]`, `.level` narrows to `S[number] | undefined`,
  `.legend` maps `"0"`, `"1"`, ... to level names.

### `noul(instructions, criteria?)`

Declares a binary probability question (`P(yes)` in `[0, 1]`).

- **`instructions: string`** — Non-empty binary prompt.
- **`criteria?: { readonly true?: string; readonly false?: string }`** —
  Optional polarity hints.
- **Returns:** `NoulQuestionSpec`. Answer `.noul` is a finite `number` in
  `[0, 1]` (never coerced to boolean).

### `defineQuestions(questions)`

Validates a question map at load time against Laya limits and preserves `const`
literal types.

### `augmentScoreLevels(answers, questions)`

Returns a shallow copy of `answers` with `.level` populated deterministically on
every `score` answer using
`legend[String(Math.round(score))] ?? question.criteria[Math.round(score)]`.

---

## 3. `Laya` Client Class

### `new Laya<DataModel>(component, options?)`

Creates the client wrapper bound to `components.laya`.

**`LayaOptions`:**

| Field                 | Type     | Default   | Description                                                               |
| --------------------- | -------- | --------- | ------------------------------------------------------------------------- |
| `maxParallelism`      | `number` | `2`       | Maximum concurrent Workpool batch HTTP calls                              |
| `maxAttempts`         | `number` | `5`       | Maximum retries per batch for retryable errors (`429`, `5xx`, timeouts)   |
| `maxDailyInputTokens` | `number` | Unbounded | Per-scope daily UTC token circuit breaker; stops dispatching when reached |

### `laya.index<TableName, Q>(tableName, config)`

Creates a typed, tenant- and revision-isolated
`LayaIndex<DataModel, TableName, Q>`.

**`LayaIndexConfig<DataModel, TableName, Q>`:**

| Option                | Type                                               | Default           | Description                                                                                                                                                                           |
| --------------------- | -------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `state`               | `(doc) => State`                                   | Required          | Projects host document into JSON-serializable state (`string`, plain object, or array)                                                                                                |
| `scope`               | `(doc) => string`                                  | `() => "default"` | Tenant partition key extractor                                                                                                                                                        |
| `questions`           | `Q`                                                | Required          | Map of `1..32` `choice` / `score` / `noul` questions (`<= 512` total options)                                                                                                         |
| `model`               | `"english" \| "multilingual" \| "typed-decisions"` | Auto-routed       | Optional Laya checkpoint family                                                                                                                                                       |
| `lang`                | `string`                                           | Auto-detected     | Optional BCP-47 tag (`1..16` chars)                                                                                                                                                   |
| `minConfidence`       | `number \| MinConfidenceMap`                       | Unset             | Scalar or per-bucket threshold (`"default"`, `"noul"`, `"choice:2"`, `"choice:3-5"`, `"choice:6-10"`, `"choice:11-20"`, `"choice:21+"`, `"score:2-5"`, `"score:6-10"`, `"score:11+"`) |
| `confidenceMetric`    | `"confidence" \| "maxProbability"`                 | `"confidence"`    | Metric compared against `minConfidence`                                                                                                                                               |
| `reviewOnTruncated`   | `boolean`                                          | `true`            | Routes truncated inputs/responses to `needsReview()` instead of `answerIndex`                                                                                                         |
| `reviewOnUnevaluated` | `boolean`                                          | `true`            | Routes `"unevaluated"` answers to `needsReview()` instead of `answerIndex`                                                                                                            |
| `oversizedState`      | `"fail" \| "truncate"`                             | `"fail"`          | Policy when serialized state exceeds `50,000` chars                                                                                                                                   |
| `batchSize`           | `number`                                           | `64`              | Max items packed per `/v1/systemone/batch` request (capped at `64`)                                                                                                                   |
| `onDecided`           | `FunctionReference<"mutation", "internal">`        | Unset             | Internal host mutation scheduled when a document settles cleanly                                                                                                                      |

### `laya.decide<Q>(ctx: RunActionCtx, args: DecideArgs<Q>)`

Runs a stateless one-off `POST /v1/systemone` call inside a Convex **action**
(no DB persistence).

- **`args`:**
  `{ state: State, questions: Q, model?: LayaModel, lang?: string, residency?: "ch" }`
- **Returns:** `Promise<TransportResult<DecisionResponse<Q>>>` containing
  `{ data, region?, creditsCharged?, freeRunsRemaining? }`, with `score.level`
  populated on `data.answers`.

### `laya.models(ctx: RunActionCtx)`

Calls `GET /v1/models` and returns `Promise<ModelsResponse>`
(`{ object: "list", routing?, data: ModelInfo[] }`).

### `laya.usage(ctx: RunActionCtx)`

Calls `GET /v1/usage` and returns `Promise<UsageResponse>`
(`{ credit_balance, free_runs_remaining, unit, plan, days }`).

---

## 4. `LayaIndex` Methods

All write methods require **`RunMutationCtx`** (rejects `QueryCtx`).  
All read methods require **`RunQueryCtx`** (rejects `MutationCtx` and
`ActionCtx`).

### Write Methods

#### `index.enqueue(ctx, { docId, doc, scope? })`

Projects `state(doc)`, computes `configHash` and `inputHash` (without sorting
state keys), deduplicates unchanged non-failed rows, stores ephemeral
`pendingInputs`, clears prior `answerIndex` entries, and schedules debounced
`dispatch.drain`.

- **Returns:** `Promise<EnqueueResult>`
  (`{ status: "enqueued" | "deduped" | "failed", generation, configHash }`).

#### `index.retry(ctx, { docId, doc, scope? })`

Forces a fresh `generation` UUID and re-enqueues inference even when `inputHash`
matches.

#### `index.remove(ctx, { docId, scope? })`

Atomically deletes the `decisions` row, queued `pendingInputs`, and
`answerIndex` entries.  
**Note:** Cannot cancel an HTTP socket already in flight to `api.laya.studio`;
late responses fail the `generation` + row-existence check in `applyResults` and
are discarded cleanly.

- **Returns:** `Promise<{ removed: boolean }>`.

#### `index.trigger()`

Returns a `convex-helpers` `Triggers` handler mapping inserts/updates to
`enqueue()` and deletes to `remove()`.

#### `index.pruneStaleRevisions(ctx, args?)`

Deletes retired-revision `answerIndex` rows for `(scope, index)` without
touching active `configHash` rows.

- **`args`:** `{ scope?: string, limit?: number }` (`limit` defaults to `500`,
  capped at `1000`).
- **Returns:** `Promise<{ deleted: number, hasMore: boolean }>`.

### Read Methods

All read methods partition strictly by `(scope, index, configHash)` and execute
with zero model calls and zero `Date.now()` calls. Abstained, unevaluated-gated,
and truncated-gated answers never appear in `answerIndex` (`list()` / `top()`),
while remaining preserved on `decisions` (`get()` / `needsReview()`).

#### `index.get(ctx, { docId, scope? })`

Returns `Promise<DecisionResult<Q>>`:

- `{ status: "missing", needsReview: false, truncated: false }` if no decision
  exists.
- `{ status: "stale", needsReview: false, truncated: false }` if the stored row
  belongs to a retired `configHash`.
- Otherwise
  `{ status: "pending" | "inflight" | "decided" | "failed", answers?, needsReview, truncated, checkpoint?, region?, error?, decidedAt? }`.

#### `index.getMany(ctx, { docIds, scope? })`

Bounded batch read (max `256` `docIds`) returning `Promise<DecisionResult<Q>[]>`
aligned 1:1 with `docIds`.

#### `index.list(ctx, question, filter, paginationOpts)`

Cursor-paginated query over `answerIndex` with compile-time filter enforcement:

- **`choice` question:** `filter` requires literal
  `{ label: ChoiceLabel<Q[K]>, min?: number, max?: number }` (queries
  `answerIndex.by_label_value`).
- **`score` / `noul` question:** `filter` accepts
  `{ min?: number, max?: number }` and rejects `label` at compile time (queries
  `answerIndex.by_value`).
- Supports optional `scope?: string` and `order?: "asc" | "desc"` (default
  `"desc"`).
- **Returns:** `Promise<PaginatedResult<AnswerIndexEntry<TableName>>>`
  (`{ page: [{ docId, label, value, answerConfidence }], isDone, continueCursor }`).

#### `index.top(ctx, question, args)`

Bounded leaderboard query over `answerIndex` without pagination cursor plumbing.
Accepts the same type-checked filter as `list()`, plus `limit?: number` (default
`20`, max `256`).

- **Returns:** `Promise<AnswerIndexEntry<TableName>[]>`.

#### `index.needsReview(ctx, { scope?, paginationOpts })`

Cursor-paginated query over `decisions.by_review` returning active-revision rows
with `needsReview === true`, ordered by `decidedAt` descending.

- **Returns:** `Promise<PaginatedResult<ReviewQueueEntry<TableName, Q>>>`.

#### `index.answers(raw)`

Validates and decodes a raw `answers` payload (e.g., inside an `onDecided`
internal mutation) into typed `Answers<Q>` with `score.level` populated.

---

## 5. `onDecided` Callback Arguments

When `config.onDecided` is provided, `applyResults` schedules it via
`ctx.scheduler.runAfter(0, ...)` with:

```ts
{
  scope: string,
  index: string,
  docId: string,
  answers: Answers<Q>,
  needsReview: boolean,
  truncated: boolean,
  region?: string,
}
```

Use `index.answers(args.answers)` (or `augmentScoreLevels`) inside the
`internalMutation` handler to access strongly typed `choice`, `score` + `level`,
and `noul` values.

---

## 6. Optional React Hooks (`convex-laya/react`)

Requires `react` (`^18.3.1 || ^19.0.0`) as an optional peer dependency.

### `useDecision(queryRef, ...args)`

Thin wrapper around `useQuery` from `convex/react` for host queries calling
`index.get()`. Supports passing `"skip"`.

**Returns `UseDecisionState<Q>`:**

| Field         | Type                             | Description                                                                             |
| ------------- | -------------------------------- | --------------------------------------------------------------------------------------- |
| `isLoading`   | `boolean`                        | `true` while subscription is undefined or status is `"pending"` / `"inflight"`          |
| `data`        | `DecisionResult<Q> \| undefined` | Raw query payload                                                                       |
| `status`      | `DecisionStatus \| "loading"`    | `"loading" \| "missing" \| "stale" \| "pending" \| "inflight" \| "decided" \| "failed"` |
| `answers`     | `Answers<Q> \| undefined`        | Typed answers when decided                                                              |
| `needsReview` | `boolean`                        | `true` when gated for human review                                                      |
| `truncated`   | `boolean`                        | `true` when state/prediction exceeded context limits                                    |
| `error`       | `DecisionError \| undefined`     | Sanitized error details when `"failed"`                                                 |

### `useReviewQueue(queryRef, args, options)`

Thin wrapper around `usePaginatedQuery` from `convex/react` for host queries
wrapping `index.needsReview()`. Accepts `args | "skip"` and
`{ initialNumItems: number }`.

### `REACT_HOOKS_VERSION`

String version constant for the `convex-laya/react` entry point.

---

## 7. Testing & Transport Utilities

### `convex-laya/test`

```ts
import { convexTest } from "convex-test";
import { register } from "convex-laya/test";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const t = convexTest(schema, modules);
register(t, "laya"); // registers "laya" and nested "laya/workpool"
```

### Offline Mocking (`FakeLayaTransport` & `setLayaTransportOverride`)

```ts
import { FakeLayaTransport, setLayaTransportOverride } from "convex-laya";

setLayaTransportOverride(
  new FakeLayaTransport({
    predict: async (req) => ({ data: ..., region: "ch" }),
    predictBatch: async (reqs) => ({ data: ... }),
    models: async () => ...,
    usage: async () => ...,
  }),
);
```

Uses a `globalThis[Symbol.for("convex-laya.transportOverride")]` slot so
overrides cross `src/` and packed `dist/` boundaries in tests. Pass `null` in
`afterEach` to reset.

### Error Classes & Helpers

- **Error hierarchy:** `LayaError` → `LayaAPIError` (`status`, `code`,
  `retryAfterMs?`), `LayaTimeoutError` (`timeoutMs`), `LayaConnectionError`,
  `LayaValidationError`.
- **Error helpers:** `classifyError(err)` →
  `{ category, status?, retryable, retryAfterMs?, message }`;
  `parseRetryAfterMs(headerValue, nowMs?)`.
- **Bucket helpers:** `choiceBucketKey(optionCount)`,
  `scoreBucketKey(levelCount)`, `getOptionCount(question)`,
  `resolveMinConfidence(minConfidence, question)`.
- **Validation & hashing (`src/shared/limits.ts`,
  `src/shared/laya/validation.ts`, `src/shared/laya/response.ts`):**
  - `validateQuestionSet`, `validateQuestions`, `validateLang`, `validateJson`,
    `validateStateSize`, `validateRequestBodySize`, `extractChoiceLabels`,
    `measureUtf8Bytes`
  - `serializeState`, `computeConfigHash`, `computeInputHash`
  - `validatePrediction`, `validateBatchPrediction` (supports hosted
    `POST /v1/systemone/batch` envelopes with top-level `id`, deriving
    `${id}:${i}` when per-item `results[i]` entries omit `id`)
- **Constants:** `LAYA_STUDIO_BASE_URL` (`"https://api.laya.studio"`),
  `MAX_QUESTIONS` (`32`), `MAX_OPTIONS_PER_QUESTION` (`64`), `MAX_TOTAL_OPTIONS`
  (`512`), `MAX_STATE_CHARS` (`50_000`), `MAX_BODY_BYTES` (`524_288`),
  `MAX_BATCH_REQUESTS` (`64`), `MAX_LANG_LENGTH` (`16`).

---

## 8. Internal Component Tables

All tables live inside the `laya` component namespace and are accessed
exclusively through `Laya`, `LayaIndex`, or `t.runInComponent("laya", ...)` in
tests:

1. **`indexes`** — Active `(name, configHash)` question sets, `backendRevision`,
   and index options.
2. **`decisions`** — One row per `(scope, index, docId)` holding `configHash`,
   `inputHash`, `generation`, `status`, `attempts`, `answers`, `needsReview`,
   `truncated`, `checkpoint`, `region`, `externalId`, `error`, `decidedAt`.
3. **`pendingInputs`** — Ephemeral `serializedState` + `preTruncated` payload;
   deleted immediately on completion, terminal failure, or `remove()`.
4. **`answerIndex`** — Inverted ranking index with `by_label_value` (`choice`),
   `by_value` (`score`/`noul` + pruning), and `by_scope_index_doc`.
5. **`batches`** — Inflight Workpool leases (`leaseExpiresAt`, `attempt`)
   recovered every 5 minutes by `crons.recoverExpiredLeases`.
6. **`dispatcherState`** — Singleton scheduler state + Workpool runtime knobs
   (`maxParallelism`, `maxAttempts`, `maxDailyInputTokens`).
7. **`usageCounters`** — Per-`(dayUtc, scope)` `inputTokens` and `requests`
   counters for budget enforcement.
