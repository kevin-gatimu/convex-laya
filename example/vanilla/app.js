import { ConvexClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";

const urlInput = document.getElementById("convex-url");
const connectBtn = document.getElementById("connect-btn");
const statusBanner = document.getElementById("status-banner");
const orgInput = document.getElementById("org-id");
const sessionInput = document.getElementById("session-id");
const leadForm = document.getElementById("lead-form");
const leadCompany = document.getElementById("lead-company");
const leadNotes = document.getElementById("lead-notes");
const leadSource = document.getElementById("lead-source");
const leaderboardEl = document.getElementById("leaderboard");
const routerForm = document.getElementById("router-form");
const routerMessage = document.getElementById("router-message");
const routerOutput = document.getElementById("router-output");

let client = null;
let unsubscribeLeads = null;

function setBanner(message) {
  if (!message) {
    statusBanner.hidden = true;
    statusBanner.textContent = "";
    return;
  }
  statusBanner.hidden = false;
  statusBanner.textContent = message;
}

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderLeaderboard(entries) {
  if (!entries || entries.length === 0) {
    leaderboardEl.innerHTML = `<p class="muted">No scored leads yet.</p>`;
    return;
  }
  leaderboardEl.innerHTML = "";
  for (const entry of entries) {
    const item = document.createElement("div");
    item.className = "item";
    const company = entry.lead?.company ?? entry.docId;
    const notes = entry.lead?.notes ?? "";
    item.innerHTML = `
      <div class="row">
        <strong>${escapeHtml(company)}</strong>
        <div class="row">
          <span class="badge">${escapeHtml(entry.label)} (${entry.value.toFixed(2)})</span>
          <button type="button" class="btn danger">Remove</button>
        </div>
      </div>
      <p class="muted">${escapeHtml(notes)}</p>
    `;
    const removeBtn = item.querySelector("button");
    removeBtn.addEventListener("click", async () => {
      if (!client) return;
      await client.mutation(api.samples.leadScoring.remove, {
        orgId: orgInput.value.trim() || "revops",
        docId: entry.docId,
      });
    });
    leaderboardEl.appendChild(item);
  }
}

function subscribeLeads() {
  if (!client) return;
  if (unsubscribeLeads) {
    unsubscribeLeads();
    unsubscribeLeads = null;
  }
  const orgId = orgInput.value.trim() || "revops";
  unsubscribeLeads = client.onUpdate(
    api.samples.leadScoring.topLeads,
    { orgId, limit: 25 },
    renderLeaderboard,
  );
}

function connect(url) {
  const trimmed = (url ?? "").trim();
  if (!trimmed) {
    setBanner(
      "Set VITE_CONVEX_URL in .env.local or enter your deployment URL above and click Connect.",
    );
    renderLeaderboard([]);
    return;
  }
  if (client) {
    void client.close();
  }
  client = new ConvexClient(trimmed);
  setBanner("");
  subscribeLeads();
}

connectBtn.addEventListener("click", () => connect(urlInput.value));
orgInput.addEventListener("change", subscribeLeads);

leadForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!client) {
    setBanner("Connect a Convex deployment URL first.");
    return;
  }
  await client.mutation(api.samples.leadScoring.upsert, {
    orgId: orgInput.value.trim() || "revops",
    company: leadCompany.value,
    notes: leadNotes.value,
    source: leadSource.value,
  });
});

routerForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!client) {
    setBanner("Connect a Convex deployment URL first.");
    return;
  }
  routerOutput.textContent = "Running laya.decide()...";
  try {
    const result = await client.action(api.samples.agentRouter.routeStep, {
      sessionId: sessionInput.value.trim() || "vanilla_session",
      userMessage: routerMessage.value,
    });
    routerOutput.textContent = JSON.stringify(result, null, 2);
  } catch (err) {
    routerOutput.textContent = err instanceof Error ? err.message : String(err);
  }
});

const defaultUrl = import.meta.env.VITE_CONVEX_URL || "";
urlInput.value = defaultUrl;
connect(defaultUrl);
