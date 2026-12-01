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

async function run(cwd: string, args: string[], env: Record<string, string> = {}) {
  await using proc = spawn({
    cmd: [bunExe(), "check", "--no-pretty", ...args],
    cwd,
    env: { ...bunEnv, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { output: stdout + stderr, exitCode };
}

const errorsOf = (output: string) => output.match(/^\S+\(\d+,\d+\): error TS\d+/gm) ?? [];

async function check(cwd: string, ...args: string[]) {
  const { output, exitCode } = await run(cwd, args);
  return { errors: errorsOf(output), exitCode };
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

async function checkAndCount(cwd: string, ...args: string[]) {
  const { output, exitCode } = await run(cwd, args);
  const counted = /checked \d+ files?|No type errors in \d+ files?/.exec(output)?.[0];
  return { errors: errorsOf(output), counted, exitCode };
}

const shape = `export type Shape = { side: number };\nexport const bad: number = "not a number";\n`;
const wrongShape = { errors: ["shape.ts(2,14): error TS2322"], counted: "checked 2 files", exitCode: 1 };

// The program reads each of these files for its types and runs none of its code, so a build does not compile it.
const readForTypesAlone: Record<string, { files: Record<string, string>; reported: typeof wrongShape }> = {
  "import type": {
    files: {
      "main.ts": `import type { Shape } from "./shape.ts";\nexport const s: Shape = { side: 1 };\n`,
      "shape.ts": shape,
    },
    reported: wrongShape,
  },
  "import type * as": {
    files: {
      "main.ts": `import type * as mod from "./shape.ts";\nexport const s: mod.Shape = { side: 1 };\n`,
      "shape.ts": shape,
    },
    reported: wrongShape,
  },
  "import { type }": {
    files: {
      "main.ts": `import { type Shape } from "./shape.ts";\nexport const s: Shape = { side: 1 };\n`,
      "shape.ts": shape,
    },
    reported: wrongShape,
  },
  "export type from": {
    files: { "main.ts": `export type { Shape } from "./shape.ts";\nexport const s = 1;\n`, "shape.ts": shape },
    reported: wrongShape,
  },
  "typeof import()": {
    files: { "main.ts": `export const s: typeof import("./shape.ts").bad = 1;\n`, "shape.ts": shape },
    reported: wrongShape,
  },
  "an import of a value that nothing uses": {
    files: { "main.ts": `import { bad } from "./shape.ts";\nexport const s = 1;\n`, "shape.ts": shape },
    reported: wrongShape,
  },
  "an import of a value in a file that is read for its types alone": {
    files: {
      "main.ts": `import type { Shape } from "./shape.ts";\nexport const s: Shape = { side: 1 };\n`,
      "shape.ts": `import { bad } from "./helper.ts";\nexport type Shape = { side: number };\nexport const copy = bad;\n`,
      "helper.ts": `export const bad: number = "not a number";\n`,
    },
    reported: { errors: ["helper.ts(1,14): error TS2322"], counted: "checked 3 files", exitCode: 1 },
  },
};

test.concurrent.each(
  Object.entries(readForTypesAlone).flatMap(([name, row]) =>
    ["--threads=1", "--threads=4"].map(threads => [name, threads, row] as const),
  ),
)(
  "bun check --aot reports the type errors of a file that the program reads through %s, as bun check does, with %s",
  async (_, threads, { files, reported }) => {
    using dir = tempDir("check-aot-reads-for-types-alone", files);
    expect(await checkAndCount(String(dir), threads, "main.ts")).toEqual(reported);
    expect(await checkAndCount(String(dir), threads, "--aot", "main.ts")).toEqual(reported);
  },
  longLimit,
);

test.concurrent(
  "bun check --aot counts a file that the program reads for its types alone",
  async () => {
    using dir = tempDir("check-aot-counts-types-alone", {
      "main.ts": readForTypesAlone["import type"].files["main.ts"],
      "shape.ts": `export type Shape = { side: number };\nexport const good: number = 1;\n`,
    });
    const clean = { errors: [], counted: "No type errors in 2 files", exitCode: 0 };
    expect(await checkAndCount(String(dir), "main.ts")).toEqual(clean);
    expect(await checkAndCount(String(dir), "--aot", "main.ts")).toEqual(clean);
  },
  longLimit,
);

// A build reads the source of a package that offers it, and `bun check` reads its declarations. The source lacks an overload, so
// the build alone finds an error at the call, and the result of the call fits everywhere. What `bun check` reports in the
// program's own files is reported in its place.
const packageWithLessInItsSource = {
  "tsconfig.json": JSON.stringify({
    compilerOptions: { strict: true, module: "preserve", target: "esnext", moduleResolution: "bundler", noEmit: true },
    files: ["main.ts"],
  }),
  "node_modules/made-up/package.json": `{ "name": "made-up", "version": "0.0.1", "exports": { ".": { "types": "./types.d.ts", "aot": "./code.ts", "default": "./code.ts" } } }\n`,
  "node_modules/made-up/types.d.ts": `export declare function pick(value: number): number;\nexport declare function pick(value: string): string;\n`,
  "node_modules/made-up/code.ts": `export function pick(value: string): string {\n  return value;\n}\n`,
};

test.concurrent.each([
  [
    "in a compiled file",
    {
      "main.ts": `import "./part";\nimport type { Shape } from "./shape";\nexport const s: Shape = { side: 1 };\n`,
      "part.ts": `import { pick } from "made-up";\nexport const made = pick(7);\n`,
      "shape.ts": `import { made } from "./part";\nexport type Shape = { side: number };\nexport const text: string = made;\n`,
    },
    "shape.ts(3,14): error TS2322",
  ],
  [
    "in that file",
    {
      "main.ts": `import type { Shape } from "./shape";\nexport const s: Shape = { side: 1 };\n`,
      "shape.ts": `import { pick } from "made-up";\nexport type Shape = { side: number };\nconst made = pick(7);\nexport const text: string = made;\n`,
    },
    "shape.ts(4,14): error TS2322",
  ],
])(
  "bun check --aot reports what bun check reports in a file that is read for its types alone, where the build alone finds an error %s",
  async (_, files, error) => {
    using dir = tempDir("check-aot-asks-about-types-alone", { ...packageWithLessInItsSource, ...files });
    const reported = { errors: [error], exitCode: 1 };
    expect(await check(String(dir), "main.ts")).toEqual(reported);
    expect(await check(String(dir), "--aot", "main.ts")).toEqual(reported);
  },
  longLimit,
);

// A text of the program may name the file of a Worker, so the build holds job.ts, and no error below it stops the build.
test.concurrent(
  "bun check --aot warns of a type error in a file that only the file of a guessed Worker reads for its types",
  async () => {
    using dir = tempDir("check-aot-types-below-a-guess", {
      "main.ts": `const names = ["./job.ts"];\nconsole.log(names);\nif (process.argv[2]) new Worker(process.argv[2]);\n`,
      "job.ts": `import type { Shape } from "./shape.ts";\nconst wrong: Shape = { side: "one" };\npostMessage(wrong.side);\n`,
      "shape.ts": shape,
    });
    const { output, exitCode } = await run(String(dir), ["--aot", "main.ts"]);
    expect({ reported: output.match(/^\S+\(\d+,\d+\): \w+ TS2322/gm), exitCode }).toEqual({
      reported: ["job.ts(2,24): warning TS2322", "shape.ts(2,14): warning TS2322"],
      exitCode: 0,
    });
  },
  longLimit,
);

// A define removes code from what is compiled. Nothing of dev.ts and of shape.ts is compiled, so each is checked whole,
// as bun check checks it.
test.concurrent(
  "bun check --aot --define checks a file that is not compiled whole",
  async () => {
    using dir = tempDir("check-aot-define-types-alone", {
      "main.ts": `import type { Shape } from "./shape.ts";
export const s: Shape = { side: 1 };
if (process.env.MODE === "dev") {
  const removed: number = "main";
  (await import("./dev.ts")).start();
}
`,
      "shape.ts": `export type Shape = { side: number };\nif (process.env.MODE === "dev") {\n  const kept: number = "shape";\n}\n`,
      "dev.ts": `export function start(): number {\n  return "dev";\n}\n`,
    });
    const { output, exitCode } = await run(String(dir), [
      "--aot",
      "--define",
      `process.env.MODE="production"`,
      "main.ts",
    ]);
    expect({ reported: output.match(/^\S+\(\d+,\d+\): \w+ TS\d+/gm), exitCode }).toEqual({
      reported: ["dev.ts(2,3): error TS2322", "shape.ts(3,9): error TS2322"],
      exitCode: 1,
    });
  },
  longLimit,
);

// The check takes as many threads as the text that it goes through asks for: a file that is not compiled counts as one that is.
test.concurrent(
  "bun check --aot takes as many threads for a file that it reads for its types alone as for one that it compiles",
  async () => {
    const functions = Array.from(
      { length: 8192 },
      (_, index) =>
        `export function f${index}(a: number, b: string): string {\n  return b + a.toFixed(${index % 10});\n}\n`,
    );
    using dir = tempDir("check-aot-threads-for-types-alone", {
      "types.ts": `import type { Shape } from "./shape.ts";\nexport const s: Shape = { side: 1 };\n`,
      "code.ts": `import { f0, type Shape } from "./shape.ts";\nexport const s: Shape = { side: f0(1, "").length };\n`,
      "shape.ts": `export type Shape = { side: number };\n${functions.join("")}`,
    });
    const threads = async (entry: string) => {
      const { output, exitCode } = await run(String(dir), ["--aot", entry], { BUN_JSC_logAOTPhaseTimes: "1" });
      const rounds = [
        ...output.matchAll(/^AOT round of the checker \| all threads \| 2 files,.* of (\d+) threads busy/gm),
      ];
      return { threads: rounds.map(round => Number(round[1])), exitCode };
    };
    const [forTypes, forCode] = await Promise.all([threads("types.ts"), threads("code.ts")]);
    expect(forCode.threads).toHaveLength(1);
    expect(forTypes).toEqual(forCode);
  },
  longLimit,
);

// The project has not installed Bun's types, so tsc finds no module for an asset, and the build brings the types itself.
// An import that the build finds a file for is no error, whether its file is compiled or read for its types alone.
test.concurrent(
  "bun check --aot reports no import that the build finds in a file that it reads for its types alone",
  async () => {
    const imports = `import logo from "assets/logo.svg";\nimport icon from "@/icon.svg";\nimport "assets/sheet.css";\n`;
    using dir = tempDir("check-aot-imports-of-types-alone", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: {
          strict: true,
          module: "preserve",
          moduleResolution: "bundler",
          target: "esnext",
          noEmit: true,
          paths: { "@/*": ["./src/*"] },
        },
      }),
      "node_modules/assets/package.json": `{ "name": "assets", "version": "1.0.0" }\n`,
      "node_modules/assets/logo.svg": "<svg/>\n",
      "node_modules/assets/sheet.css": "a {}\n",
      "src/icon.svg": "<svg/>\n",
      "found.ts": `${imports}export type Shape = { side: number };\nexport const used = [logo, icon];\n`,
      "absent.ts": `import gone from "assets/gone.svg";\nexport type Shape = { side: number };\nexport const used = gone;\n`,
      "compiled.ts": `import { type Shape, used } from "./found.ts";\nexport const s: Shape = { side: used.length };\n`,
      "types.ts": `import type { Shape } from "./found.ts";\nexport const s: Shape = { side: 1 };\n`,
      "types-absent.ts": `import type { Shape } from "./absent.ts";\nexport const s: Shape = { side: 1 };\n`,
    });
    const [compiled, types, absent] = await Promise.all(
      ["compiled.ts", "types.ts", "types-absent.ts"].map(entry => check(String(dir), "--aot", entry)),
    );
    expect({ compiled, types, absent }).toEqual({
      compiled: { errors: [], exitCode: 0 },
      types: { errors: [], exitCode: 0 },
      absent: { errors: ["absent.ts(1,18): error TS2307"], exitCode: 1 },
    });
  },
  longLimit,
);
