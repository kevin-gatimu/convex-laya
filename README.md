# `convex-laya`

[![Convex Component](https://www.convex.dev/components/badge/convex-laya)](https://www.convex.dev/components/convex-laya)

Typed, reactive System 1 decisions for [Convex](https://www.convex.dev/) powered
by [Laya Studio](https://laya.studio/).

Declare typed questions (`choice`, `score`, `noul`) over your Convex tables.
When a record is created or updated, `convex-laya` batches inference against
`https://api.laya.studio` outside your mutation transaction, validates every
response, routes uncertain decisions to a human review queue, and serves
reactive indexed queries with zero model calls on read.

> **Release:** `0.1.0`. See the [API Reference](./docs/API_REFERENCE.md),
> [LLM & Agent Guide](./docs/LLM_GUIDE.md) ([`llms.txt`](./llms.txt)),
> [Examples (React + Vanilla JS)](./example/README.md),
> [Operator & Security Guide](./docs/OPERATOR_GUIDE.md),
> [Contributing Guide](./CONTRIBUTING.md), and [Security Policy](./SECURITY.md).

---

## Features

- **End-to-end TypeScript inference** — `choice` returns literal label unions,
  `score` returns an expected float index plus typed `.level`, and `noul`
  returns `P(true)` with zero extra codegen.
- **Judge on write, query reactively** — explicit `enqueue()` / `remove()` in
  your mutations or automatic wiring via `convex-helpers` `Triggers`.
- **Calibrated abstention & review queue** — uncertain predictions are kept on
  the decision record and surfaced in `needsReview()`, never polluting your
  automated `list()` / `top()` ranking indexes.
- **Multi-tenant & revision isolated** — every index is partitioned by `scope`
  (tenant ID, defaulting to `"default"`) and `configHash` (questions + options +
  `LAYA_BACKEND_REVISION`).
- **Batched & budget-safe** — groups pending work into
  `POST /v1/systemone/batch` calls (up to 64 requests / 512 KB), handles
  per-item batch errors natively, deduplicates unchanged inputs, and supports a
  daily input-token circuit breaker (`maxDailyInputTokens`).
- **Swiss data residency ready** — set `LAYA_RESIDENCY=ch` to send
  `x-laya-residency: ch` for zero-content-retention Swiss-only GPU processing.
- **One-off decisions** — call `laya.decide()` directly inside Convex actions
  for low-latency AI agent routing or chat intent detection.

---

## Installation

```bash
npm install convex-laya
```

Configure the component in `convex/convex.config.ts`:

```ts
import { defineApp } from "convex/server";
import { v } from "convex/values";
import laya from "convex-laya/convex.config";

const app = defineApp({
  env: {
    LAYA_API_KEY: v.string(),
    LAYA_BACKEND_REVISION: v.optional(v.string()),
    LAYA_RESIDENCY: v.optional(v.literal("ch")),
    // Convex component env vars must be string/literal validators.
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

Set your Laya Studio API key on your Convex deployment (create a key in the
[Laya Studio dashboard](https://laya.studio/)). Convex Cloud functions do
**not** read `.env.local` — set environment variables via **Convex Dashboard →
Settings → Environment Variables** or `npx convex env set` using exact uppercase
variable names:

```bash
npx convex env set LAYA_API_KEY lsk_live_...

# Optional: bump to isolate index revisions cleanly
npx convex env set LAYA_BACKEND_REVISION v1

# Optional: request timeout in milliseconds (string)
npx convex env set LAYA_TIMEOUT_MS 30000

# Optional: enforce Swiss-only GPU processing (exact value "ch", no extra text)
# Prerequisite: enable "Swiss-only processing" in Laya Studio Settings -> Data residency
npx convex env set LAYA_RESIDENCY ch
```

For local CLI tooling and live tests (`npm run test:live`), copy `.env.example`
to `.env.local` (never commit `.env.local`) and ensure exact uppercase names
(`LAYA_API_KEY`, `CONVEX_DEPLOY_KEY`) with no inline comments inside values.

---

## Quickstart

### 1. Define a typed decision index

```ts
// convex/decisions.ts
import { Laya, choice, score, noul } from "convex-laya";
import { components, internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";

export const laya = new Laya<DataModel>(components.laya, {
  maxParallelism: 2,
  maxDailyInputTokens: 500_000,
});

export const ticketDecisions = laya.index("tickets", {
  state: ({ subject, body, plan }) => ({ subject, body, plan }),
  scope: (doc) => doc.tenantId,
  questions: {
    intent: choice("What does the customer want?", {
      refund: "Money back or duplicate charge reversed",
      technical_help: "Bug, outage, or login problem",
      cancellation: "Wants to cancel their subscription",
      other: "Anything else",
    }),
    urgency: score("How urgent is this ticket?", [
      "routine",
      "soon",
      "urgent",
      "blocking",
    ]),
    churnRisk: noul("Does the customer threaten to cancel or leave?"),
  },
  minConfidence: { "choice:3-5": 0.75, default: 0.6 },
  onDecided: internal.tickets.onDecided,
});
```

### 2. Enqueue on write & query reactively

```ts
// convex/tickets.ts
import { mutation, query } from "./_generated/server";
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { ticketDecisions } from "./decisions";

export const create = mutation({
  args: {
    tenantId: v.string(),
    subject: v.string(),
    body: v.string(),
    plan: v.string(),
  },
  handler: async (ctx, args) => {
    const docId = await ctx.db.insert("tickets", {
      ...args,
      createdAt: Date.now(),
    });
    const doc = (await ctx.db.get(docId))!;
    await ticketDecisions.enqueue(ctx, { docId, doc });
    return docId;
  },
});

export const listByIntent = query({
  args: {
    tenantId: v.string(),
    intent: v.union(
      v.literal("refund"),
      v.literal("technical_help"),
      v.literal("cancellation"),
      v.literal("other"),
    ),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { tenantId, intent, paginationOpts }) => {
    return await ticketDecisions.list(
      ctx,
      "intent",
      { scope: tenantId, label: intent },
      paginationOpts,
    );
  },
});

export const reviewQueue = query({
  args: { tenantId: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { tenantId, paginationOpts }) => {
    return await ticketDecisions.needsReview(ctx, {
      scope: tenantId,
      paginationOpts,
    });
  },
});
```

### 3. Or run a one-off decision in an action

```ts
// convex/agent.ts
import { action } from "./_generated/server";
import { v } from "convex/values";
import { choice, score } from "convex-laya";
import { laya } from "./decisions";

export const routeStep = action({
  args: { message: v.string() },
  handler: async (ctx, { message }) => {
    return await laya.decide(ctx, {
      state: message,
      questions: {
        difficulty: score("How hard is this request?", [
          "trivial",
          "standard",
          "complex",
          "expert",
        ]),
        tool: choice("Which tool should run?", [
          "search_kb",
          "get_invoice",
          "reply_directly",
        ]),
      },
    });
  },
});
```

---

## API Quick Reference

| Surface                           | Methods / Exports                                                                                   | Context                            |
| --------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Question builders (`convex-laya`) | `choice`, `score`, `noul`, `defineQuestions`, `augmentScoreLevels`                                  | Any                                |
| `Laya` client (`convex-laya`)     | `new Laya(components.laya, options)`, `.index(table, config)`, `.decide()`, `.models()`, `.usage()` | Action (`decide`/`models`/`usage`) |
| `LayaIndex` write path            | `.enqueue()`, `.retry()`, `.remove()`, `.trigger()`, `.pruneStaleRevisions()`                       | Mutation                           |
| `LayaIndex` read path             | `.get()`, `.getMany()`, `.list()`, `.top()`, `.needsReview()`, `.answers()`                         | Query (`answers`: Any)             |
| React hooks (`convex-laya/react`) | `useDecision(queryRef, args)`, `useReviewQueue(queryRef, args, opts)`                               | React Client                       |
| Test helpers (`convex-laya/test`) | `register(t, name?)`, plus `FakeLayaTransport` & `setLayaTransportOverride`                         | Vitest / `convex-test`             |

See the complete [API Reference](./docs/API_REFERENCE.md) for full
parameter/return signatures, limits, error classes, and schema tables.

---

## Samples (1 per Laya Studio Category + Zero-React Vanilla JS)

The [`example/`](./example/README.md) workspace implements **5 flagship Convex
samples**—one for each category on
[laya.studio/use-cases](https://laya.studio/use-cases)—plus a **zero-React
Vanilla HTML/CSS/JS** demo in [`example/vanilla/`](./example/vanilla/README.md)
powered by `ConvexClient`:

| Category                 | Sample                                    | Convex Pattern                                                                | Code                                                                                                                                                    |
| ------------------------ | ----------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Operations & support** | Support ticket triage (multilingual)      | `enqueue()` + reactive `list()` queues + `needsReview()` + checkpoint routing | [supportTickets.ts](./example/convex/samples/supportTickets.ts) · [React Tab](./example/src/tabs/SupportTicketsTab.tsx)                                 |
| **Understanding text**   | Patient message triage for clinics (CH)   | `LAYA_RESIDENCY=ch` + PII-minimized `state()` + clinician review queue        | [clinicTriage.ts](./example/convex/samples/clinicTriage.ts) · [React Tab](./example/src/tabs/ClinicTriageTab.tsx)                                       |
| **Trust & safety**       | Content moderation                        | `convex-helpers` `.trigger()` + `onDecided` auto-publish / hold / remove      | [contentModeration.ts](./example/convex/samples/contentModeration.ts) · [React Tab](./example/src/tabs/ContentModerationTab.tsx)                        |
| **Sales**                | Lead scoring from free text               | Reactive `top()` score leaderboard + `list()` by `buyingStage`                | [leadScoring.ts](./example/convex/samples/leadScoring.ts) · [React Tab](./example/src/tabs/LeadScoringTab.tsx) · [Vanilla JS](./example/vanilla/app.js) |
| **AI agents**            | Agent tool routing & model-tier selection | Synchronous `laya.decide()` inside a Convex `action`                          | [agentRouter.ts](./example/convex/samples/agentRouter.ts) · [React Tab](./example/src/tabs/AgentRouterTab.tsx) · [Vanilla JS](./example/vanilla/app.js) |

---

## Demo Walkthrough Videos

See `convex-laya` running end-to-end against a live Convex deployment and hosted
Laya Studio (`https://api.laya.studio`) in [`demo-videos/`](./demo-videos/):

### 1. 5-Category React Showcase — [`demo-videos/convex-laya-react-5-demos.webm`](./demo-videos/convex-laya-react-5-demos.webm)

https://github.com/user-attachments/assets/c1d5b44b-5967-48b3-a9b1-8987256a3332

Walks through all 5 official Laya Studio categories in
[`example/`](./example/README.md) with live reactive updates:

1. **Operations & support (Multilingual Intake):** Submits a Spanish API outage
   ticket via `enqueue()`. Behind the scenes, `convex-laya` batches the request
   outside the mutation, automatically routes to the `multilingual` checkpoint,
   validates the response, updates `Selected ticket decision` to `decided`, and
   populates the `technical_help` intent queue (`list()`) and
   `Top Urgent Leaderboard` (`top()`).
2. **Understanding text (Swiss-Only Clinic Triage):** Runs a synchronous
   `One-off CH check` (`residency: "ch"`) and submits a PII-minimized patient
   message (`state(doc)` projects only `{ message }`). The decision persists
   `region: "ch"` provenance and routes uncertain cases to the
   `Clinician Review Queue` (`needsReview()`) for explicit `Mark Reviewed`
   sign-off.
3. **Trust & safety (Automated Content Moderation):** Publishes a post through
   `convex-helpers` `Triggers` (`moderationDecisions.trigger()`). Once Laya
   responds, the `onDecided` internal mutation automatically flips
   `posts.visibility` from `pending` to `published`, `needs_review`, or
   `removed` in the live feed.
4. **Sales (Lead Scoring):** Scores free-text CRM notes into a live `top("fit")`
   leaderboard and filters pipeline stages via
   `list("buyingStage", { label: "ready_to_buy" })`.
5. **AI agents (Synchronous Tool & Tier Router):** Calls `laya.decide()`
   directly inside a Convex `action` (`routeStep`) to choose the tool and model
   tier (`fast`, `reasoning`, or `human_handoff` below `0.6` confidence) and
   streams the telemetry row live to `Live Agent Telemetry`.

### 2. Zero-React Vanilla HTML / CSS / JS Demo — [`demo-videos/convex-laya-vanilla-js-demo.webm`](./demo-videos/convex-laya-vanilla-js-demo.webm)

https://github.com/user-attachments/assets/8c927d74-40ba-4103-a089-edb5b5eeddc9

Demonstrates [`example/vanilla/`](./example/vanilla/README.md) running in plain
browser HTML, CSS, and ES-module JavaScript with **zero React** using
`ConvexClient` from `convex/browser`:

- Submits a lead via `client.mutation(api.samples.leadScoring.upsert, ...)`
  while subscribed reactively to
  `client.onUpdate(api.samples.leadScoring.topLeads, ...)`.
- Executes synchronous `laya.decide()` via
  `client.action(api.samples.agentRouter.routeStep, ...)` and renders the live
  routed JSON (`chosenTool`, `modelTier`, `confidence`, `latencyMs`, `runId`)
  directly into the DOM.

---

## Security & Limits

- **Secrets isolation:** `LAYA_API_KEY` is bound via Convex typed component
  `env` and read only inside actions—never stored in tables or serialized into
  scheduler/workpool arguments.
- **Hardened HTTP:** Fixed to `https://api.laya.studio` with `redirect: "error"`
  on every `fetch()`.
- **Ephemeral inputs:** Pending payloads live in `pendingInputs` and are deleted
  immediately on completion, failure, or `remove()`.
- **Laya Studio limits (enforced pre-flight):** ≤32 questions/request, ≤64
  options/question, ≤64 requests/batch, ≤512 KB body.

---

## Documentation

- [API Reference](./docs/API_REFERENCE.md) — Complete reference for every
  exported method, option, hook, validator, limit, error class, and component
  table.
- [LLM & Agent Guide](./docs/LLM_GUIDE.md) and [`llms.txt`](./llms.txt) —
  Concise copy-pasteable recipes and pitfalls checklist for AI coding assistants
  (shipped in npm).
- [Operator & Security Guide](./docs/OPERATOR_GUIDE.md) — API keys, PII
  minimization, calibrating `minConfidence`, spend controls, revision upgrades,
  and deletion semantics.
- [Examples Guide](./example/README.md) &
  [Vanilla HTML/CSS/JS Demo](./example/vanilla/README.md) — Full walkthrough of
  all 5 Laya Studio category samples and zero-React browser usage.
- [Contributing Guide](./CONTRIBUTING.md) — Local setup, tests, codegen, and PR
  checks.
- [Publishing Guide](./PUBLISHING.md) — Packaging, `publint` / `attw`, and
  release process.
- [Security Policy](./SECURITY.md) — Reporting vulnerabilities and data-handling
  guarantees.

## License

Apache-2.0
