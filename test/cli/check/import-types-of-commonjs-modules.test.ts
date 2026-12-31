// `typeof import("./a").x` resolves the members of the module, and with them the aliases that it exports. Where that comes first,
// `module.exports` of the other module isn't circular.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noImplicitAny: false,
  noEmit: true,
  target: "esnext",
  module: "node16",
  allowJs: true,
  checkJs: true,
  lib: ["esnext"],
  types: [],
};
const spread = "module.exports = { limit: 1, ...A };";

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  ["a typedef", `/** @typedef {typeof import("./a").count} Count */\n${spread}`, []],
  ["the type of a variable", `/** @type {typeof import("./a").count} */\nvar n = 1;\n${spread}`, []],
  ["the type of a parameter", `/** @param {typeof import("./a").count} n */\nfunction f(n) {}\n${spread}`, []],
  [
    "a typedef after module.exports",
    `${spread}\n/** @typedef {typeof import("./a").count} Count */\nvoid 0;`,
    ["a.js(3,1): error TS2303: Circular definition of import alias 'max'."],
  ],
])("%s", async (_, b, errors) => {
  using dir = tempDir("check-import-types", {
    "a.js": `const B = require("./b");\nexports.count = 1;\nexports.max = B.limit;\n`,
    "b.js": `const A = require("./a");\n${b}\n`,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect((stdout + stderr).match(/^\w+\.js\(\d+,\d+\): error .*$/gm) ?? []).toEqual(errors);
  expect(exitCode).toBe(errors.length ? 1 : 0);
});
