# `convex-laya` Guide for LLMs & Coding Agents

Use this guide when generating or modifying code that consumes `convex-laya` in
a Convex application. Every snippet uses exact APIs exported by
`convex-laya@0.1.0-alpha.0`.

---

## Decision Matrix: Async Index vs. One-Off Action

- **Database records (`tickets`, `leads`, `posts`, `patientMessages`):** Use
  `laya.index(tableName, config)` + `enqueue()` / `.trigger()` + reactive
  `get()`, `list()`, `top()`, `needsReview()`. Zero LLM calls happen on query
  reads.
- **Interactive/agent turns needing an immediate routing verdict (`action`):**
  Call `await laya.decide(ctx, { state, questions })` directly inside a Convex
  `action`.

---

## Copy-Pasteable Patterns

### 1. Wire Component in `convex/convex.config.ts`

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

### 2. Define Questions and Index (`convex/decisions.ts`)

```ts
import { Laya, choice, defineQuestions, noul, score } from "convex-laya";
import { components, internal } from "./_generated/api.js";
import type { DataModel } from "./_generated/dataModel.js";

export const ticketQuestions = defineQuestions({
  department: choice("Which team?", {
    billing: "Invoices and refunds",
    tech: "Bugs and outages",
    sales: "Pricing and enterprise",
  }),
  urgency: score("How urgent?", ["low", "medium", "high", "critical"]),
  refund: noul("Is the user requesting a refund?"),
});

export const laya = new Laya<DataModel>(components.laya, {
  maxParallelism: 2,
  maxAttempts: 5,
  maxDailyInputTokens: 500_000,
});

export const ticketDecisions = laya.index("tickets", {
  state: ({ subject, body }) => ({ subject, body }), // minimize PII
  scope: (doc) => doc.tenantId,
  questions: ticketQuestions,
  minConfidence: { "choice:3-5": 0.85, default: 0.6 },
  onDecided: internal.tickets.onDecided,
});
```

### 3. Write Path & Reactive Queries (`convex/tickets.ts`)

```ts
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server.js";
import { ticketDecisions } from "./decisions.js";

export const create = mutation({
  args: { tenantId: v.string(), subject: v.string(), body: v.string() },
  returns: v.id("tickets"),
  handler: async (ctx, args) => {
    const docId = await ctx.db.insert("tickets", args);
    const doc = (await ctx.db.get("tickets", docId))!;
    await ticketDecisions.enqueue(ctx, { docId, doc, scope: args.tenantId });
    return docId;
  },
});

export const byDepartment = query({
  args: {
    tenantId: v.string(),
    department: v.union(
      v.literal("billing"),
      v.literal("tech"),
      v.literal("sales"),
    ),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { tenantId, department, paginationOpts }) => {
    // Choice questions MUST pass { label }
    return await ticketDecisions.list(
      ctx,
      "department",
      { scope: tenantId, label: department },
      paginationOpts,
    );
  },
});

export const topUrgent = query({
  args: { tenantId: v.string() },
  handler: async (ctx, { tenantId }) => {
    // Score / noul questions accept { min?, max? } and reject { label }
    return await ticketDecisions.top(ctx, "urgency", {
      scope: tenantId,
      min: 1.5,
      limit: 10,
    });
  },
});

export const onDecided = internalMutation({
  args: {
    scope: v.string(),
    index: v.string(),
    docId: v.string(),
    answers: v.any(),
    needsReview: v.boolean(),
    truncated: v.boolean(),
    region: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const answers = ticketDecisions.answers(args.answers);
    // answers.department.choice -> "billing" | "tech" | "sales"
    // answers.urgency.score -> number; answers.urgency.level -> "low" | "medium" | "high" | "critical" | undefined
    // answers.refund.noul -> number in [0, 1]
    return null;
  },
});
```

### 4. Automatic Triggers Alternative (`convex-helpers`)

```ts
import {
  customCtx,
  customMutation,
} from "convex-helpers/server/customFunctions";
import { Triggers } from "convex-helpers/server/triggers";
import { mutation as rawMutation } from "./_generated/server.js";
import type { DataModel } from "./_generated/dataModel.js";
import { ticketDecisions } from "./decisions.js";

const triggers = new Triggers<DataModel>();
triggers.register("tickets", ticketDecisions.trigger());
export const mutation = customMutation(rawMutation, customCtx(triggers.wrapDB));
```

### 5. Frontend Usage (React & Vanilla Browser JS)

**React (`convex-laya/react`):**

```tsx
import { useDecision, useReviewQueue } from "convex-laya/react";
import { api } from "../convex/_generated/api";

const decision = useDecision(api.tickets.getDecision, { docId, tenantId });
const review = useReviewQueue(
  api.tickets.reviewQueue,
  { tenantId },
  { initialNumItems: 20 },
);
```

**Vanilla JS (Zero React, `convex/browser`):**

```js
import { ConvexClient } from "convex/browser";
import { api } from "./convex/_generated/api.js";

const client = new ConvexClient(import.meta.env.VITE_CONVEX_URL);
const unsubscribe = client.onUpdate(
  api.tickets.topUrgent,
  { tenantId },
  (rows) => {
    console.log(rows);
  },
);
```

### 6. Offline Testing with `convex-test` & `FakeLayaTransport`

```ts
import { convexTest } from "convex-test";
import { FakeLayaTransport, setLayaTransportOverride } from "convex-laya";
import { register } from "convex-laya/test";
import schema from "./convex/schema";

const t = convexTest(schema, import.meta.glob("./convex/**/*.ts"));
register(t, "laya");

setLayaTransportOverride(
  new FakeLayaTransport({
    predict: async () => ({ data: mockPrediction, region: "ch" }),
    predictBatch: async (reqs) => ({
      data: reqs.map(() => ({ ok: true, data: mockPrediction })),
    }),
  }),
);
```

---

## Common Pitfalls to Avoid

1. **Passing `v.number()` in `convex.config.ts`:** Convex throws
   `InvalidEnvVarDeclaration` on `LAYA_TIMEOUT_MS` if it is not
   `v.optional(v.string())`.
2. **Expecting `list()` / `top()` to return low-confidence items:** Abstained,
   unevaluated-gated, and truncated-gated items are excluded from `answerIndex`
   by design. Query `needsReview()` instead.
3. **Treating `noul` as boolean:** `.noul` is a probability float in `[0, 1]`.
   Compare against a threshold (e.g., `answers.refund.noul >= 0.7`).
4. **Passing `{ label }` to `score` / `noul` filters (or omitting `{ label }` on
   `choice`):** Rejected both at compile time (`QuestionFilter`) and runtime.
5. **Passing `onDecided` without explicit type annotation in the same file:**
   Annotate
   `export const idx: LayaIndex<DataModel, "table", typeof qs> = laya.index(...)`
   when referencing `internal.<sameFile>.onDecided` in the same module so
   `convex codegen` avoids TS7022 circular inference.
6. **Passing `MutationCtx` to read methods or `QueryCtx` to write methods:**
   `get`, `getMany`, `list`, `top`, `needsReview` require `RunQueryCtx`;
   `enqueue`, `retry`, `remove`, `pruneStaleRevisions` require `RunMutationCtx`.
7. **Forgetting `scope` on reads:** If your index defines
   `scope: (doc) => doc.tenantId`, pass `{ scope: tenantId }` consistently to
   `get()`, `getMany()`, `list()`, `top()`, `needsReview()`, and `remove()`.
