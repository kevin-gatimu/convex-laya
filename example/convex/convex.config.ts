import { defineApp } from "convex/server";
import { v } from "convex/values";
import laya from "../../src/component/convex.config.js";

const app = defineApp({
  env: {
    LAYA_API_KEY: v.optional(v.string()),
    LAYA_BACKEND_REVISION: v.optional(v.string()),
    LAYA_RESIDENCY: v.optional(v.literal("ch")),
    LAYA_TIMEOUT_MS: v.optional(v.string()),
  },
});

app.use(laya, {
  env: {
    LAYA_API_KEY: app.env.LAYA_API_KEY,
    LAYA_BACKEND_REVISION: app.env.LAYA_BACKEND_REVISION,
    LAYA_RESIDENCY: app.env.LAYA_RESIDENCY,
    LAYA_TIMEOUT_MS: app.env.LAYA_TIMEOUT_MS,
  },
});

export default app;
