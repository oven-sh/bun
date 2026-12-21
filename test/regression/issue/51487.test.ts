import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

// https://github.com/oven-sh/bun/issues/51487
const files = {
  "node_modules/shared-lib/package.json": JSON.stringify({ name: "shared-lib", version: "1.0.0", main: "index.js" }),
  "node_modules/shared-lib/index.js": `import "./setup.js";`,
  // The require() call makes this a CommonJS file. It throws a ReferenceError when it is evaluated.
  "node_modules/shared-lib/setup.js": `
    globalThis.evaluations.push("setup.js");
    if (__NOT_DEFINED__) {
      require("./other.js");
    }
  `,
  "node_modules/shared-lib/other.js": `module.exports = {};`,
  "plugins/plugin-a.js": `import "shared-lib";`,
  "plugins/plugin-b.js": `import "shared-lib";`,
  "loader.cjs": `
    globalThis.evaluations.push("loader.cjs");
    for (const plugin of ["./plugins/plugin-a.js", "./plugins/plugin-b.js"]) {
      try {
        require(plugin);
      } catch (error) {
        globalThis.errors.push(error.message);
      }
    }
  `,
  "module-b.ts": `
    import "./loader.cjs";
    globalThis.evaluations.push("module-b.ts");
    export const id = Math.random();
  `,
  "repro.test.ts": `
    import { expect, mock, test } from "bun:test";

    globalThis.evaluations = [];
    globalThis.errors = [];
    mock.module("some-unrelated-module", () => ({}));

    test("module-b is evaluated once", async () => {
      const first = await import("./module-b");
      const second = await import("./module-b");
      expect(globalThis.evaluations).toEqual(["loader.cjs", "setup.js", "module-b.ts"]);
      expect(globalThis.errors).toEqual(JSON.parse(process.env.ERRORS));
      expect(second.id).toBe(first.id);
    });
  `,
};

async function expectToPass(files: Record<string, string>, errors: string[]) {
  using dir = tempDir("issue-51487", files);
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "repro.test.ts"],
    env: { ...bunEnv, ERRORS: JSON.stringify(errors) },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toContain(" 1 pass\n 0 fail\n");
  expect(exitCode).toBe(0);
}

test.concurrent(
  "a module is evaluated once when a CommonJS file it loads with require() throws and a module mock exists",
  async () => {
    await expectToPass(files, ["__NOT_DEFINED__ is not defined", "__NOT_DEFINED__ is not defined"]);
  },
);

test.concurrent(
  "and when the module that throws is an ES module, beside an ES module that does not parse",
  async () => {
    await expectToPass(
      {
        ...files,
        "node_modules/shared-lib/setup.js": `
        globalThis.evaluations.push("setup.js");
        export {};
        throw new Error("setup.js failed");
      `,
        "invalid.mjs": `export const pattern = /(/;`,
        "plugins/plugin-b.js": `import "shared-lib"; import "../invalid.mjs";`,
        "loader.cjs": files["loader.cjs"].replace(
          `"./plugins/plugin-a.js", `,
          `"./plugins/plugin-a.js", "./invalid.mjs", `,
        ),
      },
      ["setup.js failed", "Invalid regular expression: missing )", "Invalid regular expression: missing )"],
    );
  },
);
