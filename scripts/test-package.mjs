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
      ({ path }) => path.startsWith(".env") || path.endsWith(".test.ts"),
    ),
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
      include: ["smoke.test.ts"],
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
    join(consumer, "smoke.test.ts"),
    `import { describe, expect, it } from "vitest";
import { validateQuestions, validatePrediction, LayaValidationError } from "convex-laya";
import component from "convex-laya/convex.config";
import componentJs from "convex-laya/convex.config.js";
import { REACT_HOOKS_VERSION } from "convex-laya/react";
import componentTest, { register } from "convex-laya/test";
import type { ComponentApi } from "convex-laya/_generated/component";
import type { ComponentApi as ComponentApiJs } from "convex-laya/_generated/component.js";

describe("packed convex-laya consumer", () => {
  it("resolves all exported subpaths cleanly", () => {
    expect(component).toBe(componentJs);
    expect(typeof validateQuestions).toBe("function");
    expect(typeof validatePrediction).toBe("function");
    expect(typeof LayaValidationError).toBe("function");
    expect(typeof REACT_HOOKS_VERSION).toBe("string");
    expect(typeof register).toBe("function");
    expect(componentTest.register).toBe(register);
    const _typeCheck: ComponentApi | ComponentApiJs | null = null;
    expect(_typeCheck).toBeNull();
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
