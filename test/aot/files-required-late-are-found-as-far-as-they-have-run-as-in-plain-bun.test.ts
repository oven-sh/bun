// Files that are required in functions, loaded by import(), or asked for while they are being evaluated: what they export is found as far as they have run, and what runs
// no code but its own is always found whole.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { run } from "./harness/run";
import { test } from "./supported";

const files = {
  "quiet.cjs": `"use strict"; const keys = { x: Symbol("x"), y: Symbol("y"), z: 7 }; module.exports = keys;`,
  "class.cjs": `class A { z() { return 2; } static z() { return 3; } static get y() { return 8; } } module.exports = A;`,
  "marked.cjs": `Object.defineProperty(exports, "__esModule", { value: true }); exports.x = void 0; exports.x = 1; exports.z = () => 6;`,
  "above.cjs": `const loud = require("./loud.cjs"); exports.x = 1; exports.z = () => loud.y;`,
  "loud.cjs": `exports.x = 1; globalThis.ask("in loud"); exports.y = 2; exports.z = () => 3;`,
  "getter.cjs": `module.exports = { get x() { globalThis.ask("in getter"); return 1; }, y: 2 }; exports.late = 1;`,
  "setter.cjs": `module.exports = { set x(v) { globalThis.ask("in setter"); this.y = v; }, y: 0 }; module.exports.x = 5; module.exports.z = 6;`,
  "text.cjs": `exports.x = \`\${{ toString() { globalThis.ask("in text"); return "t"; } }}\`; exports.z = 2;`,
  "main.mjs": `import { createRequire } from "module"; import "./lazy.cjs"; const require = createRequire(import.meta.url); await import("./use.cjs"); require("./use.cjs");`,
  "main.cjs": `require("./lazy.cjs"); require("./use.cjs");`,
  "lazy.cjs": `const names = ["quiet", "class", "marked", "above", "loud", "getter", "setter", "text"];
const load = { quiet: () => require("./quiet.cjs"), class: () => require("./class.cjs"), marked: () => require("./marked.cjs"), above: () => require("./above.cjs"), loud: () => require("./loud.cjs"), getter: () => require("./getter.cjs"), setter: () => require("./setter.cjs"), text: () => require("./text.cjs") };
let asked = 0;
globalThis.ask = where => { if (++asked > 5) return; console.log(where); for (const name of names) { const found = load[name](); console.log(name, Object.keys(found).join(), typeof found.x, typeof found.z); } };
exports.load = load;`,
  "use.cjs": `const { x, y, z } = require("./quiet.cjs"); const A = require("./class.cjs"); const { x: one, z: six } = require("./marked.cjs");
const o = { [x]: 1, k: 2 }; let s = 0;
for (let i = 0; i < 300; i++) { o[x]++; o[y] = z; s = (s + o[x] + o[y] + A.z() + new A().z() + A.y + one + six()) | 0; }
console.log(s, Reflect.ownKeys(o).map(String).join());
const above = require("./above.cjs"); console.log(above.x, above.z(), Object.keys(require("./loud.cjs")).join());
console.log(require("./getter.cjs").x, require("./setter.cjs").y, require("./setter.cjs").z, require("./text.cjs").x);`,
};

for (const entry of ["main.mjs", "main.cjs"]) {
  test(`files required late are found as far as they have run as in plain Bun: ${entry}`, async () => {
    using folder = tempDir("files-required-late-", files);
    const cwd = String(folder);
    const executable = join(cwd, isWindows ? "app.exe" : "app");
    const built = await run([bunExe(), "build", "--compile", "--aot", entry, "--outfile", executable], cwd, bunEnv);
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toMatchObject({ exitCode: 0 });
    const [plain, compiled] = await Promise.all([run([bunExe(), entry], cwd), run([executable], cwd)]);
    expect({ stderr: plain.stderr, exitCode: plain.exitCode }).toMatchObject({ exitCode: 0 });
    expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
  });
}
