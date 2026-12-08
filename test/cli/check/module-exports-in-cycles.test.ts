// `load` and `make` call each other, so `...alerts.make()` is `any` when `load` is checked. After a read of `module.exports`, TS2783 was reported for the
// property in front of it, because `make` had the type that it has after the cycle.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noImplicitAny: false,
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

// The files, and what TypeScript reports for them.
const programs: Record<string, { files: Record<string, string>; errors?: string[] }> = {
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
};

test.concurrent.each(Object.keys(programs))("%s", async name => {
  const { files, errors = [] } = programs[name];
  using dir = tempDir("check-module-exports-in-cycles", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: Object.keys(files) }),
    ...files,
  });
  for (const threads of [1, 2, 4, 8, 64]) {
    const command = [bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."];
    const { stdout, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const found = stdout.split("\n").filter(line => line.includes("error TS"));
    expect({ threads, errors: found, exitCode }).toEqual({ threads, errors, exitCode: errors.length ? 1 : 0 });
  }
});
