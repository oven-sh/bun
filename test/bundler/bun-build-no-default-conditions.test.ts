import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDirWithFiles } from "harness";

function createTestProject() {
  return tempDirWithFiles("no-default-conditions", {
    "package.json": JSON.stringify({ name: "app", type: "module" }),
    "node_modules/cond-pkg/package.json": JSON.stringify({
      name: "cond-pkg",
      exports: {
        ".": {
          bun: "./bun.js",
          node: "./node.js",
          "node-addons": "./addons.js",
          "module-sync": "./module-sync.js",
          development: "./dev.js",
          browser: "./browser.js",
          module: "./module.js",
          custom: "./custom.js",
          default: "./default.js",
        },
        "./node-first": {
          node: "./node.js",
          browser: "./browser.js",
          default: "./default.js",
        },
        "./esm-cjs": {
          import: "./esm.mjs",
          require: "./cjs.cjs",
          default: "./default.js",
        },
      },
    }),
    "node_modules/cond-pkg/bun.js": `export const value = "bun";`,
    "node_modules/cond-pkg/node.js": `export const value = "node";`,
    "node_modules/cond-pkg/addons.js": `export const value = "node-addons";`,
    "node_modules/cond-pkg/module-sync.js": `export const value = "module-sync";`,
    "node_modules/cond-pkg/dev.js": `export const value = "development";`,
    "node_modules/cond-pkg/browser.js": `export const value = "browser";`,
    "node_modules/cond-pkg/module.js": `export const value = "module";`,
    "node_modules/cond-pkg/custom.js": `export const value = "custom";`,
    "node_modules/cond-pkg/default.js": `export const value = "default";`,
    "node_modules/cond-pkg/esm.mjs": `export const value = "import";`,
    "node_modules/cond-pkg/cjs.cjs": `module.exports = { value: "require" };`,
    "entry.ts": `import { value } from "cond-pkg";\nconsole.log(value);\n`,
    "entry-node-first.ts": `import { value } from "cond-pkg/node-first";\nconsole.log(value);\n`,
    "entry-esm.ts": `import { value } from "cond-pkg/esm-cjs";\nconsole.log(value);\n`,
    "entry-cjs.cjs": `const { value } = require("cond-pkg/esm-cjs");\nconsole.log(value);\n`,
    "entry.test.ts": `import { test, expect } from "bun:test";\nimport { value } from "cond-pkg/node-first";\ntest("resolves browser", () => { expect(value).toBe("browser"); });\n`,
  });
}

describe("Bun.build noDefaultConditions", () => {
  test("ignores bun/node/development defaults when true and uses only custom conditions", async () => {
    const dir = createTestProject();

    const defaultBuild = await Bun.build({
      entrypoints: [`${dir}/entry.ts`],
      target: "bun",
      conditions: ["custom"],
    });
    expect(defaultBuild.success).toBe(true);
    expect(await defaultBuild.outputs[0].text()).toContain('"bun"');

    const noDefaultBuild = await Bun.build({
      entrypoints: [`${dir}/entry.ts`],
      target: "bun",
      conditions: ["custom"],
      noDefaultConditions: true,
    });
    expect(noDefaultBuild.success).toBe(true);
    expect(await noDefaultBuild.outputs[0].text()).toContain('"custom"');
  });

  test("falls back to default when no custom conditions are passed", async () => {
    const dir = createTestProject();

    for (const target of ["bun", "node", "browser"] as const) {
      const result = await Bun.build({
        entrypoints: [`${dir}/entry.ts`],
        target,
        noDefaultConditions: true,
      });
      expect(result.success).toBe(true);
      expect(await result.outputs[0].text()).toContain('"default"');
    }
  });

  test("allows selecting browser condition on bun target even when node appears first", async () => {
    const dir = createTestProject();

    const withDefaults = await Bun.build({
      entrypoints: [`${dir}/entry-node-first.ts`],
      target: "bun",
      conditions: ["browser"],
    });
    expect(withDefaults.success).toBe(true);
    expect(await withDefaults.outputs[0].text()).toContain('"node"');

    const withoutDefaults = await Bun.build({
      entrypoints: [`${dir}/entry-node-first.ts`],
      target: "bun",
      conditions: ["browser"],
      noDefaultConditions: true,
    });
    expect(withoutDefaults.success).toBe(true);
    expect(await withoutDefaults.outputs[0].text()).toContain('"browser"');
  });

  test("still honors import and require conditions", async () => {
    const dir = createTestProject();

    const esm = await Bun.build({
      entrypoints: [`${dir}/entry-esm.ts`],
      target: "bun",
      noDefaultConditions: true,
    });
    expect(esm.success).toBe(true);
    expect(await esm.outputs[0].text()).toContain('"import"');

    const cjs = await Bun.build({
      entrypoints: [`${dir}/entry-cjs.cjs`],
      target: "bun",
      noDefaultConditions: true,
    });
    expect(cjs.success).toBe(true);
    expect(await cjs.outputs[0].text()).toContain('"require"');
  });

  test("does not automatically add development condition in non-production builds", async () => {
    const dir = tempDirWithFiles("no-default-conditions-dev", {
      "node_modules/dev-only/package.json": JSON.stringify({
        name: "dev-only",
        exports: {
          ".": {
            development: "./dev.js",
            default: "./prod.js",
          },
        },
      }),
      "node_modules/dev-only/dev.js": `export const mode = "dev";`,
      "node_modules/dev-only/prod.js": `export const mode = "prod";`,
      "index.ts": `import { mode } from "dev-only";\nconsole.log(mode);\n`,
    });

    const withDefaults = Bun.spawnSync({
      cmd: [bunExe(), "build", "--target=browser", "--development", `${dir}/index.ts`],
      env: bunEnv,
      cwd: dir,
    });
    expect(withDefaults.exitCode).toBe(0);
    expect(withDefaults.stdout.toString("utf8")).toContain('"dev"');

    const withoutDefaults = Bun.spawnSync({
      cmd: [bunExe(), "build", "--target=browser", "--development", "--no-default-conditions", `${dir}/index.ts`],
      env: bunEnv,
      cwd: dir,
    });
    expect(withoutDefaults.exitCode).toBe(0);
    expect(withoutDefaults.stdout.toString("utf8")).toContain('"prod"');
  });
});

describe("CLI --no-default-conditions", () => {
  test("bun build --no-default-conditions", () => {
    const dir = createTestProject();

    const withCustom = Bun.spawnSync({
      cmd: [bunExe(), "build", "--target=bun", "--no-default-conditions", "--conditions=custom", `${dir}/entry.ts`],
      env: bunEnv,
      cwd: dir,
    });
    expect(withCustom.exitCode).toBe(0);
    expect(withCustom.stdout.toString("utf8")).toContain('"custom"');

    const fallback = Bun.spawnSync({
      cmd: [bunExe(), "build", "--target=browser", "--no-default-conditions", `${dir}/entry.ts`],
      env: bunEnv,
      cwd: dir,
    });
    expect(fallback.exitCode).toBe(0);
    expect(fallback.stdout.toString("utf8")).toContain('"default"');
  });

  test("bun run --no-default-conditions", () => {
    const dir = createTestProject();

    const proc = Bun.spawnSync({
      cmd: [bunExe(), "--no-default-conditions", "--conditions=browser", `${dir}/entry-node-first.ts`],
      env: bunEnv,
      cwd: dir,
    });
    expect(proc.exitCode).toBe(0);
    expect(proc.stdout.toString("utf8")).toBe("browser\n");

    const fallback = Bun.spawnSync({
      cmd: [bunExe(), "run", "--no-default-conditions", `${dir}/entry.ts`],
      env: bunEnv,
      cwd: dir,
    });
    expect(fallback.exitCode).toBe(0);
    expect(fallback.stdout.toString("utf8")).toBe("default\n");
  });

  test("bun test --no-default-conditions", () => {
    const dir = createTestProject();

    const proc = Bun.spawnSync({
      cmd: [bunExe(), "test", "--no-default-conditions", "--conditions=browser", `${dir}/entry.test.ts`],
      env: bunEnv,
      cwd: dir,
    });
    expect(proc.exitCode).toBe(0);
  });
});
