// `load` and `make` call each other, so `...alerts.make()` is `any` when `load` is checked. After a read of `module.exports`, TS2783 was reported for the
// property in front of it, because `make` had the type that it has after the cycle. With `noImplicitAny`, TypeScript 7.1 finds the cycle at `make`, and at
// `load` too unless `module.exports` is read after the call.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  allowJs: true,
  checkJs: true,
  target: "esnext",
  module: "commonjs",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
};
const modules = (returned: string, make = "require('./admin').load()") => ({
  "admin.js": `const alerts = require('./alerts');
function load() { return { ${returned} }; }
module.exports = { load };
`,
  "alerts.js": `function make() { return { ok: ${make} }; }
module.exports = { make };
`,
});

const exportsOfModule = `require('./alerts');
function load() { return { exports }; }
module.exports = { load };
`;
const usedInAnotherModule = (v: string) => ({
  "admin.js": `const orders = require('./orders');
exports.load = load; function load() { return module.exports; }
`,
  "orders.js": `function make() { return { v: ${v}, w: require('./admin').load() }; }
module.exports = { make };
`,
  "main.js": `const orders = require('./orders');
const admin = require('./admin');
orders.make().v.x.y;
`,
});
const implicitly = (name: string) =>
  `'${name}' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.`;

// The files, and what TypeScript reports for them.
const programs: Record<string, { files: Record<string, string>; noImplicitAny?: boolean; errors?: string[] }> = {
  "module.exports": { files: modules("ok: true, ...alerts.make(), v: module.exports") },
  "a property of module.exports": { files: modules("ok: true, ...alerts.make(), v: module.exports.load") },
  "two spreads": { files: modules("ok: true, ...alerts.make(), ...alerts.make(), v: module.exports") },
  "an object in an object": { files: modules("x: { ok: true, ...alerts.make(), v: module.exports }") },
  "module.exports before the spread": { files: modules("v: module.exports, ok: true, ...alerts.make()") },
  // It isn't a cycle.
  "a function that doesn't call back": {
    files: modules("ok: true, ...alerts.make(), v: module.exports", "1"),
    errors: ["admin.js(2,28): error TS2783: 'ok' is specified more than once, so this usage will be overwritten."],
  },
  "module.exports, noImplicitAny": {
    files: modules("ok: true, ...alerts.make(), v: module.exports"),
    noImplicitAny: true,
    errors: [`alerts.js(1,10): error TS7023: ${implicitly("make")}`],
  },
  "a property of module.exports, noImplicitAny": {
    files: modules("ok: true, ...alerts.make(), v: module.exports.load"),
    noImplicitAny: true,
    errors: [`alerts.js(1,10): error TS7023: ${implicitly("make")}`],
  },
  "an object in an object, noImplicitAny": {
    files: modules("x: { ok: true, ...alerts.make(), v: module.exports }"),
    noImplicitAny: true,
    errors: [`alerts.js(1,10): error TS7023: ${implicitly("make")}`],
  },
  "exports, noImplicitAny": {
    files: modules("ok: true, ...alerts.make(), v: exports"),
    noImplicitAny: true,
    errors: [`alerts.js(1,10): error TS7023: ${implicitly("make")}`],
  },
  "module.exports before the spread, noImplicitAny": {
    files: modules("v: module.exports, ok: true, ...alerts.make()"),
    noImplicitAny: true,
    errors: [
      `admin.js(2,10): error TS7023: ${implicitly("load")}`,
      `alerts.js(1,10): error TS7023: ${implicitly("make")}`,
    ],
  },
  // `exports` of admin.js is read after the two calls.
  "a spread of the function's own result": {
    files: {
      "admin.js": exportsOfModule,
      "alerts.js": `exports.make = function make() { return { v: { v: [make()], ...exports.make() }, w: { ...require('./admin').load() } }; };
`,
    },
    noImplicitAny: true,
  },
  // `make` is resolved again for `map`, and then `...exports.make()` has its type.
  "a spread after a call that resolves the function again": {
    files: {
      "admin.js": exportsOfModule,
      "alerts.js": `exports.make = function make() { return { v: { v: [make()].map(x => x), ...exports.make() }, w: { ...require('./admin').load() } }; };
`,
    },
    errors: ["alerts.js(1,48): error TS2783: 'v' is specified more than once, so this usage will be overwritten."],
  },
  // `v` is checked in the cycle, so it's `any`.
  "a property in another module": {
    files: usedInAnotherModule("make()"),
    noImplicitAny: true,
  },
  "a property in another module that has a spread": {
    files: usedInAnotherModule("{ x: 1, ...make() }"),
    noImplicitAny: true,
  },
  // main.js reads `module.exports` of admin.js too, outside of a cycle. TypeScript still reads it first in orders.js.
  "a later module that calls the function": {
    files: { ...usedInAnotherModule("make()"), "main.js": "require('./admin').load();\n" },
    noImplicitAny: true,
  },
  // admin.js calls `take`, which calls `load`. TypeScript resolves `take` in orders.js, where it reads `module.exports`.
  "a function that the other module calls": {
    files: {
      "admin.js": `const orders = require('./orders');
exports.load = load; function load() { return module.exports; }
orders.take();
`,
      "orders.js": `function make() { return { v: make(), w: take() }; }
function take() { return require('./admin').load(); }
module.exports = { make, take };
`,
    },
    noImplicitAny: true,
  },
};

test.concurrent.each(Object.keys(programs))("%s", async name => {
  const { files, noImplicitAny = false, errors = [] } = programs[name];
  using dir = tempDir("check-module-exports-in-cycles", {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { ...compilerOptions, noImplicitAny },
      files: Object.keys(files),
    }),
    ...files,
  });
  for (const threads of [1, 2, 4, 8, 64]) {
    const command = [bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."];
    const { stdout, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const found = stdout.split("\n").filter(line => line.includes("error TS"));
    expect({ threads, errors: found, exitCode }).toEqual({ threads, errors, exitCode: errors.length ? 1 : 0 });
  }
});
