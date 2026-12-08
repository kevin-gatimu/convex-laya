import { useState } from "react";
import AgentRouterTab from "./tabs/AgentRouterTab.js";
import ClinicTriageTab from "./tabs/ClinicTriageTab.js";
import ContentModerationTab from "./tabs/ContentModerationTab.js";
import LeadScoringTab from "./tabs/LeadScoringTab.js";
import SupportTicketsTab from "./tabs/SupportTicketsTab.js";

type CategoryTab = "support" | "clinic" | "moderation" | "sales" | "agents";

const TABS: Array<{ id: CategoryTab; label: string }> = [
  { id: "support", label: "1. Operations & support" },
  { id: "clinic", label: "2. Understanding text (CH)" },
  { id: "moderation", label: "3. Trust & safety" },
  { id: "sales", label: "4. Sales" },
  { id: "agents", label: "5. AI agents" },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<CategoryTab>("support");

  return (
    <main className="shell">
      <header className="header">
        <div>
          <h1>convex-laya · 5 Laya Studio Category Samples</h1>
          <p className="subtitle">
            One runnable Convex pattern for each official Laya Studio use-case
            category.
          </p>
        </div>
      </header>

      <nav className="tabs">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`tab ${activeTab === tab.id ? "active" : ""}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {activeTab === "support" ? <SupportTicketsTab /> : null}
      {activeTab === "clinic" ? <ClinicTriageTab /> : null}
      {activeTab === "moderation" ? <ContentModerationTab /> : null}
      {activeTab === "sales" ? <LeadScoringTab /> : null}
      {activeTab === "agents" ? <AgentRouterTab /> : null}
    </main>
  );
}
