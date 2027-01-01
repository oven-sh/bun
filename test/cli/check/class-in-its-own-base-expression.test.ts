// A class whose base expression depends on the class: the base types it gets while they are being resolved, and its type,
// are assigned once, so what asks for them again in the meantime is not part of the cycle.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
  skipLibCheck: true,
  exactOptionalPropertyTypes: true,
};

type Case = { name: string; files: Record<string, string>; errors: string[] };
// The errors are those of TypeScript 7.0.2.
const cases: Case[] = [
  {
    name: "an initialized property",
    files: {
      "a.ts": `export const f = (x: import('./b').C): x is (typeof import('./b'))['C'] => x;
`,
      "b.ts": `import { f } from "./a";
export class C extends f {
  b = this.a;
}
`,
    },
    errors: [
      "a.ts(1,14): error TS7022: 'f' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(1,45): error TS2677: A type predicate's type must be assignable to its parameter's type.",
      "a.ts(1,76): error TS2322: Type 'C' is not assignable to type 'boolean'.",
      "b.ts(2,14): error TS2310: Type 'C' recursively references itself as a base type.",
      "b.ts(2,14): error TS2506: 'C' is referenced directly or indirectly in its own base expression.",
      "b.ts(3,12): error TS2339: Property 'a' does not exist on type 'C'.",
    ],
  },
  {
    name: "two properties, behind an assertion",
    files: {
      "a.ts": `export const f = (x: import('./b').C): x is (typeof import('./b'))['C'] => x;
`,
      "b.ts": `import { f } from "./a";
export class C extends (f as any) {
  b = this.a;
  c = this.b;
}
`,
    },
    errors: [
      "a.ts(1,14): error TS7022: 'f' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(1,45): error TS2677: A type predicate's type must be assignable to its parameter's type.",
      "a.ts(1,76): error TS2322: Type 'C' is not assignable to type 'boolean'.",
      "b.ts(2,14): error TS2310: Type 'C' recursively references itself as a base type.",
      "b.ts(2,14): error TS2506: 'C' is referenced directly or indirectly in its own base expression.",
      "b.ts(3,12): error TS2339: Property 'a' does not exist on type 'C'.",
    ],
  },
  {
    name: "an accessor",
    files: {
      "a.ts": `export const f = (x: import('./b').C): x is (typeof import('./b'))['C'] => x;
`,
      "b.ts": `import { f } from "./a";
export class C extends f {
  get b() {
    return this.a;
  }
}
`,
    },
    errors: [
      "a.ts(1,14): error TS7022: 'f' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(1,45): error TS2677: A type predicate's type must be assignable to its parameter's type.",
      "a.ts(1,76): error TS2322: Type 'C' is not assignable to type 'boolean'.",
      "b.ts(2,14): error TS2310: Type 'C' recursively references itself as a base type.",
      "b.ts(2,14): error TS2506: 'C' is referenced directly or indirectly in its own base expression.",
      "b.ts(4,17): error TS2339: Property 'a' does not exist on type 'C'.",
    ],
  },
  {
    name: "a property that refers to itself",
    files: {
      "a.ts": `export const f = (x: import('./b').C): x is (typeof import('./b'))['C'] => x;
`,
      "b.ts": `import { f } from "./a";
export class C extends f {
  b = this.b;
}
`,
    },
    errors: [
      "a.ts(1,14): error TS7022: 'f' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(1,45): error TS2677: A type predicate's type must be assignable to its parameter's type.",
      "a.ts(1,76): error TS2322: Type 'C' is not assignable to type 'boolean'.",
      "b.ts(2,14): error TS2310: Type 'C' recursively references itself as a base type.",
      "b.ts(2,14): error TS2506: 'C' is referenced directly or indirectly in its own base expression.",
      "b.ts(3,3): error TS7022: 'b' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "b.ts(3,12): error TS2729: Property 'b' is used before its initialization.",
    ],
  },
];

test.concurrent.each(cases)("$name", async ({ files, errors }) => {
  using dir = tempDir("check-import-aliases", {
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = [...(stdout + stderr).matchAll(/^(\w+\.ts)\((\d+),(\d+)\): error .*$/gm)];
  const sorted = told.sort((x, y) =>
    x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : +x[2] - +y[2] || +x[3] - +y[3] || (x[0] < y[0] ? -1 : 1),
  );
  expect(sorted.map(([line]) => line)).toEqual(errors);
  expect(exitCode).toBe(1);
});
