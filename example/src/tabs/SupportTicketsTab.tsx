import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import { useDecision, useReviewQueue } from "convex-laya/react";
import { api } from "../../convex/_generated/api.js";
import type { Id } from "../../convex/_generated/dataModel.js";

type Intent =
  "refund" | "technical_help" | "cancellation" | "billing" | "other";
type Plan = "free" | "pro" | "enterprise";

const PRESETS: Array<{
  label: string;
  subject: string;
  body: string;
  plan: Plan;
}> = [
  {
    label: "English — Refund",
    subject: "Duplicate charge on invoice #4921",
    body: "My card was charged twice today for our Pro plan. Please refund the extra charge.",
    plan: "pro",
  },
  {
    label: "Spanish — API Outage",
    subject: "Error 503 al autenticar usuarios",
    body: "Desde hace veinte minutos nuestra integracion OAuth devuelve 503 en produccion.",
    plan: "enterprise",
  },
  {
    label: "Hindi — Cancellation",
    subject: "सदस्यता रद्द करने का अनुरोध",
    body: "कृपया इस महीने के अंत में हमारी वार्षिक सदस्यता रद्द कर दें क्योंकि हम टीम छोटा कर रहे हैं।",
    plan: "pro",
  },
  {
    label: "Ambiguous — Review",
    subject: "Quick note",
    body: "Checking on last week's message.",
    plan: "free",
  },
];

function TicketDecisionStatus({
  tenantId,
  docId,
}: {
  tenantId: string;
  docId: Id<"tickets">;
}) {
  const decision = useDecision(api.samples.supportTickets.getDecision, {
    tenantId,
    docId,
  });
  return (
    <div className="item">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <strong>Selected ticket decision</strong>
        <span
          className={`badge ${
            decision.needsReview
              ? "warn"
              : decision.status === "decided"
                ? "ok"
                : ""
          }`}
        >
          {decision.status}
          {decision.needsReview ? " · needs review" : ""}
        </span>
      </div>
      {decision.data?.checkpoint ? (
        <div className="muted">Checkpoint: {decision.data.checkpoint}</div>
      ) : null}
      {decision.answers ? (
        <div className="muted" style={{ marginTop: "0.35rem" }}>
          Intent: <strong>{decision.answers.intent.choice}</strong> · Urgency:{" "}
          <strong>
            {decision.answers.urgency.level ??
              decision.answers.urgency.score.toFixed(2)}
          </strong>{" "}
          · Frustration:{" "}
          <strong>
            {decision.answers.frustration.level ??
              decision.answers.frustration.score.toFixed(2)}
          </strong>{" "}
          · Churn P(yes): {decision.answers.churnRisk.noul.toFixed(2)}
        </div>
      ) : null}
    </div>
  );
}

export default function SupportTicketsTab() {
  const [tenantId, setTenantId] = useState("acme");
  const [intent, setIntent] = useState<Intent>("refund");
  const [selectedId, setSelectedId] = useState<Id<"tickets"> | null>(null);
  const [subject, setSubject] = useState(PRESETS[0].subject);
  const [body, setBody] = useState(PRESETS[0].body);
  const [plan, setPlan] = useState<Plan>(PRESETS[0].plan);
  const [saving, setSaving] = useState(false);

  const createTicket = useMutation(api.samples.supportTickets.create);
  const removeTicket = useMutation(api.samples.supportTickets.remove);

  const recent = useQuery(api.samples.supportTickets.listRecent, { tenantId });
  const byIntent = useQuery(api.samples.supportTickets.listByIntent, {
    tenantId,
    intent,
    paginationOpts: { numItems: 20, cursor: null },
  });
  const topUrgent = useQuery(api.samples.supportTickets.topUrgent, {
    tenantId,
    limit: 5,
  });
  const review = useReviewQueue(
    api.samples.supportTickets.reviewQueue,
    { tenantId },
    { initialNumItems: 10 },
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const id = await createTicket({ tenantId, subject, body, plan });
      setSelectedId(id);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid">
      <section className="card stack">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>Operations & Support</h2>
          <input
            value={tenantId}
            onChange={(e) => {
              setTenantId(e.target.value);
              setSelectedId(null);
            }}
            placeholder="tenantId"
          />
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          Transactional <code>enqueue()</code>, multilingual routing, reactive{" "}
          <code>list()</code> queues, and <code>needsReview()</code>.
        </p>

        <div className="presets">
          {PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              className="secondary"
              onClick={() => {
                setSubject(preset.subject);
                setBody(preset.body);
                setPlan(preset.plan);
              }}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <form className="stack" onSubmit={handleSubmit}>
          <input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Ticket subject"
            required
          />
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Customer message"
            required
          />
          <div className="row" style={{ justifyContent: "space-between" }}>
            <select
              value={plan}
              onChange={(e) => setPlan(e.target.value as Plan)}
            >
              <option value="free">Free</option>
              <option value="pro">Pro</option>
              <option value="enterprise">Enterprise</option>
            </select>
            <button type="submit" className="primary" disabled={saving}>
              {saving ? "Enqueuing..." : "Create & Classify"}
            </button>
          </div>
        </form>

        {selectedId ? (
          <TicketDecisionStatus tenantId={tenantId} docId={selectedId} />
        ) : null}

        <div className="list">
          {(recent ?? []).slice(0, 5).map((doc) => (
            <div key={doc._id} className="item">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <strong>{doc.subject}</strong>
                <div className="row">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setSelectedId(doc._id)}
                  >
                    Inspect
                  </button>
                  <button
                    type="button"
                    className="danger"
                    onClick={async () => {
                      if (selectedId === doc._id) setSelectedId(null);
                      await removeTicket({ tenantId, docId: doc._id });
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="card stack">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h3 style={{ margin: 0 }}>Intent Queues</h3>
          <div className="presets">
            {(
              [
                "refund",
                "technical_help",
                "cancellation",
                "billing",
                "other",
              ] as const
            ).map((opt) => (
              <button
                key={opt}
                type="button"
                className={`tab ${intent === opt ? "active" : ""}`}
                onClick={() => setIntent(opt)}
              >
                {opt}
              </button>
            ))}
          </div>
        </div>

        <div className="list">
          {(byIntent?.page ?? []).length === 0 ? (
            <p className="muted">No auto-routed "{intent}" tickets yet.</p>
          ) : (
            byIntent!.page.map((entry) => (
              <div key={entry.docId} className="item">
                <div
                  className="row"
                  style={{ justifyContent: "space-between" }}
                >
                  <strong>{entry.ticket?.subject ?? entry.docId}</strong>
                  <span className="badge ok">
                    {entry.label} · P={entry.value.toFixed(2)}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>

        <h3 style={{ marginBottom: 0 }}>Top Urgent Leaderboard</h3>
        <div className="list">
          {(topUrgent ?? []).map((entry) => (
            <div key={entry.docId} className="item">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <strong>{entry.ticket?.subject ?? entry.docId}</strong>
                <span className="badge">
                  {entry.label} ({entry.value.toFixed(2)})
                </span>
              </div>
            </div>
          ))}
        </div>

        <h3 style={{ marginBottom: 0 }}>
          Needs Review ({review.results.length})
        </h3>
        <div className="list">
          {review.results.map((entry) => (
            <div key={entry.docId} className="item">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <strong>{entry.ticket?.subject ?? entry.docId}</strong>
                <span className="badge warn">
                  {entry.truncated ? "truncated" : "abstained"}
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
