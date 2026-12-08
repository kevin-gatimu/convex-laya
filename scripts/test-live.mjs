import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { HttpLayaTransport } from "../dist/shared/transport.js";

const root = fileURLToPath(new URL("../", import.meta.url));

function readEnvLocal(filePath) {
  const values = new Map();
  if (!existsSync(filePath)) return values;
  const content = readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    values.set(key, val);
  }
  return values;
}

const envLocal =
  process.env.SKIP_ENV_LOCAL === "1"
    ? new Map()
    : readEnvLocal(join(root, ".env.local"));

function getConfigEnv(name) {
  const direct = process.env[name];
  if (direct !== undefined) return direct;
  return envLocal.get(name);
}

const apiKey = (getConfigEnv("LAYA_API_KEY") ?? "").trim();
if (!apiKey) {
  console.log("Skipping live Laya Studio benchmark: LAYA_API_KEY is not set.");
  process.exit(0);
}

const residencyRaw = (getConfigEnv("LAYA_RESIDENCY") ?? "").trim();
const residency = residencyRaw === "ch" ? "ch" : undefined;
const timeoutParsed = Number(getConfigEnv("LAYA_TIMEOUT_MS") ?? "30000");
const timeoutMs =
  Number.isFinite(timeoutParsed) && timeoutParsed > 0 ? timeoutParsed : 30_000;

const transport = new HttpLayaTransport({
  apiKey,
  ...(residency ? { residency } : {}),
  timeoutMs,
});

const questions = {
  department: {
    type: "choice",
    instructions: "Which support department should handle this ticket?",
    criteria: {
      billing: "Invoices, charges, refunds, or subscription billing",
      tech: "Bugs, outages, errors, or login and integration issues",
      sales: "Pricing, upgrades, enterprise plans, or new purchases",
    },
  },
  urgency: {
    type: "score",
    instructions: "How urgent is this support ticket?",
    criteria: ["low", "medium", "high", "critical"],
  },
  refund: {
    type: "noul",
    instructions: "Is the customer explicitly asking for a refund?",
  },
};

const dataset = [
  {
    lang: "en",
    state: {
      subject: "Charged twice on monthly invoice",
      body: "My card was billed twice today. Please refund the duplicate charge immediately.",
      plan: "pro",
    },
  },
  {
    lang: "es",
    state: {
      subject: "Error 503 en produccion",
      body: "La API de autenticacion devuelve error 503 para todos nuestros usuarios desde hace 15 minutos.",
      plan: "enterprise",
    },
  },
  {
    lang: "hi",
    state: {
      subject: "एंटरप्राइज प्लान कीमत",
      body: "हमें 250 उपयोगकर्ताओं के लिए वार्षिक कोटेशन और एसएलए विवरण चाहिए।",
      plan: "free",
    },
  },
  {
    lang: "en",
    state: {
      subject: "Webhook signature mismatch",
      body: "HMAC verification fails after rotating our webhook secret in the dashboard.",
      plan: "pro",
    },
  },
  {
    lang: "en",
    state: {
      subject: "Upgrade to annual enterprise billing",
      body: "Can we switch from Pro monthly to Enterprise annual with invoiced billing?",
      plan: "pro",
    },
  },
  {
    lang: "en",
    state: {
      subject: "Follow up",
      body: "Just checking on the update mentioned last week.",
      plan: "free",
    },
  },
];

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return Math.round(sorted[idx]);
}

function countAbstained(prediction) {
  const deptConf = prediction.answers.department?.confidence ?? 0;
  const urgencyConf = prediction.answers.urgency?.confidence ?? 0;
  const refundConf = prediction.answers.refund?.confidence ?? 0;
  return deptConf < 0.85 || urgencyConf < 0.6 || refundConf < 0.6;
}

await transport.models();
await transport.usage();

const singleLatencies = [];
let totalTokens = 0;
let abstained = 0;

for (const sample of dataset) {
  const t0 = performance.now();
  const res = await transport.predict({
    state: sample.state,
    questions,
  });
  singleLatencies.push(performance.now() - t0);
  totalTokens += res.data.usage?.input_tokens ?? 0;
  if (countAbstained(res.data)) {
    abstained += 1;
  }
}

const batchT0 = performance.now();
const batchRes = await transport.predictBatch(
  dataset.map((sample) => ({ state: sample.state, questions })),
);
const batchMs = Math.round(performance.now() - batchT0);

console.log(
  JSON.stringify(
    {
      samples: dataset.length,
      residency: residency ?? "default",
      single_p50_ms: percentile(singleLatencies, 50),
      single_p95_ms: percentile(singleLatencies, 95),
      batch_total_ms: batchMs,
      avg_input_tokens: Math.round(totalTokens / dataset.length),
      abstention_rate: Number((abstained / dataset.length).toFixed(2)),
      batch_ok_count: batchRes.data.filter((item) => item.ok).length,
    },
    null,
    2,
  ),
);
