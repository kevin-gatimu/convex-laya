# Changelog

All notable changes to this project will be documented in this file.

## Unreleased

## [0.1.0] - 2026-12-09

- Initial project scaffolding, npm ESM + TypeScript package setup, vendored Laya
  Studio wire contract (`src/shared/laya/`), and sanitized Laya Studio fixtures.
- Hardened Laya Studio transport (`HttpLayaTransport`, `FakeLayaTransport`),
  pre-flight limits and SHA-256 hashing (`src/shared/limits.ts`), typed
  component `env` (`src/component/convex.config.ts`), stateless actions
  (`decide`, `models`, `usage`), typed question builders (`choice`, `score`,
  `noul`, `defineQuestions`), and `Laya` client wrapper.
- 7-table component schema (`src/component/schema.ts`), transactional write path
  (`enqueue`, `remove`, `retry` with `inputHash` dedup, generation UUIDs,
  ephemeral `pendingInputs`, and single-flight debounce scheduling), and
  `LayaIndex` write methods + `.trigger()` adapter.
- Batch inference pipeline: debounced single-flight `dispatch.drain` grouped by
  `(scope, index, configHash)` via `@convex-dev/workpool`, `call.callLaya` with
  retries and recursive binary-split isolation, generation-checked
  `apply.applyResults` with abstention/truncation gating and `onDecided`
  callback scheduling, daily token budget circuit breaker, and 5-minute lease
  recovery cron (`crons.recoverExpiredLeases`).
- Reactive read queries (`get`, `getMany`, `list`, `top`, `needsReview`),
  bounded `pruneStaleRevisions` cleanup, typed `LayaIndex` read wrappers with
  compile-time question filter enforcement, and optional `convex-laya/react`
  hooks (`useDecision`, `useReviewQueue`).
- Runnable support-ticket triage example app (`example/`), operator and security
  guide (`docs/OPERATOR_GUIDE.md`), and opt-in live benchmark runner
  (`scripts/test-live.mjs`).
- **Bug fix:** Accept top-level `id` on `POST /v1/systemone/batch` envelopes
  when per-item `results[i]` entries omit `id` (assigning `${id}:${i}` during
  response validation).
- Walkthrough demo videos in `demo-videos/` (`convex-laya-react-5-demos.webm`
  and `convex-laya-vanilla-js-demo.webm`) linked from `README.md`,
  `example/README.md`, `example/vanilla/README.md`, and `llms.txt`, with npm
  tarball exclusion check in `scripts/test-package.mjs`.
- Five Laya Studio category samples inside `example/` (`supportTickets`,
  `clinicTriage`, `contentModeration`, `leadScoring`, `agentRouter`) with
  matching React tabs, zero-React Vanilla HTML/CSS/JS example
  (`example/vanilla/`), end-to-end `convex-test` coverage, full API reference
  (`docs/API_REFERENCE.md`), sample README (`example/README.md`), and LLM/agent
  documentation (`llms.txt`, `docs/LLM_GUIDE.md`).
