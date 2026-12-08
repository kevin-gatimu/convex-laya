import { defineComponent } from "convex/server";
import { v } from "convex/values";
import workpool from "@convex-dev/workpool/convex.config.js";

const component = defineComponent("laya", {
  env: {
    LAYA_API_KEY: v.optional(v.string()),
    LAYA_BACKEND_REVISION: v.optional(v.string()),
    LAYA_RESIDENCY: v.optional(v.literal("ch")),
    LAYA_TIMEOUT_MS: v.optional(v.string()),
  },
});

component.use(workpool);

export default component;
