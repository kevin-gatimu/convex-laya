import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api.js";

type LeadSource = "web_form" | "demo_request" | "crm_note";
type BuyingStage = "awareness" | "research" | "evaluating" | "ready_to_buy";

export default function LeadScoringTab() {
  const [orgId, setOrgId] = useState("revops");
  const [company, setCompany] = useState("Northstar Logistics");
  const [notes, setNotes] = useState(
    "VP Engineering wants SSO + SOC2 contract pricing this week for 180 seats.",
  );
  const [source, setSource] = useState<LeadSource>("demo_request");
  const [stage, setStage] = useState<BuyingStage>("ready_to_buy");

  const upsertLead = useMutation(api.samples.leadScoring.upsert);
  const removeLead = useMutation(api.samples.leadScoring.remove);

  const leaderboard = useQuery(api.samples.leadScoring.topLeads, {
    orgId,
    limit: 25,
  });
  const byStage = useQuery(api.samples.leadScoring.byStage, {
    orgId,
    buyingStage: stage,
    paginationOpts: { numItems: 20, cursor: null },
  });

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    await upsertLead({ orgId, company, notes, source });
  }

  return (
    <div className="grid">
      <section className="card stack">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>Sales · Lead Scoring</h2>
          <input
            value={orgId}
            onChange={(e) => setOrgId(e.target.value)}
            placeholder="orgId"
          />
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          Scores free-text CRM notes into a live zero-polling <code>top()</code>{" "}
          leaderboard and <code>list()</code> stage filter.
        </p>

        <form className="stack" onSubmit={handleSubmit}>
          <input
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            placeholder="Company name"
            required
          />
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Call notes or inbound form text"
            required
          />
          <div className="row" style={{ justifyContent: "space-between" }}>
            <select
              value={source}
              onChange={(e) => setSource(e.target.value as LeadSource)}
            >
              <option value="demo_request">Demo request</option>
              <option value="web_form">Web form</option>
              <option value="crm_note">CRM note</option>
            </select>
            <button type="submit" className="primary">
              Score Lead
            </button>
          </div>
        </form>
      </section>

      <section className="card stack">
        <h3 style={{ margin: 0 }}>Top Fit Leaderboard</h3>
        <div className="list">
          {(leaderboard ?? []).length === 0 ? (
            <p className="muted">No scored leads yet.</p>
          ) : (
            leaderboard!.map((entry) => (
              <div key={entry.docId} className="item">
                <div
                  className="row"
                  style={{ justifyContent: "space-between" }}
                >
                  <strong>{entry.lead?.company ?? entry.docId}</strong>
                  <div className="row">
                    <span className="badge ok">
                      {entry.label} ({entry.value.toFixed(2)})
                    </span>
                    <button
                      type="button"
                      className="danger"
                      onClick={() => removeLead({ orgId, docId: entry.docId })}
                    >
                      Remove
                    </button>
                  </div>
                </div>
                {entry.lead ? (
                  <p className="muted" style={{ marginBottom: 0 }}>
                    {entry.lead.notes}
                  </p>
                ) : null}
              </div>
            ))
          )}
        </div>

        <div className="row" style={{ justifyContent: "space-between" }}>
          <h3 style={{ margin: 0 }}>Filter by Buying Stage</h3>
          <div className="presets">
            {(
              ["awareness", "research", "evaluating", "ready_to_buy"] as const
            ).map((opt) => (
              <button
                key={opt}
                type="button"
                className={`tab ${stage === opt ? "active" : ""}`}
                onClick={() => setStage(opt)}
              >
                {opt}
              </button>
            ))}
          </div>
        </div>
        <div className="list">
          {(byStage?.page ?? []).map((entry) => (
            <div key={entry.docId} className="item">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <strong>{entry.lead?.company ?? entry.docId}</strong>
                <span className="badge">
                  {entry.label} · P={entry.value.toFixed(2)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
