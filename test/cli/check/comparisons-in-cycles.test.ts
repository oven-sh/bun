// TypeScript doesn't report `a === b` while it only needs its type to find the type of a variable. The types in the error can lead back to what's being
// resolved, so reporting it there was an error about a cycle that doesn't exist.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "preserve",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
};
const noOverlap = (left: string, right: string) =>
  `error TS2367: This comparison appears to be unintentional because the types '${left}' and '${right}' have no overlap.`;
const returned = (name: string) =>
  `error TS7023: '${name}' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.`;

const read = "export const read = () => state();\n";

// The files, and what TypeScript reports for them.
const programs: Record<string, { files: Record<string, string>; errors: string[] }> = {
  "===": {
    files: {
      "a.ts": `${read}export function state() {\n  let a: number | (() => unknown) = 1;\n  a = 1 === read ? 2 : read;\n  return { a };\n}\n`,
    },
    errors: [`a.ts(4,7): ${noOverlap("number", "() => { a: number | (() => unknown); }")}`],
  },
  "!== in a loop": {
    files: {
      "a.ts": `${read}export function state() {\n  let a: number | (() => unknown) = 1;\n  do {\n    a = 'x' !== read ? 2 : read;\n  } while (Math.random() > 0.5);\n  return { a };\n}\n`,
    },
    errors: [`a.ts(5,9): ${noOverlap("string", "() => { a: number; }")}`],
  },
  "== and an array that has no type yet": {
    files: {
      "a.ts":
        "export function read() {\n  return state();\n}\nexport function state() {\n  let a = [];\n  a = 1 == read ? 2 : 3;\n  return a;\n}\n",
    },
    errors: [
      "a.ts(6,3): error TS2322: Type 'number' is not assignable to type 'any[]'.",
      `a.ts(6,7): ${noOverlap("number", "() => any[]")}`,
    ],
  },
  "an import": {
    files: {
      "a.ts": 'import { state } from "./b";\nexport const read = () => state();\n',
      "b.ts":
        'import { read } from "./a";\nexport function state() {\n  let a = null;\n  if (Math.random() > 0.5) a = 1 === read ? 2 : read;\n  return { a };\n}\n',
    },
    errors: [`b.ts(4,32): ${noOverlap("number", "() => { a: number | typeof read | null; }")}`],
  },
  // TypeScript reports this one wherever it checks it.
  "<": {
    files: {
      "a.ts": `${read}export function state() {\n  let a: number | (() => unknown) = 1;\n  a = 1 < read ? 2 : read;\n  return { a };\n}\n`,
    },
    errors: [
      `a.ts(1,14): ${returned("read")}`,
      `a.ts(2,17): ${returned("state")}`,
      "a.ts(4,7): error TS2365: Operator '<' cannot be applied to types 'number' and '() => any'.",
    ],
  },
  "types that overlap": {
    files: {
      "a.ts": `declare const other: () => { a: number };\n${read}export function state() {\n  let a;\n  a = other === read ? 1 : 2;\n  return { a };\n}\n`,
    },
    errors: [],
  },
};

test.concurrent.each(Object.keys(programs))("%s", async name => {
  const { files, errors } = programs[name];
  using dir = tempDir("check-comparisons-in-cycles", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: Object.keys(files) }),
    ...files,
  });
  for (const threads of [1, 2, 8, 64]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`, "-p", "."];
    const { stdout, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const found = stdout
      .split("\n")
      .filter(line => line.includes("error TS"))
      .sort();
    expect({ threads, errors: found, exitCode }).toEqual({ threads, errors, exitCode: errors.length ? 1 : 0 });
  }
});
