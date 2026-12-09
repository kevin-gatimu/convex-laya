# Vanilla HTML / CSS / JS Example (Zero React)

Demonstrates `convex-laya` from plain browser HTML, CSS, and ES-module
JavaScript using `ConvexClient` from `convex/browser` with **no React
dependency**.

## Demo Video

Watch the walkthrough
([download `.webm`](../../demo-videos/convex-laya-vanilla-js-demo.webm)):

https://github.com/user-attachments/assets/8c927d74-40ba-4103-a089-edb5b5eeddc9

Shows connecting to Convex via `ConvexClient`, submitting a lead (`upsert`),
subscribing to `topLeads` via `client.onUpdate`, and running synchronous
`laya.decide()` via `client.action(api.samples.agentRouter.routeStep, ...)`.

## Running locally

1. Ensure the Convex dev backend and component codegen are running from the repo
   root:

   ```sh
   npx convex dev
   ```

2. Ensure your deployment has `LAYA_API_KEY` set:

   ```sh
   npx convex env set LAYA_API_KEY lsk_live_...
   ```

3. Start the vanilla Vite server in another terminal:

   ```sh
   npm run dev:vanilla
   ```

## What it demonstrates

- **Live reactive leaderboard (`client.onUpdate`)**: Subscribes to
  `api.samples.leadScoring.topLeads` without polling or React hooks,
  automatically updating the DOM when new scored leads arrive.
- **Mutations (`client.mutation`)**: Calls `api.samples.leadScoring.upsert` and
  `api.samples.leadScoring.remove`.
- **Synchronous actions (`client.action`)**: Calls
  `api.samples.agentRouter.routeStep` to execute `laya.decide()` and display the
  chosen tool, model tier, confidence, and latency.
