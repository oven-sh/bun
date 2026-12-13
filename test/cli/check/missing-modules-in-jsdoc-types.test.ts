// The type in front of an assignment that declares nothing isn't needed, so a module that it imports may be missing.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

test("a missing module that a JSDoc type imports", async () => {
  using dir = tempDir("check-missing-modules-in-jsdoc-types", {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, allowJs: true, checkJs: true, lib: ["esnext"], types: [] },
      files: ["options.js", "compiler.js"],
    }),
    "options.js": `/** @type {{ [name: string]: unknown }} */
export const options = {};
/** @type {import("not-installed").Plugin} */
options.plugin = null;
/** @type {{ a: import("not-installed").Plugin[] }} */
options.plugins = [];
`,
    "compiler.js": `import { options } from "./options.js";
/** @type {import("not-installed").Plugin} */
const plugin = options.plugin;
export class Compiler {
  /** @param {import("not-installed").Rule} rule */
  constructor(rule) {
    /** @type {import("not-installed").Rule[]} */
    this.rules = [rule];
  }
}
export function add() {}
/** @type {import("not-installed").Plugin} */
add.plugin = plugin;
`,
  });
  for (const threads of [1, 8]) {
    const command = [bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."];
    const { stdout } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    expect(stdout.split("\n").filter(line => line.includes("error TS"))).toEqual(
      ["2,19", "5,22", "7,23", "12,19"].map(
        at =>
          `compiler.js(${at}): error TS2307: Cannot find module 'not-installed' or its corresponding type declarations.`,
      ),
    );
  }
});

// In a bundle of CommonJS modules, `module` is a parameter, and nothing needs the type of its `exports`.
test.concurrent.each([
  ["with a type from a missing module", `/** @type {import("not-installed").Bundled} */\n  module.exports = 1;`],
  ["an empty array", "module.exports = [];"],
])("the exports of a bundled module: %s", async (_, assignment) => {
  using dir = tempDir("check-exports-of-bundled-modules", {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, allowJs: true, checkJs: true, lib: ["esnext"], types: [] },
      files: ["bundle.js"],
    }),
    "other.js": "module.exports = 1;\n",
    "bundle.js": `/**
 * @param {any} require
 * @param {any} module
 */
function bundled(require, module) {
  require("./other.js");
  ${assignment}
}
bundled(1, 2);
`,
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect((stdout + stderr).split("\n").filter(line => line.includes("error TS"))).toEqual([]);
  expect(exitCode).toBe(0);
});
