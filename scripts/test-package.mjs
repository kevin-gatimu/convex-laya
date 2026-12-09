import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const minimumConvex = "1.49.0";
assert.equal(manifest.peerDependencies.convex, `^${minimumConvex}`);

const consumer = await mkdtemp(join(tmpdir(), "convex-laya-package-"));
const npmCli = process.env.npm_execpath;
assert.ok(npmCli, "Run this check with npm run test:package");

function npm(args, cwd = consumer, capture = false) {
  const result = spawnSync(process.execPath, [npmCli, ...args], {
    cwd,
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `npm ${args.join(" ")} failed`);
  return result.stdout;
}

try {
  const [packed] = JSON.parse(
    npm(
      ["pack", "--json", "--ignore-scripts", "--pack-destination", consumer],
      root,
      true,
    ),
  );
  assert.ok(
    !packed.files.some(
      ({ path }) =>
        path.startsWith(".env") ||
        path.endsWith(".test.ts") ||
        path.startsWith("example/") ||
        path.startsWith("docs/") ||
        path.startsWith("demo-videos/"),
    ),
    "Tarball must not contain .env, test, example/, docs/, or demo-videos/ files",
  );

  await writeFile(
    join(consumer, "package.json"),
    JSON.stringify({
      private: true,
      type: "module",
      dependencies: {
        [manifest.name]: `file:./${packed.filename}`,
        convex: minimumConvex,
      },
      devDependencies: {
        "@edge-runtime/vm": manifest.devDependencies["@edge-runtime/vm"],
        "@types/node": manifest.devDependencies["@types/node"],
        "@types/react": "^19.0.0",
        "convex-test": manifest.devDependencies["convex-test"],
        typescript: manifest.devDependencies.typescript,
        vite: manifest.devDependencies.vite,
        vitest: manifest.devDependencies.vitest,
      },
    }),
  );

  await writeFile(
    join(consumer, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        target: "ESNext",
        module: "NodeNext",
        moduleResolution: "NodeNext",
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        types: ["node", "vite/client"],
      },
      include: ["smoke.test.ts", "config-check.ts"],
    }),
  );

  await writeFile(
    join(consumer, "tsconfig.bundler.json"),
    JSON.stringify({
      extends: "./tsconfig.json",
      compilerOptions: {
        module: "ESNext",
        moduleResolution: "Bundler",
      },
    }),
  );

  await writeFile(
    join(consumer, "config-check.ts"),
    `import component from "convex-laya/convex.config";
import componentJs from "convex-laya/convex.config.js";
import type {
  REACT_HOOKS_VERSION,
  useDecision,
  useReviewQueue,
} from "convex-laya/react";
export { component, componentJs };
export type { REACT_HOOKS_VERSION, useDecision, useReviewQueue };
`,
  );

  await writeFile(
    join(consumer, "smoke.test.ts"),
    `import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { defineTestApp } from "convex-test";
import { defineSchema } from "convex/server";
import {
  Laya,
  choice,
  score,
  noul,
  defineQuestions,
  HttpLayaTransport,
  FakeLayaTransport,
  setLayaTransportOverride,
  validateQuestions,
  validatePrediction,
  LayaValidationError,
} from "convex-laya";
import componentTest, { register } from "convex-laya/test";
import type { ComponentApi } from "convex-laya/_generated/component";
import type { ComponentApi as ComponentApiJs } from "convex-laya/_generated/component.js";

describe("packed convex-laya consumer", () => {
  it("resolves all exported subpaths without react runtime and runs laya.decide() via convex-test", async () => {
    expect(typeof Laya).toBe("function");
    expect(typeof choice).toBe("function");
    expect(typeof score).toBe("function");
    expect(typeof noul).toBe("function");
    expect(typeof defineQuestions).toBe("function");
    expect(typeof HttpLayaTransport).toBe("function");
    expect(typeof FakeLayaTransport).toBe("function");
    expect(typeof validateQuestions).toBe("function");
    expect(typeof validatePrediction).toBe("function");
    expect(typeof LayaValidationError).toBe("function");
    expect(typeof register).toBe("function");
    expect(componentTest.register).toBe(register);

    const require = createRequire(import.meta.url);
    const clientEntry = readFileSync(require.resolve("convex-laya"), "utf8");
    expect(clientEntry).not.toMatch(/from ["']react|from ["']convex\\/react/);

    const app = defineTestApp({
      schema: defineSchema({}),
      components: { laya: componentTest },
    });
    const ref: ComponentApi & ComponentApiJs = app.components.laya;
    const { createTest } = app.defineModules({});
    const laya = new Laya(ref);
    const qs = defineQuestions({
      dept: choice("Team?", ["billing", "tech"]),
    });

    setLayaTransportOverride(
      new FakeLayaTransport({
        predict: async () => ({
          data: {
            id: "dec_pkg_1",
            model: "laya-rl-agent",
            answers: {
              dept: {
                type: "choice",
                choice: "billing",
                probabilities: { billing: 0.9, tech: 0.1 },
                confidence: 0.85,
              },
            },
            usage: { input_tokens: 12, output_tokens: 0 },
          } as never,
          region: "ch",
        }),
      }),
    );

    try {
      const t = createTest();
      const res = await t.action(async (ctx) => {
        return await laya.decide(ctx, { state: "refund", questions: qs });
      });
      expect(res.region).toBe("ch");
      expect(res.data.answers.dept.choice).toBe("billing");
    } finally {
      setLayaTransportOverride(null);
    }
  });
});
`,
  );

  npm(["install", "--strict-peer-deps", "--no-audit", "--no-fund"]);
  for (const project of ["tsconfig.json", "tsconfig.bundler.json"]) {
    npm(["exec", "--", "tsc", "--project", project]);
  }
  npm([
    "exec",
    "--",
    "vitest",
    "run",
    "--environment",
    "edge-runtime",
    "smoke.test.ts",
  ]);
} finally {
  await rm(consumer, { recursive: true, force: true });
}
