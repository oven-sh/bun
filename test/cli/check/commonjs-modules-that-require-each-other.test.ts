// CommonJS modules that require each other. `module.exports` keeps the type that's found first, and so does the alias
// `exports.y = Q.B` with its target.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "nodenext",
  allowJs: true,
  checkJs: true,
  lib: ["esnext"],
  types: [],
};
const circular = "b.js(2,1): error TS2303: Circular definition of import alias 'y'.";

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string, string[], boolean?]>([
  [
    "a defined property",
    "module.exports = { ...R, B: {} };",
    "exports.y = Q.B;\nObject.defineProperty(exports, 'z', { value: exports.y });",
    [],
  ],
  [
    "a defined getter",
    "module.exports = { ...R, B: {} };",
    "exports.y = Q.B;\nObject.defineProperty(exports, 'z', { get() { return exports.y; } });",
    [],
  ],
  [
    "a defined getter that reads the other module",
    "module.exports = { ...R, B: {} };",
    "exports.y = Q.B;\nObject.defineProperty(exports, 'z', { enumerable: true, get: () => Q.B });",
    [],
    true,
  ],
  [
    "a missing property",
    "module.exports = { ...R, B: {} };",
    "exports.y = Q.C;\nObject.defineProperty(exports, 'z', { value: exports.y });",
    ["b.js(2,15): error TS2339: Property 'C' does not exist on type '{ B: {}; }'."],
  ],
  ["an alias of itself", "module.exports = { y: R.y, B: {} };", "exports.y = Q.B;", [circular]],
  [
    "an alias that a getter returns to itself",
    "module.exports = { z: R.z, B: {} };",
    "exports.y = Q.B;\nObject.defineProperty(exports, 'z', { get() { return exports.y; } });",
    [circular],
  ],
  [
    "an alias that a function returns to itself",
    "module.exports = { w: R.w(), B: {} };",
    "exports.y = Q.B;\nexports.w = () => exports.y;",
    [circular],
  ],
])("%s", async (_, a, b, errors, noImplicitAny = false) => {
  using dir = tempDir("check-commonjs", {
    "a.js": `const R = require("./b");\n${a}\n`,
    "b.js": `const Q = require("./a");\n${b}\n`,
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, noImplicitAny } }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect((stdout + stderr).match(/^\w+\.js\(\d+,\d+\): error .*$/gm) ?? []).toEqual(errors);
  expect(exitCode).toBe(errors.length ? 1 : 0);
});
