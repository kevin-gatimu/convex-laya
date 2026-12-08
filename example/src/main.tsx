import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import App from "./App.js";
import "./styles.css";

const convexUrl = import.meta.env.VITE_CONVEX_URL as string | undefined;
const convex = convexUrl ? new ConvexReactClient(convexUrl) : null;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {convex ? (
      <ConvexProvider client={convex}>
        <App />
      </ConvexProvider>
    ) : (
      <main className="shell">
        <section className="card">
          <h1>Missing VITE_CONVEX_URL</h1>
          <p>
            Run <code>npx convex dev</code> in the repository root and restart{" "}
            <code>npm run dev:frontend</code> to connect the example UI.
          </p>
        </section>
      </main>
    )}
  </StrictMode>,
);
