import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const files: Record<string, string> = {
  "main.cjs": `const first = require("./first.cjs");
const second = require("./second.cjs");
for (let i = 0; i < 3000; i++) {
  first.load();
  second.load();
}
for (let i = 0; i < 2; i++) {
  try {
    require("./fails-once.cjs");
  } catch (error) {
    console.log(error.message);
  }
}
require("./cycle-a.cjs");
first.loadLate();
const { tell } = require("./tell.cjs");
for (const load of [first.load, second.load, first.loadLate, () => require("./cycle-a.cjs"), () => require("./cycle-b.cjs"), () => require("./first.cjs"), () => require("./second.cjs")]) tell(load().module);
tell(module);
second.loadNew();
first.loadNew();
tell(first.module);
tell(second.module);
tell(second.loadNew().module);
`,
  "first.cjs": `exports.load = () => {
  require("./shared.cjs");
  return require("./other.cjs");
};
exports.loadLate = () => require("./late.cjs");
exports.loadNew = () => require("./new.cjs");
Object.defineProperty(exports, "module", { get: () => module });
`,
  "second.cjs": `exports.load = () => {
  require("./other.cjs");
  return require("./shared.cjs");
};
exports.loadNew = () => require("./new.cjs");
Object.defineProperty(exports, "module", { get: () => module });
`,
  "shared.cjs": `require("./late.cjs");\nObject.defineProperty(exports, "module", { get: () => module });\n`,
  "other.cjs": `Object.defineProperty(exports, "module", { get: () => module });\n`,
  "late.cjs": `Object.defineProperty(exports, "module", { get: () => module });\n`,
  "new.cjs": `Object.defineProperty(exports, "module", { get: () => module });\n`,
  "cycle-a.cjs": `Object.defineProperty(exports, "module", { get: () => module });\nrequire("./cycle-b.cjs");\n`,
  "cycle-b.cjs": `Object.defineProperty(exports, "module", { get: () => module });\nrequire("./cycle-a.cjs");\nrequire("./shared.cjs");\n`,
  "fails-once.cjs": `require("./other.cjs");
if (!globalThis.failed) {
  globalThis.failed = true;
  throw new Error("fails once");
}
`,
  "tell.cjs": `const { basename } = require("node:path");
exports.tell = ({ filename, parent, children }) =>
  console.log(basename(filename), "parent", parent ? basename(parent.filename) : parent, "children", children.map(child => basename(child.filename)).join(" "));
`,
};

test("module.parent and module.children are the same when they are read after every file has run", async () => {
  using dir = tempDir("ways-between-module-objects", files);
  const plain = await run([bunExe(), "main.cjs"], String(dir), bunEnv);
  expect(plain.stdout).toContain("main.cjs parent null");
  const build = await run(
    [bunExe(), "build", "--compile", "--aot", "main.cjs", "--outfile", "program"],
    String(dir),
    bunEnv,
  );
  expect({ stderr: build.stderr, exitCode: build.exitCode }).toEqual({ stderr: expect.any(String), exitCode: 0 });
  const ran = await run([join(String(dir), "program")], String(dir), bunEnv);
  expect({ stdout: ran.stdout, exitCode: ran.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
}, 240_000);
