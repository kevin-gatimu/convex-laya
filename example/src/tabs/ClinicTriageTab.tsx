import { useState, type FormEvent } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { useDecision, useReviewQueue } from "convex-laya/react";
import { api } from "../../convex/_generated/api.js";
import type { Id } from "../../convex/_generated/dataModel.js";

type Channel = "portal" | "sms" | "email";

function ClinicDecisionCard({
  clinicId,
  docId,
}: {
  clinicId: string;
  docId: Id<"patientMessages">;
}) {
  const decision = useDecision(api.samples.clinicTriage.getDecision, {
    clinicId,
    docId,
  });
  return (
    <div className="item">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <strong>Live clinic triage</strong>
        <span className="badge">
          {decision.status}
          {decision.data?.region ? ` · region=${decision.data.region}` : ""}
        </span>
      </div>
      {decision.answers ? (
        <div className="muted" style={{ marginTop: "0.35rem" }}>
          Desk: <strong>{decision.answers.department.choice}</strong> · Urgency:{" "}
          <strong>
            {decision.answers.urgency.level ??
              decision.answers.urgency.score.toFixed(2)}
          </strong>{" "}
          · Clinician P(yes): {decision.answers.needsClinician.noul.toFixed(2)}
        </div>
      ) : null}
    </div>
  );
}

export default function ClinicTriageTab() {
  const [clinicId, setClinicId] = useState("zurich-clinic");
  const [message, setMessage] = useState(
    "Tightness in my chest when climbing stairs since this morning, mild dizziness.",
  );
  const [channel, setChannel] = useState<Channel>("portal");
  const [clinicianId, setClinicianId] = useState("dr-muller");
  const [selectedId, setSelectedId] = useState<Id<"patientMessages"> | null>(
    null,
  );
  const [chResult, setChResult] = useState<unknown>(null);

  const submitMsg = useMutation(api.samples.clinicTriage.submit);
  const markReviewed = useMutation(api.samples.clinicTriage.markReviewed);
  const triageOneOff = useAction(api.samples.clinicTriage.triageOneOff);

  const recent = useQuery(api.samples.clinicTriage.listRecent, { clinicId });
  const review = useReviewQueue(
    api.samples.clinicTriage.reviewQueue,
    { clinicId },
    { initialNumItems: 10 },
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const id = await submitMsg({ clinicId, message, channel });
    setSelectedId(id);
  }

  return (
    <div className="grid">
      <section className="card stack">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ margin: 0 }}>Understanding Text · Clinics (CH)</h2>
          <input
            value={clinicId}
            onChange={(e) => {
              setClinicId(e.target.value);
              setSelectedId(null);
            }}
            placeholder="clinicId"
          />
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          Sends only <code>{"{ message }"}</code> in <code>state(doc)</code> (no
          patient identifiers) and routes with <code>LAYA_RESIDENCY=ch</code> (
          <code>x-laya-residency: ch</code>).
        </p>

        <form className="stack" onSubmit={handleSubmit}>
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Patient symptom note (redacted)"
            required
          />
          <div className="row" style={{ justifyContent: "space-between" }}>
            <select
              value={channel}
              onChange={(e) => setChannel(e.target.value as Channel)}
            >
              <option value="portal">Patient Portal</option>
              <option value="sms">SMS</option>
              <option value="email">Email</option>
            </select>
            <div className="row">
              <button
                type="button"
                className="secondary"
                onClick={async () => {
                  const res = await triageOneOff({ clinicId, message });
                  setChResult(res);
                }}
              >
                One-off CH check
              </button>
              <button type="submit" className="primary">
                Submit Message
              </button>
            </div>
          </div>
        </form>

        {selectedId ? (
          <ClinicDecisionCard clinicId={clinicId} docId={selectedId} />
        ) : null}

        {chResult ? (
          <pre className="json">{JSON.stringify(chResult, null, 2)}</pre>
        ) : null}

        <div className="list">
          {(recent ?? []).slice(0, 5).map((doc) => (
            <div key={doc._id} className="item">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span className="badge">{doc.channel}</span>
                {doc.reviewedBy ? (
                  <span className="badge ok">
                    Signed off by {doc.reviewedBy}
                  </span>
                ) : (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setSelectedId(doc._id)}
                  >
                    Inspect
                  </button>
                )}
              </div>
              <p className="muted" style={{ marginBottom: 0 }}>
                {doc.message}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section className="card stack">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h3 style={{ margin: 0 }}>
            Clinician Review Queue ({review.results.length})
          </h3>
          <input
            value={clinicianId}
            onChange={(e) => setClinicianId(e.target.value)}
            placeholder="clinicianId"
          />
        </div>
        <div className="list">
          {review.results.length === 0 ? (
            <p className="muted">No messages awaiting clinician sign-off.</p>
          ) : (
            review.results.map((entry) => (
              <div key={entry.docId} className="item">
                <div
                  className="row"
                  style={{ justifyContent: "space-between" }}
                >
                  <strong>{entry.messageDoc?.channel ?? "message"}</strong>
                  <button
                    type="button"
                    className="primary"
                    onClick={() =>
                      markReviewed({
                        clinicId,
                        docId: entry.docId,
                        clinicianId,
                      })
                    }
                  >
                    Mark Reviewed
                  </button>
                </div>
                <p className="muted">{entry.messageDoc?.message}</p>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
