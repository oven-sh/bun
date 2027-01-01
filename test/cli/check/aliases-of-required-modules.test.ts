// Modules that require each other. A call resolves the type of `models` inside its own resolution, where it's circular, but TypeScript
// assigns the outer type last, so `models.Model` is a class. The programs have no errors in TypeScript.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noImplicitAny: false,
  noEmit: true,
  target: "esnext",
  module: "nodenext",
  lib: ["esnext"],
  types: [],
  allowJs: true,
  checkJs: true,
};

const shop = (exported: string) => `const models = require("./b");
const totals = require("./c");
function describe() {
  const list = [1];
  if (list instanceof models.Model) return list.save();
}
function connect() {}
const total = totals.sum;
const Model = models.Model;
${exported}
`;
const models = (exported: string) => `const shop = require("./a");
const totals = require("./c");
class Model {
  save() {}
}
const started = shop.connect().run();
${exported}
`;
const totals = `const shop = require("./a");
const sum = shop.describe;
module.exports = { sum };
`;

test.concurrent.each([
  ["an object", "module.exports = { total, Model };", "module.exports = { Model, started };"],
  [
    "a variable",
    "const api = { total, Model };\nmodule.exports = api;",
    "const api = { Model, started };\nmodule.exports = api;",
  ],
  ["everything", "module.exports = { total, Model, describe, connect };", "module.exports = { Model, started };"],
])("modules in a cycle that export %s", async (_, a, b) => {
  using dir = tempDir("check-required-modules", {
    "a.js": shop(a),
    "b.js": models(b),
    "c.js": totals,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  for (const threads of [1, 8]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
    const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const told = (stdout + stderr).match(/^\S+\(\d+,\d+\): error TS\d+/gm);
    expect({ told, exitCode }).toEqual({ told: null, exitCode: 0 });
  }
});
