import { v } from "convex/values";
import { internalMutation } from "./_generated/server.js";

/**
 * Single-flight batch dispatcher drain loop (expanded in Plan 04 to claim
 * pending rows and enqueue Workpool inference batches).
 */
export const drain = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const state = await ctx.db
      .query("dispatcherState")
      .withIndex("by_key", (q) => q.eq("key", "singleton"))
      .unique();
    if (state) {
      await ctx.db.patch("dispatcherState", state._id, {
        scheduled: false,
        lastRunAt: Date.now(),
      });
    }
    return null;
  },
});
