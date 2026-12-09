# `convex-laya` Example Applications

This directory contains runnable examples consuming the local `convex-laya`
Convex component:

1. **5-Category React Showcase (`example/src/`)** — A Vite + React app with 5
   tabs implementing one flagship Convex pattern for each official Laya Studio
   category.
2. **Zero-React Vanilla HTML / CSS / JS App (`example/vanilla/`)** — A plain DOM
   browser app powered by `ConvexClient` from `convex/browser` with zero React
   or framework dependencies.

Both frontends share the same Convex backend in [`example/convex/`](./convex/).

## Demo Videos

Watch both apps running end-to-end against a live Convex deployment and Laya
Studio:

### 5-Category React Showcase ([download `.webm`](../demo-videos/convex-laya-react-5-demos.webm))

https://github.com/user-attachments/assets/c1d5b44b-5967-48b3-a9b1-8987256a3332

Demonstrates transactional `enqueue()`, automatic `english`/`multilingual`
checkpoint routing, Swiss residency (`region: "ch"`) + clinician sign-off,
`convex-helpers` `Triggers` + `onDecided` moderation, lead scoring (`top()` +
`list()`), and synchronous `laya.decide()` agent routing.

### Zero-React Vanilla HTML / CSS / JS Demo ([download `.webm`](../demo-videos/convex-laya-vanilla-js-demo.webm))

https://github.com/user-attachments/assets/8c927d74-40ba-4103-a089-edb5b5eeddc9

Demonstrates `ConvexClient` (`onUpdate`, `mutation`, `action`) driving live lead
scoring and synchronous agent routing with zero React dependencies.

---

## Setup & Running Locally

Run all commands from the **repository root**:

1. **Install dependencies and build `convex-laya`:**

   ```sh
   npm install
   npm run build
   ```

2. **Start Convex dev (regenerates component + app bindings):**

   ```sh
   npx convex dev
   ```

3. **Set environment variables on your Convex deployment** (Convex functions do
   not read `.env.local`):

   ```sh
   npx convex env set LAYA_API_KEY lsk_live_...

   # Optional: isolate question/index revisions cleanly
   npx convex env set LAYA_BACKEND_REVISION v1

   # Optional: enforce Swiss-only GPU processing (enable Swiss-only in Laya Studio Settings first)
   npx convex env set LAYA_RESIDENCY ch

   # Optional: override upstream request timeout in milliseconds (string)
   npx convex env set LAYA_TIMEOUT_MS 30000
   ```

4. **Start either frontend in a second terminal:**

   - **5-Tab React App:**
     ```sh
     npm run dev:frontend
     ```
   - **Vanilla HTML/CSS/JS App (Zero React):**
     ```sh
     npm run dev:vanilla
     ```

---

## Backend Architecture (`example/convex/`)

- [`convex/convex.config.ts`](./convex/convex.config.ts) — Binds `LAYA_API_KEY`,
  `LAYA_BACKEND_REVISION`, `LAYA_RESIDENCY`, and `LAYA_TIMEOUT_MS` to
  `convex-laya/convex.config.js`.
- [`convex/schema.ts`](./convex/schema.ts) — Defines the 5 sample tables
  (`tickets`, `patientMessages`, `posts`, `leads`, `agentRuns`).
- [`convex/decisions.ts`](./convex/decisions.ts) — Creates the shared
  `Laya<DataModel>` client (`maxParallelism: 2`,
  `maxDailyInputTokens: 500_000`), `requireScope()`, and the standalone
  support-ticket index.
- [`convex/tickets.ts`](./convex/tickets.ts) — Standalone support-ticket triage
  CRUD + reactive queries + one-off `tryDecide` action.
- [`convex/samples/`](./convex/samples/) — Self-contained modules for each of
  the 5 Laya Studio categories below.

> **Security note:** Every public query, mutation, and action calls
> `requireScope()` before touching any database row or Laya index. Production
> apps should pair `requireScope()` with `ctx.auth.getUserIdentity()` to enforce
> user-to-tenant membership.

---

## The 5 Laya Studio Category Samples

### 1. Operations & Support — Multilingual Support Ticket Triage

- **Backend:**
  [`convex/samples/supportTickets.ts`](./convex/samples/supportTickets.ts)
- **Frontend:**
  [`src/tabs/SupportTicketsTab.tsx`](./src/tabs/SupportTicketsTab.tsx)
- **Table:** `tickets` (`tenantId`, `subject`, `body`, `plan`, `createdAt`,
  index `by_tenant`)
- **Questions:**
  - `intent` (`choice`):
    `refund | technical_help | cancellation | billing | other`
  - `urgency` (`score`): `["routine", "soon", "urgent", "blocking"]`
  - `frustration` (`score`): `["calm", "concerned", "annoyed", "very angry"]`
  - `churnRisk` (`noul`): whether the customer threatens to cancel or leave
- **Gating:** `minConfidence: { "choice:3-5": 0.8, default: 0.6 }`,
  `reviewOnTruncated: true`, `reviewOnUnevaluated: true`
- **Convex functions:**
  - `create` (`mutation`) — inserts ticket and atomically calls
    `supportTicketDecisions.enqueue()`
  - `remove` (`mutation`) — deletes ticket and calls
    `supportTicketDecisions.remove()`
  - `listRecent` (`query`), `getDecision` (`query` → `decision.checkpoint`
    provenance)
  - `listByIntent` (`query` → `supportTicketDecisions.list` paginated by intent
    label)
  - `topUrgent` (`query` → `supportTicketDecisions.top` over `urgency`)
  - `reviewQueue` (`query` → `supportTicketDecisions.needsReview` hooked up to
    `useReviewQueue`)
- **Try in UI:** Use the English, Spanish, and Hindi presets to observe
  automatic multilingual checkpoint routing (`decision.checkpoint`), or submit
  the ambiguous preset to see it held back in **Needs Review**.

---

### 2. Understanding Text — Patient Message Triage for Clinics (Swiss-Only)

- **Backend:**
  [`convex/samples/clinicTriage.ts`](./convex/samples/clinicTriage.ts)
- **Frontend:** [`src/tabs/ClinicTriageTab.tsx`](./src/tabs/ClinicTriageTab.tsx)
- **Table:** `patientMessages` (`clinicId`, `message`, `channel`, `reviewedBy?`,
  `reviewedAt?`, `createdAt`, index `by_clinic`)
- **Questions:**
  - `department` (`choice`): `general | cardiology | pediatrics | admin`
  - `urgency` (`score`): `["routine", "same_week", "same_day", "emergency"]`
  - `needsClinician` (`noul`): whether a licensed clinician is needed instead of
    admin staff
- **PII & Residency Pattern:**
  - `state: ({ message }) => ({ message })` sends **only** the sanitized
    text—never `clinicId`, `channel`, or record IDs.
  - Configured with
    `minConfidence: { "choice:3-5": 0.85, noul: 0.8, default: 0.75 }` so
    uncertain cases queue for human clinician sign-off.
  - `triageOneOff` explicitly passes `residency: "ch"` (`x-laya-residency: ch`),
    while background queue batches honor `LAYA_RESIDENCY=ch` and persist
    `region: "ch"` on each decision.
- **Convex functions:** `submit`, `markReviewed`, `listRecent`, `getDecision`,
  `reviewQueue`, `triageOneOff`.

---

### 3. Trust & Safety — Automated Content Moderation

- **Backend:**
  [`convex/samples/contentModeration.ts`](./convex/samples/contentModeration.ts)
- **Frontend:**
  [`src/tabs/ContentModerationTab.tsx`](./src/tabs/ContentModerationTab.tsx)
- **Table:** `posts` (`workspaceId`, `authorId`, `body`,
  `visibility: "pending" | "published" | "needs_review" | "removed"`,
  `createdAt`, indexes `by_workspace`, `by_workspace_visibility`)
- **Questions:**
  - `toxicity` (`score`): `["clean", "mild", "toxic", "severe"]`
  - `harassment` (`noul`), `threats` (`noul`), `spam` (`noul`)
- **Trigger & Callback Pattern:**
  - Registers `moderationDecisions.trigger()` on `"posts"` via `convex-helpers`
    `Triggers`. Inserts and deletes automatically enqueue or remove Laya
    decisions without calling `enqueue()` manually in handler logic.
  - `onDecided` internal mutation decodes `args.answers` with
    `augmentScoreLevels` and atomically sets `visibility`:
    - `needsReview === true` → `"needs_review"`
    - `toxicity.score >= 2.0 || threats.noul >= 0.7 || harassment.noul >= 0.7 || spam.noul >= 0.8`
      → `"removed"`
    - Otherwise → `"published"`
- **Convex functions:** `createPost`, `deletePost`, `onDecided`
  (`internalMutation`), `listFeed`, `reviewQueue`.

---

### 4. Sales — Lead Scoring Leaderboard & Pipeline Filter

- **Backend:**
  [`convex/samples/leadScoring.ts`](./convex/samples/leadScoring.ts)
- **Frontend:** [`src/tabs/LeadScoringTab.tsx`](./src/tabs/LeadScoringTab.tsx)
  and [`vanilla/app.js`](./vanilla/app.js)
- **Table:** `leads` (`orgId`, `company`, `notes`, `source`, `createdAt`, index
  `by_org`)
- **Questions:**
  - `fit` (`score`): `["poor", "weak", "good", "ideal"]`
  - `buyingStage` (`choice`): `awareness | research | evaluating | ready_to_buy`
  - `persona` (`choice`): `executive | engineer | operator | student | other`
- **Convex Pattern:**
  - `topLeads` calls
    `leadDecisions.top(ctx, "fit", { scope, order: "desc", limit: 25 })` for a
    zero-polling sales leaderboard.
  - `byStage` calls
    `leadDecisions.list(ctx, "buyingStage", { scope, label: buyingStage }, paginationOpts)`
    to segment leads by buying stage.
- **Convex functions:** `upsert`, `remove`, `topLeads`, `byStage`.

---

### 5. AI Agents — Synchronous Tool Routing & Model-Tier Selection

- **Backend:**
  [`convex/samples/agentRouter.ts`](./convex/samples/agentRouter.ts)
- **Frontend:** [`src/tabs/AgentRouterTab.tsx`](./src/tabs/AgentRouterTab.tsx)
  and [`vanilla/app.js`](./vanilla/app.js)
- **Table:** `agentRuns` (`sessionId`, `userMessage`, `chosenTool`, `modelTier`,
  `confidence`, `latencyMs`, `createdAt`, index `by_session`)
- **Questions:**
  - `difficulty` (`score`): `["trivial", "standard", "complex", "expert"]`
  - `domain` (`choice`):
    `docs_lookup | billing_action | code_debug | general_chat`
  - `tool` (`choice`):
    `search_kb | get_invoice | run_diagnostics | reply_directly`
- **Convex Pattern:**
  - `routeStep` (`action`) calls
    `await laya.decide(ctx, { state: userMessage, questions: agentQuestions })`
    directly in real time before calling an external tool or frontier LLM.
  - Computes
    `minStepConfidence = Math.min(tool.confidence, difficulty.confidence)`:
    - `< 0.6` → `"human_handoff"` (`chosenTool: "escalate_human"`)
    - `difficulty.score < 1.5` → `"fast"`
    - `>= 1.5` → `"reasoning"`
  - Persists telemetry via `internal.samples.agentRouter.logRun` so `listRuns`
    streams routing decisions live.

---

## Automated Verification

All 5 category samples are verified offline with `FakeLayaTransport` and
`convex-test` in
[`tests/component/samples.test.ts`](../tests/component/samples.test.ts), and
both Vite frontends are build-checked:

```sh
npm test
npm run typecheck
npx vite build example
npx vite build example/vanilla
```
