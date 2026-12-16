// The value that a loop assigns is read again at the loop's back edge. A cycle through an import there is an error as it is without the import. The errors
// of such a cycle over several files were lost.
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
const variable = (name: string) =>
  `error TS7022: '${name}' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.`;
const returned = (name: string) =>
  `error TS7023: '${name}' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.`;

// The files, and what TypeScript reports for them.
const programs: Record<string, { files: Record<string, string>; errors: string[] }> = {
  "a for statement": {
    files: {
      "a.ts": 'import { f } from "./b";\nexport const v = f();\n',
      "b.ts":
        'import { v } from "./a";\nexport function f() { let a; for (let i = 0; i < 2; i++) { a = v; } return a; }\n',
    },
    errors: [`a.ts(2,14): ${variable("v")}`, `b.ts(2,17): ${returned("f")}`],
  },
  "a while statement": {
    files: {
      "a.ts": 'import { f } from "./b";\nexport const v = f();\n',
      "b.ts":
        'import { v } from "./a";\nexport function f() { let a = null; while (Math.random()) { a = v ?? 1; } return a; }\n',
    },
    errors: [`a.ts(2,14): ${variable("v")}`, `b.ts(2,17): ${returned("f")}`],
  },
  "a property of the import": {
    files: {
      "a.ts": 'import { f } from "./b";\nexport const v = [f(), f()];\n',
      "b.ts":
        'import { v } from "./a";\nexport function f() { let a = null; for (let i = 0; i < 2; i++) { a = v.length; } return a; }\n',
    },
    errors: [`a.ts(2,14): ${variable("v")}`, `b.ts(2,17): ${returned("f")}`],
  },
  // No cycle in TypeScript 7.1: it prints the type of `f` for TS2339 when the file's check ends. 7.0.2 prints it at
  // `f.a`, while `v` is resolved, and reports TS7022 for `v` and TS7023 for `f` instead of the TS2339 for `s`.
  "a property of the function": {
    files: {
      "a.ts": 'import { f } from "./b";\nexport const v = { a: f.a };\n',
      "b.ts":
        'import { v } from "./a";\nexport function f() { let a = null; for (let i = 0; i < 2; i++) { a = v.s; } return a; }\n',
    },
    errors: [
      "a.ts(2,25): error TS2339: Property 'a' does not exist on type '() => any'.",
      "b.ts(2,73): error TS2339: Property 's' does not exist on type '{ a: any; }'.",
    ],
  },
  "an export of an import": {
    files: {
      "a.ts": 'import { read } from "./b";\nexport const state = { total: read() };\n',
      "b.ts":
        'import { state } from "./c";\nexport function read() { let last = null; for (let i = 0; i < 2; i++) { last = state.total; } return last; }\n',
      "c.ts": 'export { state } from "./a";\n',
    },
    errors: [`a.ts(2,14): ${variable("state")}`, `b.ts(2,17): ${returned("read")}`],
  },
  "a loop that isn't in a function": {
    files: {
      "a.ts": 'import { w } from "./b";\nlet a; for (const q of [w]) { a = q; }\nexport const v = a;\n',
      "b.ts": 'import { v } from "./a";\nexport const w = v;\n',
    },
    errors: [`a.ts(2,19): ${variable("q")}`, `a.ts(3,14): ${variable("v")}`, `b.ts(2,14): ${variable("w")}`],
  },
  "a variable with a type": {
    files: {
      "a.ts": 'import { f } from "./b";\nexport const v: string = f();\n',
      "b.ts":
        'import { v } from "./a";\nexport function f() { let a; for (let i = 0; i < 2; i++) { a = v; } return a; }\n',
    },
    errors: ["a.ts(2,14): error TS2322: Type 'string | undefined' is not assignable to type 'string'."],
  },
};

test.concurrent.each(Object.keys(programs))("%s", async name => {
  const { files, errors } = programs[name];
  using dir = tempDir("check-cycles-through-an-import-that-a-loop-assigns", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: Object.keys(files) }),
    ...files,
  });
  for (const threads of [1, 2, 4, 8, 64]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`, "-p", "."];
    const { stdout, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const found = stdout
      .split("\n")
      .filter(line => line.includes("error TS"))
      .sort();
    expect({ threads, errors: found, exitCode }).toEqual({ threads, errors, exitCode: 1 });
  }
});
