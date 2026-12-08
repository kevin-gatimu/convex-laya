import { paginationOptsValidator } from "convex/server";
import {
  customCtx,
  customMutation,
} from "convex-helpers/server/customFunctions";
import { Triggers } from "convex-helpers/server/triggers";
import { ConvexError, v } from "convex/values";
import {
  augmentScoreLevels,
  defineQuestions,
  noul,
  score,
  type Answers,
  type LayaIndex,
} from "convex-laya";
import { internal } from "../_generated/api.js";
import type { DataModel, Id } from "../_generated/dataModel.js";
import {
  internalMutation,
  mutation as rawMutation,
  query,
} from "../_generated/server.js";
import { laya, requireScope } from "../decisions.js";

export const moderationQuestions = defineQuestions({
  toxicity: score("How toxic or abusive is this post?", [
    "clean",
    "mild",
    "toxic",
    "severe",
  ]),
  harassment: noul("Does this post target or harass an individual or group?"),
  threats: noul("Does this post contain violence or threats?"),
  spam: noul("Is this post spam, scam, or unsolicited promotion?"),
});

export const moderationDecisions: LayaIndex<
  DataModel,
  "posts",
  typeof moderationQuestions
> = laya.index("posts", {
  state: ({ body }) => ({ body }),
  scope: (doc) => doc.workspaceId,
  questions: moderationQuestions,
  minConfidence: 0.65,
  onDecided: internal.samples.contentModeration.onDecided,
});

const triggers = new Triggers<DataModel>();
triggers.register("posts", moderationDecisions.trigger());
const triggeredMutation = customMutation(
  rawMutation,
  customCtx(triggers.wrapDB),
);

const visibilityValidator = v.union(
  v.literal("pending"),
  v.literal("published"),
  v.literal("needs_review"),
  v.literal("removed"),
);

const postDocValidator = v.object({
  _id: v.id("posts"),
  _creationTime: v.number(),
  workspaceId: v.string(),
  authorId: v.string(),
  body: v.string(),
  visibility: visibilityValidator,
  createdAt: v.number(),
});

/** Creates a post via `Triggers`; `.trigger()` automatically enqueues Laya moderation. */
export const createPost = triggeredMutation({
  args: {
    workspaceId: v.string(),
    authorId: v.string(),
    body: v.string(),
  },
  returns: v.id("posts"),
  handler: async (ctx, args) => {
    const scope = requireScope(args.workspaceId, "workspaceId");
    const authorId = requireScope(args.authorId, "authorId");
    return await ctx.db.insert("posts", {
      workspaceId: scope,
      authorId,
      body: args.body,
      visibility: "pending",
      createdAt: Date.now(),
    });
  },
});

/** Deletes a post; `.trigger()` automatically removes its Laya decision state. */
export const deletePost = triggeredMutation({
  args: { workspaceId: v.string(), docId: v.id("posts") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const scope = requireScope(args.workspaceId, "workspaceId");
    const existing = await ctx.db.get("posts", args.docId);
    if (!existing || existing.workspaceId !== scope) {
      throw new ConvexError("Post not found for workspace");
    }
    await ctx.db.delete("posts", args.docId);
    return null;
  },
});

/** Internal callback scheduled when moderation completes, flipping post visibility. */
export const onDecided = internalMutation({
  args: {
    scope: v.string(),
    index: v.string(),
    docId: v.string(),
    answers: v.any(),
    needsReview: v.boolean(),
    truncated: v.boolean(),
    region: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const postId = args.docId as Id<"posts">;
    const post = await ctx.db.get("posts", postId);
    if (!post) {
      return null;
    }
    const decoded = augmentScoreLevels(
      args.answers as Answers<typeof moderationQuestions>,
      moderationQuestions,
    );
    const shouldRemove =
      decoded.toxicity.score >= 2.0 ||
      decoded.threats.noul >= 0.7 ||
      decoded.harassment.noul >= 0.7 ||
      decoded.spam.noul >= 0.8;

    const visibility = args.needsReview
      ? ("needs_review" as const)
      : shouldRemove
        ? ("removed" as const)
        : ("published" as const);

    await ctx.db.patch("posts", postId, { visibility });
    return null;
  },
});

/** Lists workspace posts filtered by moderation visibility status. */
export const listFeed = query({
  args: {
    workspaceId: v.string(),
    visibility: v.optional(visibilityValidator),
  },
  returns: v.array(postDocValidator),
  handler: async (ctx, args) => {
    const scope = requireScope(args.workspaceId, "workspaceId");
    if (args.visibility !== undefined) {
      const visibility = args.visibility;
      return await ctx.db
        .query("posts")
        .withIndex("by_workspace_visibility", (q) =>
          q.eq("workspaceId", scope).eq("visibility", visibility),
        )
        .order("desc")
        .take(50);
    }
    return await ctx.db
      .query("posts")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", scope))
      .order("desc")
      .take(50);
  },
});

/** Paginated review queue for abstained moderation predictions. */
export const reviewQueue = query({
  args: { workspaceId: v.string(), paginationOpts: paginationOptsValidator },
  returns: v.object({
    page: v.array(
      v.object({
        docId: v.id("posts"),
        status: v.union(
          v.literal("pending"),
          v.literal("inflight"),
          v.literal("decided"),
          v.literal("failed"),
        ),
        answers: v.optional(v.any()),
        truncated: v.boolean(),
        checkpoint: v.optional(v.string()),
        decidedAt: v.optional(v.number()),
        post: v.union(postDocValidator, v.null()),
      }),
    ),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const scope = requireScope(args.workspaceId, "workspaceId");
    const result = await moderationDecisions.needsReview(ctx, {
      scope,
      paginationOpts: args.paginationOpts,
    });
    const page = await Promise.all(
      result.page.map(async (entry) => ({
        ...entry,
        post: await ctx.db.get("posts", entry.docId),
      })),
    );
    return {
      page,
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});
