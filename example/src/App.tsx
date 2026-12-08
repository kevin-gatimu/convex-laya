import { useState, type FormEvent } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { useDecision, useReviewQueue } from "convex-laya/react";
import { api } from "../convex/_generated/api.js";
import type { Id } from "../convex/_generated/dataModel.js";

type Department = "billing" | "tech" | "sales";
type Plan = "free" | "pro" | "enterprise";
type Tab = "queues" | "review" | "playground";

interface Preset {
  label: string;
  subject: string;
  body: string;
  plan: Plan;
}

const PRESETS: Preset[] = [
  {
    label: "English — Duplicate charge",
    subject: "Charged twice on invoice #4921",
    body: "Hi team, my card was billed twice today for our monthly Pro plan. Please refund the duplicate charge.",
    plan: "pro",
  },
  {
    label: "Spanish — API outage",
    subject: "Error 503 al autenticar usuarios",
    body: "Desde hace veinte minutos nuestra integracion OAuth devuelve 503 en produccion para todos los clientes.",
    plan: "enterprise",
  },
  {
    label: "Hindi — Enterprise pricing",
    subject: "एंटरप्राइज प्लान और एसएलए की जानकारी",
    body: "हमें 200 सीटों के लिए वार्षिक बिलिंग और कस्टम एसएलए विकल्पों का कोटेशन चाहिए।",
    plan: "free",
  },
  {
    label: "Ambiguous — Low confidence review",
    subject: "Quick question",
    body: "Checking if everything is updated for next month.",
    plan: "free",
  },
];

function SelectedTicketDecision({
  tenantId,
  docId,
}: {
  tenantId: string;
  docId: Id<"tickets">;
}) {
  const decision = useDecision(api.tickets.getDecision, { tenantId, docId });
  return (
    <div className="item">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <strong>Live decision</strong>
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
      {decision.error ? (
        <p className="muted">
          Error ({decision.error.category}): {decision.error.message}
        </p>
      ) : null}
      {decision.answers ? (
        <div className="muted" style={{ marginTop: "0.4rem" }}>
          Dept: <strong>{decision.answers.department.choice}</strong> (conf{" "}
          {decision.answers.department.confidence.toFixed(2)}) · Urgency:{" "}
          <strong>
            {decision.answers.urgency.level ??
              decision.answers.urgency.score.toFixed(2)}
          </strong>{" "}
          · Refund P(yes): {decision.answers.refund.noul.toFixed(2)}
        </div>
      ) : null}
    </div>
  );
}

export default function App() {
  const [tenantId, setTenantId] = useState("acme");
  const [tab, setTab] = useState<Tab>("queues");
  const [department, setDepartment] = useState<Department>("billing");

  const [editingId, setEditingId] = useState<Id<"tickets"> | null>(null);
  const [subject, setSubject] = useState(PRESETS[0].subject);
  const [body, setBody] = useState(PRESETS[0].body);
  const [plan, setPlan] = useState<Plan>(PRESETS[0].plan);
  const [saving, setSaving] = useState(false);

  const [playSubject, setPlaySubject] = useState(PRESETS[1].subject);
  const [playBody, setPlayBody] = useState(PRESETS[1].body);
  const [playPlan, setPlayPlan] = useState<Plan>(PRESETS[1].plan);
  const [playResult, setPlayResult] = useState<unknown>(null);
  const [playBusy, setPlayBusy] = useState(false);
  const [playError, setPlayError] = useState<string | null>(null);

  const createTicket = useMutation(api.tickets.create);
  const updateTicket = useMutation(api.tickets.update);
  const removeTicket = useMutation(api.tickets.remove);
  const tryDecide = useAction(api.tickets.tryDecide);

  const recentTickets = useQuery(api.tickets.listRecent, { tenantId });
  const deptQueue = useQuery(api.tickets.listByDepartment, {
    tenantId,
    department,
    paginationOpts: { numItems: 20, cursor: null },
  });
  const topUrgent = useQuery(api.tickets.topUrgent, { tenantId, limit: 5 });
  const review = useReviewQueue(
    api.tickets.reviewQueue,
    { tenantId },
    { initialNumItems: 10 },
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingId) {
        await updateTicket({ tenantId, docId: editingId, subject, body, plan });
      } else {
        const id = await createTicket({ tenantId, subject, body, plan });
        setEditingId(id);
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleTryDecide(e: FormEvent) {
    e.preventDefault();
    setPlayBusy(true);
    setPlayError(null);
    try {
      const res = await tryDecide({
        tenantId,
        subject: playSubject,
        body: playBody,
        plan: playPlan,
      });
      setPlayResult(res);
    } catch (err) {
      setPlayError(err instanceof Error ? err.message : String(err));
    } finally {
      setPlayBusy(false);
    }
  }

  return (
    <main className="shell">
      <header className="header">
        <div>
          <h1>convex-laya · Support Ticket Triage</h1>
          <p className="subtitle">
            Reactive System 1 classification, calibrated abstention review, and
            one-off <code>decide()</code> playground.
          </p>
        </div>
        <label className="tenant-box">
          <span className="muted">Tenant scope:</span>
          <input
            value={tenantId}
            onChange={(e) => {
              setTenantId(e.target.value);
              setEditingId(null);
            }}
            placeholder="acme"
          />
        </label>
      </header>

      <nav className="tabs">
        <button
          type="button"
          className={`tab ${tab === "queues" ? "active" : ""}`}
          onClick={() => setTab("queues")}
        >
          Auto-Routed Queues
        </button>
        <button
          type="button"
          className={`tab ${tab === "review" ? "active" : ""}`}
          onClick={() => setTab("review")}
        >
          Needs Review ({review.results.length})
        </button>
        <button
          type="button"
          className={`tab ${tab === "playground" ? "active" : ""}`}
          onClick={() => setTab("playground")}
        >
          One-Off decide() Playground
        </button>
      </nav>

      <div className="grid">
        <section className="card stack">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 style={{ margin: 0 }}>
              {editingId ? "Edit Ticket" : "Create Ticket"}
            </h2>
            {editingId ? (
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setEditingId(null);
                  setSubject(PRESETS[0].subject);
                  setBody(PRESETS[0].body);
                  setPlan(PRESETS[0].plan);
                }}
              >
                New
              </button>
            ) : null}
          </div>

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
              placeholder="Customer message body"
              required
            />
            <div className="row" style={{ justifyContent: "space-between" }}>
              <select
                value={plan}
                onChange={(e) => setPlan(e.target.value as Plan)}
              >
                <option value="free">Free plan</option>
                <option value="pro">Pro plan</option>
                <option value="enterprise">Enterprise plan</option>
              </select>
              <button type="submit" className="primary" disabled={saving}>
                {saving
                  ? "Saving..."
                  : editingId
                    ? "Save & Re-evaluate"
                    : "Submit Ticket"}
              </button>
            </div>
          </form>

          {editingId ? (
            <SelectedTicketDecision tenantId={tenantId} docId={editingId} />
          ) : null}

          <div>
            <h3>Recent Tickets ({recentTickets?.length ?? 0})</h3>
            <div className="list">
              {(recentTickets ?? []).map((ticket) => (
                <div key={ticket._id} className="item">
                  <div
                    className="row"
                    style={{ justifyContent: "space-between" }}
                  >
                    <strong>{ticket.subject}</strong>
                    <span className="badge">{ticket.plan}</span>
                  </div>
                  <p className="muted" style={{ margin: "0.35rem 0" }}>
                    {ticket.body}
                  </p>
                  <div className="row">
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        setEditingId(ticket._id);
                        setSubject(ticket.subject);
                        setBody(ticket.body);
                        setPlan(ticket.plan);
                      }}
                    >
                      Inspect / Edit
                    </button>
                    <button
                      type="button"
                      className="danger"
                      onClick={async () => {
                        if (editingId === ticket._id) {
                          setEditingId(null);
                        }
                        await removeTicket({ tenantId, docId: ticket._id });
                      }}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="card stack">
          {tab === "queues" ? (
            <>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <h2 style={{ margin: 0 }}>Auto-Routed Queues</h2>
                <div className="row">
                  {(["billing", "tech", "sales"] as const).map((dept) => (
                    <button
                      key={dept}
                      type="button"
                      className={`tab ${department === dept ? "active" : ""}`}
                      onClick={() => setDepartment(dept)}
                    >
                      {dept}
                    </button>
                  ))}
                </div>
              </div>

              <div className="list">
                {(deptQueue?.page ?? []).length === 0 ? (
                  <p className="muted">
                    No confident auto-routed tickets in "{department}" yet.
                  </p>
                ) : (
                  deptQueue!.page.map((entry) => (
                    <div key={entry.docId} className="item">
                      <div
                        className="row"
                        style={{ justifyContent: "space-between" }}
                      >
                        <strong>{entry.ticket?.subject ?? entry.docId}</strong>
                        <span className="badge ok">
                          {entry.label} · P={entry.value.toFixed(2)} · conf=
                          {entry.answerConfidence.toFixed(2)}
                        </span>
                      </div>
                      {entry.ticket ? (
                        <p className="muted" style={{ marginBottom: 0 }}>
                          {entry.ticket.body}
                        </p>
                      ) : null}
                    </div>
                  ))
                )}
              </div>

              <hr
                style={{
                  border: "none",
                  borderTop: "1px solid #e2e8f0",
                  width: "100%",
                }}
              />

              <h3 style={{ marginBottom: 0 }}>Top Urgent (Score Index)</h3>
              <div className="list">
                {(topUrgent ?? []).length === 0 ? (
                  <p className="muted">No confident urgency scores yet.</p>
                ) : (
                  topUrgent!.map((entry) => (
                    <div key={entry.docId} className="item">
                      <div
                        className="row"
                        style={{ justifyContent: "space-between" }}
                      >
                        <strong>{entry.ticket?.subject ?? entry.docId}</strong>
                        <span className="badge">
                          {entry.label} (score {entry.value.toFixed(2)})
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          ) : null}

          {tab === "review" ? (
            <>
              <h2 style={{ margin: 0 }}>Human Review Queue</h2>
              <p className="muted" style={{ marginTop: 0 }}>
                Abstained and truncated predictions are excluded from{" "}
                <code>list()</code> / <code>top()</code> and routed here with
                their confidence scores and model leanings.
              </p>
              <div className="list">
                {review.results.length === 0 ? (
                  <p className="muted">Review queue is empty.</p>
                ) : (
                  review.results.map((entry) => {
                    const dept = entry.answers?.department;
                    const urgency = entry.answers?.urgency;
                    return (
                      <div key={entry.docId} className="item">
                        <div
                          className="row"
                          style={{ justifyContent: "space-between" }}
                        >
                          <strong>
                            {entry.ticket?.subject ?? entry.docId}
                          </strong>
                          <span className="badge warn">
                            {entry.truncated
                              ? "truncated"
                              : (dept?.abstention ?? entry.status)}
                          </span>
                        </div>
                        {entry.ticket ? (
                          <p className="muted">{entry.ticket.body}</p>
                        ) : null}
                        {dept ? (
                          <div className="muted">
                            Model leaning: <strong>{dept.choice}</strong> ·
                            confidence {dept.confidence.toFixed(3)}
                            {dept.answer_confidence !== undefined
                              ? ` · answer_confidence ${dept.answer_confidence.toFixed(3)}`
                              : ""}
                            {" · "}
                            urgency {urgency?.level ?? "n/a"}
                          </div>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </div>
              {review.status === "CanLoadMore" ? (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => review.loadMore(10)}
                >
                  Load more
                </button>
              ) : null}
            </>
          ) : null}

          {tab === "playground" ? (
            <>
              <h2 style={{ margin: 0 }}>One-Off decide() Playground</h2>
              <p className="muted" style={{ marginTop: 0 }}>
                Calls <code>laya.decide()</code> directly inside a Convex action
                without writing to component tables.
              </p>
              <form className="stack" onSubmit={handleTryDecide}>
                <input
                  value={playSubject}
                  onChange={(e) => setPlaySubject(e.target.value)}
                  placeholder="Subject"
                  required
                />
                <textarea
                  value={playBody}
                  onChange={(e) => setPlayBody(e.target.value)}
                  placeholder="Body"
                  required
                />
                <div
                  className="row"
                  style={{ justifyContent: "space-between" }}
                >
                  <select
                    value={playPlan}
                    onChange={(e) => setPlayPlan(e.target.value as Plan)}
                  >
                    <option value="free">Free plan</option>
                    <option value="pro">Pro plan</option>
                    <option value="enterprise">Enterprise plan</option>
                  </select>
                  <button type="submit" className="primary" disabled={playBusy}>
                    {playBusy ? "Running laya.decide()..." : "Run decide()"}
                  </button>
                </div>
              </form>
              {playError ? <p className="muted">Error: {playError}</p> : null}
              {playResult !== null ? (
                <pre className="json">
                  {JSON.stringify(playResult, null, 2)}
                </pre>
              ) : null}
            </>
          ) : null}
        </section>
      </div>
    </main>
  );
}
