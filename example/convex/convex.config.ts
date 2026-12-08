import { defineApp } from "convex/server";
import laya from "../../src/component/convex.config.js";

const app = defineApp();
app.use(laya);

export default app;
