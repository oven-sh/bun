import { afterAll, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { endChildren, longLimit, spawn } from "../children";

afterAll(endChildren);

const files = {
  "app.ts": `import { label } from "./label";
import { untyped } from "./untyped.js";
import "./nothing-used";
const count: number = "one";
function neverCalled() {
  const inside: boolean = 1;
  return inside;
}
export const all = [count, label, untyped];
`,
  "label.ts": `export const label: string = 1;\n`,
  "nothing-used.ts": `export const unused: string = 1;\n`,
  // No type is written here, so there is none to be wrong.
  "untyped.js": `export const untyped = Math.max("one");\n`,
  "not-imported.ts": `export const alone: string = 1;\n`,
};

async function diagnostics(cwd: string, ...args: string[]) {
  await using proc = spawn({
    cmd: [bunExe(), "check", "--no-pretty", ...args],
    cwd,
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const said = (stdout + stderr).replaceAll("\\", "/");
  const diagnostics = said.match(/^\S+\(\d+,\d+\): (?:error|warning) TS\d+/gm) ?? [];
  return { diagnostics, exitCode };
}

async function check(cwd: string, ...args: string[]) {
  const { diagnostics: all, exitCode } = await diagnostics(cwd, ...args);
  return { errors: all.filter(line => line.includes(": error ")), exitCode };
}

// A build computes a type only where it needs one. `bun check --aot` is asked what is wrong with the program.
test.concurrent.each(["--threads=1", "--threads=4"])(
  "bun check --aot reports the type errors of the program's own TypeScript, as bun check does, with %s",
  async threads => {
    using dir = tempDir("check-aot-reports-type-errors", files);
    const plain = await check(String(dir), threads, "app.ts");
    expect(plain).toEqual({
      errors: [
        "app.ts(4,7): error TS2322",
        "app.ts(6,9): error TS2322",
        "label.ts(1,14): error TS2322",
        "nothing-used.ts(1,14): error TS2322",
      ],
      exitCode: 1,
    });
    expect(await check(String(dir), threads, "--aot", "app.ts")).toEqual(plain);
  },
  longLimit,
);

// tsc has one noImplicitAny for its whole program. Under it an object literal of a JavaScript file has the names that are
// written in it, and a use of another name is an error. A build has the option file by file and never checks a JavaScript
// file, so the file that reads the literal decides.
const strict = JSON.stringify({
  compilerOptions: {
    strict: true,
    allowJs: true,
    target: "esnext",
    module: "preserve",
    moduleResolution: "bundler",
    noEmit: true,
    types: [],
  },
});
const literalsOfJavaScript = {
  "tsconfig.json": strict,
  "app.ts": `import settings from "./settings.cjs";
import fallback, { limits, make, Store } from "./limits.js";
import "./reader.js";
import "./narrowed";
export const absent = settings.absent;
settings.written = 1;
export const byKey = settings["absent"];
export const byName = (name: string) => settings[name];
const { missing } = limits;
export type Missing = (typeof limits)["missing"];
let copy = limits;
copy = { max: 2, inner: { deep: 3 }, extra: 4 };
export const nested = limits.inner.deeper;
export const made = make().other;
export const byDefault = fallback.absent;
export const ofField = [new Store().options.absent, Store.fixed.absent];
export const present = [settings.port, limits.max, limits.inner.deep, make().size, fallback.retries, missing, copy];
`,
  "settings.cjs": `module.exports = { port: 1 };\n`,
  "limits.js": `export const limits = { max: 1, inner: { deep: 2 } };
export function make() {
  return { size: 3 };
}
export class Store {
  static fixed = { retries: 4 };
  options = { verbose: false };
}
export default { retries: 4 };
`,
  // What a JavaScript file reads is not checked.
  "reader.js": `import settings from "./settings.cjs";\nexport const absent = [settings.absent, settings["absent"]];\n`,
  // tsc gives each literal of a union the names of the others, as `undefined`. A build may not, and reads such a name as tsc does.
  "union.js": `export const pick = Math.random() < 0.5 ? { low: 1 } : { high: 2 };
export const rows = [{ x: 1 }, { y: 2 }];
export function either(flag) {
  if (flag) return { on: 1 };
  return { off: 2 };
}
`,
  "narrowed.ts": `import { either, pick, rows } from "./union.js";
export const other = "low" in pick ? pick.high : pick.low;
export const { low, high } = pick;
let held = pick;
held = { low: 1 };
export const afterAssignment = held.high;
export const ofRows = rows.map(row => ("x" in row ? row.y : row.x));
const made = either(true);
export const ofReturn = "on" in made ? made.off : made.on;
`,
};

test.concurrent.each(["--threads=1", "--threads=4"])(
  "bun check --aot holds TypeScript to the names of an object literal of a JavaScript file, as bun check does, with %s",
  async threads => {
    using dir = tempDir("check-aot-literals-of-javascript", literalsOfJavaScript);
    const plain = await check(String(dir), threads, "app.ts");
    expect(plain).toEqual({
      errors: [
        "app.ts(5,32): error TS2339",
        "app.ts(6,10): error TS2339",
        "app.ts(7,22): error TS7053",
        "app.ts(8,41): error TS7053",
        "app.ts(9,9): error TS2339",
        "app.ts(10,39): error TS2339",
        "app.ts(12,38): error TS2353",
        "app.ts(13,36): error TS2551",
        "app.ts(14,28): error TS2339",
        "app.ts(15,35): error TS2339",
        "app.ts(16,45): error TS2339",
        "app.ts(16,65): error TS2339",
      ],
      exitCode: 1,
    });
    expect(await check(String(dir), threads, "--aot", "app.ts")).toEqual(plain);
  },
  longLimit,
);

// The directive is unused where the read under it is no error.
test.concurrent(
  "bun check --aot reads an object literal of a JavaScript file under the tsconfig.json of the file that reads it",
  async () => {
    using dir = tempDir("check-aot-literals-by-reader", {
      "tsconfig.json": strict,
      "app.ts": `import "./held/reader";\nimport "./loose/reader";\n`,
      "settings.cjs": `module.exports = { port: 1 };\n`,
      "held/reader.ts": `import settings from "../settings.cjs";\nexport const absent = settings.absent;\n`,
      "loose/tsconfig.json": `{ "extends": "../tsconfig.json", "compilerOptions": { "noImplicitAny": false } }`,
      "loose/reader.ts": `import settings from "../settings.cjs";\n// @ts-expect-error\nexport const absent = settings.absent;\n`,
    });
    expect(await diagnostics(String(dir), "--aot", "app.ts")).toEqual({
      diagnostics: ["held/reader.ts(2,32): error TS2339", "loose/reader.ts(2,1): warning TS2578"],
      exitCode: 1,
    });
  },
  longLimit,
);

// With Bun's types installed and named, as `bun init` leaves a project, a build asks nobody else what a directive is for.
test.concurrent(
  "bun check --aot calls no directive unused that stands above a name that the literal of a JavaScript file lacks",
  async () => {
    using dir = tempDir("check-aot-literals-under-directive", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { ...JSON.parse(strict).compilerOptions, types: ["bun"] } }),
      "node_modules/@types/bun/package.json": `{ "name": "@types/bun", "version": "1.3.0", "types": "index.d.ts" }\n`,
      "node_modules/@types/bun/index.d.ts": `declare module "bun" {\n  export const version: string;\n}\n`,
      "settings.cjs": `module.exports = { port: 1 };\n`,
      "app.ts": `import settings from "./settings.cjs";\n// @ts-expect-error\nexport const absent = settings.absent;\n`,
    });
    expect(await diagnostics(String(dir), "--aot", "app.ts")).toEqual({ diagnostics: [], exitCode: 0 });
  },
  longLimit,
);
