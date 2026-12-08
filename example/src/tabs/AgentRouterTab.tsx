import { useState, type FormEvent } from "react";
import { useAction, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api.js";

const PROMPTS = [
  "Where is the PDF export for my August invoice?",
  "Our webhook retries keep returning 422 after upgrading schema v3—how do I inspect the dead-letter batch?",
  "Hello!",
];

export default function AgentRouterTab() {
  const [sessionId, setSessionId] = useState("session_demo");
  const [userMessage, setUserMessage] = useState(PROMPTS[0]);
  const [running, setRunning] = useState(false);
  const [latest, setLatest] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);

  const routeStep = useAction(api.samples.agentRouter.routeStep);
  const runs = useQuery(api.samples.agentRouter.listRuns, { sessionId });

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setRunning(true);
    setError(null);
    try {
      const res = await routeStep({ sessionId, userMessage });
      setLatest(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="grid">
      <section className="card stack">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>AI Agents · Tool & Tier Router</h2>
          <input
            value={sessionId}
            onChange={(e) => setSessionId(e.target.value)}
            placeholder="sessionId"
          />
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          Synchronous <code>laya.decide()</code> inside a Convex{" "}
          <code>action</code> picks <code>fast</code> vs <code>reasoning</code>{" "}
          tier (or <code>human_handoff</code> below 0.6 confidence) before any
          LLM call.
        </p>

        <div className="presets">
          {PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              className="secondary"
              onClick={() => setUserMessage(prompt)}
            >
              {prompt.slice(0, 32)}...
            </button>
          ))}
        </div>

        <form className="stack" onSubmit={handleSubmit}>
          <textarea
            value={userMessage}
            onChange={(e) => setUserMessage(e.target.value)}
            placeholder="User message to route..."
            required
          />
          <button type="submit" className="primary" disabled={running}>
            {running ? "Routing..." : "Route Step (laya.decide)"}
          </button>
        </form>

        {error ? <p className="muted">Error: {error}</p> : null}
        {latest ? (
          <pre className="json">{JSON.stringify(latest, null, 2)}</pre>
        ) : null}
      </section>

      <section className="card stack">
        <h3 style={{ margin: 0 }}>
          Live Agent Telemetry ({runs?.length ?? 0})
        </h3>
        <div className="list">
          {(runs ?? []).length === 0 ? (
            <p className="muted">No routing steps recorded yet.</p>
          ) : (
            runs!.map((run) => (
              <div key={run._id} className="item">
                <div
                  className="row"
                  style={{ justifyContent: "space-between" }}
                >
                  <strong>
                    {run.chosenTool} · {run.modelTier}
                  </strong>
                  <span className="badge">
                    conf={run.confidence.toFixed(2)} · {run.latencyMs}ms
                  </span>
                </div>
                <p className="muted" style={{ marginBottom: 0 }}>
                  {run.userMessage}
                </p>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
