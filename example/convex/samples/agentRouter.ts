import { v } from "convex/values";
import { choice, defineQuestions, score } from "convex-laya";
import { internal } from "../_generated/api.js";
import type { Id } from "../_generated/dataModel.js";
import { action, internalMutation, query } from "../_generated/server.js";
import { laya, requireScope } from "../decisions.js";

export const agentQuestions = defineQuestions({
  difficulty: score("How complex is this user message for an AI assistant?", [
    "trivial",
    "standard",
    "complex",
    "expert",
  ]),
  domain: choice("Which domain does this request belong to?", {
    docs_lookup: "API or product documentation question",
    billing_action: "Invoices, refunds, subscription changes",
    code_debug: "Stack traces, bugs, configuration debugging",
    general_chat: "Greetings, chitchat, unclear intent",
  }),
  tool: choice("Which tool should the agent run first?", {
    search_kb: "Search product documentation knowledge base",
    get_invoice: "Fetch billing history or invoice status",
    run_diagnostics: "Inspect logs, traces, or system health",
    reply_directly: "Answer without calling external tools",
  }),
});

const modelTierValidator = v.union(
  v.literal("fast"),
  v.literal("reasoning"),
  v.literal("human_handoff"),
);

export interface RouteStepResult {
  runId: Id<"agentRuns">;
  chosenTool: string;
  domain: string;
  difficultyScore: number;
  difficultyLevel: "trivial" | "standard" | "complex" | "expert";
  modelTier: "fast" | "reasoning" | "human_handoff";
  confidence: number;
  latencyMs: number;
}

/** Logs an agent routing telemetry run into `agentRuns`. */
export const logRun = internalMutation({
  args: {
    sessionId: v.string(),
    userMessage: v.string(),
    chosenTool: v.string(),
    modelTier: modelTierValidator,
    confidence: v.number(),
    latencyMs: v.number(),
  },
  returns: v.id("agentRuns"),
  handler: async (ctx, args) => {
    return await ctx.db.insert("agentRuns", {
      ...args,
      createdAt: Date.now(),
    });
  },
});

/** Executes a synchronous System 1 decision inside an action before dispatching tools or LLMs. */
export const routeStep = action({
  args: {
    sessionId: v.string(),
    userMessage: v.string(),
  },
  returns: v.object({
    runId: v.id("agentRuns"),
    chosenTool: v.string(),
    domain: v.string(),
    difficultyScore: v.number(),
    difficultyLevel: v.union(
      v.literal("trivial"),
      v.literal("standard"),
      v.literal("complex"),
      v.literal("expert"),
    ),
    modelTier: modelTierValidator,
    confidence: v.number(),
    latencyMs: v.number(),
  }),
  handler: async (ctx, args): Promise<RouteStepResult> => {
    const sessionId = requireScope(args.sessionId, "sessionId");
    const startedAt = Date.now();
    const { data } = await laya.decide(ctx, {
      state: args.userMessage,
      questions: agentQuestions,
    });
    const latencyMs = Math.max(1, Date.now() - startedAt);

    const toolAns = data.answers.tool;
    const diffAns = data.answers.difficulty;
    const domainAns = data.answers.domain;

    const minStepConfidence = Math.min(toolAns.confidence, diffAns.confidence);
    const modelTier =
      minStepConfidence < 0.6
        ? ("human_handoff" as const)
        : diffAns.score < 1.5
          ? ("fast" as const)
          : ("reasoning" as const);

    const chosenTool =
      modelTier === "human_handoff" ? "escalate_human" : toolAns.choice;

    const runId: Id<"agentRuns"> = await ctx.runMutation(
      internal.samples.agentRouter.logRun,
      {
        sessionId,
        userMessage: args.userMessage,
        chosenTool,
        modelTier,
        confidence: minStepConfidence,
        latencyMs,
      },
    );

    return {
      runId,
      chosenTool,
      domain: domainAns.choice,
      difficultyScore: diffAns.score,
      difficultyLevel: diffAns.level ?? "standard",
      modelTier,
      confidence: minStepConfidence,
      latencyMs,
    };
  },
});

/** Streams recent agent routing decisions for a session. */
export const listRuns = query({
  args: { sessionId: v.string() },
  returns: v.array(
    v.object({
      _id: v.id("agentRuns"),
      _creationTime: v.number(),
      sessionId: v.string(),
      userMessage: v.string(),
      chosenTool: v.string(),
      modelTier: modelTierValidator,
      confidence: v.number(),
      latencyMs: v.number(),
      createdAt: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const sessionId = requireScope(args.sessionId, "sessionId");
    return await ctx.db
      .query("agentRuns")
      .withIndex("by_session", (q) => q.eq("sessionId", sessionId))
      .order("desc")
      .take(25);
  },
});
