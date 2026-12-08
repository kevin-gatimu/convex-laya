# `convex-laya`

Typed, reactive System 1 decisions for [Convex](https://www.convex.dev/) powered
by [Laya Studio](https://laya.studio/).

Declare typed questions (`choice`, `score`, `noul`) over your Convex tables.
When a record is created or updated, `convex-laya` batches inference against
`https://api.laya.studio` outside your mutation transaction, validates every
response, routes uncertain decisions to a human review queue, and serves
reactive indexed queries with zero model calls on read.

> **Status:** Pre-alpha (design & implementation in progress). See
> [Unified Technical Design](./Reasearch/UNIFIED_TECHNICAL_DESIGN.md) and
> [Implementation Plans](./Reasearch/00-INDEX.md).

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

## Samples (1 per Laya Studio Category)

The `example/` app demonstrates **5 flagship Convex samples**—one for each
category on [laya.studio/use-cases](https://laya.studio/use-cases):

| Category                 | Sample                                    | Convex Pattern                                                                                  |
| ------------------------ | ----------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **Operations & support** | Support ticket triage (multilingual)      | `enqueue()` + reactive `list()` queues + `needsReview()` + auto checkpoint routing              |
| **Understanding text**   | Patient message triage for clinics (CH)   | `LAYA_RESIDENCY=ch` (`x-laya-residency: ch`) + PII-minimized `state()` + clinician review queue |
| **Trust & safety**       | Content moderation                        | `convex-helpers` `.trigger()` + `onDecided` auto-publish / hold / remove                        |
| **Sales**                | Lead scoring from free text               | Reactive `top()` score leaderboard + `list()` by `buyingStage`                                  |
| **AI agents**            | Agent tool routing & model-tier selection | Synchronous `laya.decide()` inside a Convex `action`                                            |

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

## Documentation & Roadmap

- [Unified Technical Design](./Reasearch/UNIFIED_TECHNICAL_DESIGN.md)
- [Implementation Plans Index](./Reasearch/00-INDEX.md)
  - [01 — Scaffolding & npm Package Setup](./Reasearch/01-scaffolding-and-npm-package-setup.md)
  - [02 — Transport, Component Env & One-Off Actions](./Reasearch/02-transport-env-and-one-off-actions.md)
  - [03 — Schema & Write Path](./Reasearch/03-schema-and-write-path.md)
  - [04 — Batch Dispatcher, Workpool & Recovery](./Reasearch/04-batch-dispatcher-workpool-and-recovery.md)
  - [05 — Reactive Queries & React Hooks](./Reasearch/05-reactive-queries-and-react-hooks.md)
  - [06 — Example App, Operator Guide & npm Release](./Reasearch/06-example-app-docs-and-npm-release.md)
  - [07 — 5 Laya Studio Category Samples](./Reasearch/07-convex-use-case-samples.md)

## License

Apache-2.0
