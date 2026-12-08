# Changelog

All notable changes to this project will be documented in this file.

## Unreleased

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
