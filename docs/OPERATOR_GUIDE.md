# Operator & Security Guide

Operational practices for running `convex-laya` in production against hosted
Laya Studio (`https://api.laya.studio`).

---

## 1. Laya Studio API Keys & Residency

- Mint separate `lsk_live_...` keys in [Laya Studio](https://laya.studio/) for
  `dev`, `staging`, and `prod`.
- Bind secrets through Convex deployment environment variables (Convex Cloud
  functions do **not** read `.env.local`):

  ```sh
  npx convex env set LAYA_API_KEY lsk_live_...
  npx convex env set LAYA_BACKEND_REVISION v1
  npx convex env set LAYA_TIMEOUT_MS 30000
  ```

- To restrict inference to Swiss GPUs (`x-laya-residency: ch`), enable
  **Swiss-only processing** in **Laya Studio → Settings → Data residency**
  first, then set:

  ```sh
  npx convex env set LAYA_RESIDENCY ch
  ```

- `LAYA_API_KEY` is bound via Convex typed component `env` in
  `convex/convex.config.ts` and read only inside actions—never persisted in
  database tables or serialized into scheduler/Workpool arguments.

---

## 2. PII Minimization & Redaction

Data returned from `state(doc)` leaves Convex to `https://api.laya.studio`. Keep
projections minimal:

- Pass only the text and categorical fields needed for classification
  (`subject`, `body`, `plan`).
- Strip emails, phone numbers, API tokens, passwords, session IDs, payment
  identifiers, and internal account numbers before `enqueue()` or `decide()`.
- Never store raw payloads long-term: `convex-laya` keeps serialized state only
  in ephemeral `pendingInputs` rows and deletes them on completion, terminal
  failure, or `remove()`.

---

## 3. Calibrating `minConfidence`

- Start with conservative per-bucket thresholds and monitor `needsReview()`
  before automating consequential workflows (refunds, account locks,
  escalations):

  ```ts
  minConfidence: {
    "choice:3-5": 0.85,
    "score:2-5": 0.75,
    noul: 0.8,
    default: 0.65,
  }
  ```

- Set `confidenceMetric: "confidence"` (default) for calibrated confidence, or
  `"maxProbability"` to gate strictly on peak class probability.
- Keep `reviewOnTruncated: true` and `reviewOnUnevaluated: true` in production
  so clipped inputs or un-scored questions go to `needsReview()` rather than
  `answerIndex`.
- Every `list()`, `top()`, and `needsReview()` host wrapper must authorize
  caller identity and verify tenant `scope` membership before reading.

---

## 4. Spend & Quota Controls

- Set `maxDailyInputTokens` on `new Laya(components.laya, { ... })` as a
  per-scope daily token circuit breaker to guard against trigger loops or write
  storms.
- Poll workspace credits and daily token usage from server actions or scheduled
  jobs via `laya.usage(ctx)` (`GET /v1/usage`), never in public client queries.
- Terminal client/billing errors (`400`, `401`, `402` out of credits, `413`,
  `422`) fail immediately without retrying. Transient errors (`429`, `502`,
  `503`, `504`, timeouts) retry using `Retry-After` or exponential backoff up to
  `maxAttempts`.

---

## 5. Upgrading Questions & Revisions

- `configHash` is computed from your question map, index options (excluding
  `onDecided` function handles), and `LAYA_BACKEND_REVISION`.
- Changing questions, confidence thresholds, or bumping `LAYA_BACKEND_REVISION`
  immediately isolates reads:
  - `get()` / `getMany()` return `{ status: "stale" }` for older rows rather
    than mixing predictions across revisions.
  - `list()`, `top()`, and `needsReview()` query only the active `configHash`.
- Backfill records asynchronously in paginated batches calling
  `index.enqueue(ctx, { docId, doc })`.
- Reclaim storage from retired `answerIndex` entries in bounded batches using
  `index.pruneStaleRevisions(ctx, { scope, limit: 500 })` until
  `hasMore === false`.

---

## 6. Deletion Semantics

- Calling `index.remove(ctx, { docId, scope })` transactionally deletes the
  `decisions` row, any queued `pendingInputs`, and all `answerIndex` rows for
  that document.
- If a batch HTTP request to `api.laya.studio` is already in flight when
  `remove()` commits, `remove()` **cannot cancel the open network socket**;
  however, `applyResults` checks that both the `decisions` row and its
  `generation` UUID still exist before writing results, so late responses are
  discarded safely.
