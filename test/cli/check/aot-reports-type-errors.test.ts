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

async function check(cwd: string, ...args: string[]) {
  await using proc = spawn({
    cmd: [bunExe(), "check", "--no-pretty", ...args],
    cwd,
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { errors: (stdout + stderr).match(/^\S+\(\d+,\d+\): error TS\d+/gm) ?? [], exitCode };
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
  await using proc = spawn({
    cmd: [bunExe(), "check", "--no-pretty", ...args],
    cwd,
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const output = stdout + stderr;
  return {
    errors: output.match(/^\S+\(\d+,\d+\): error TS\d+/gm) ?? [],
    counted: /checked \d+ files?|No type errors in \d+ files?/.exec(output)?.[0],
    exitCode,
  };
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
