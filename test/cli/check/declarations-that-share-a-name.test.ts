// Declarations that share a name and a symbol, most of them by mistake.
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
};

type Case = { name: string; files: Record<string, string>; errors: string[] };
// The errors are those of TypeScript 7.0.2.
const cases: Case[] = [
  {
    name: "a second class with a base class that doesn't exist",
    files: {
      "a.ts": `export class D {}
class D extends Missing {}
export class E extends Absent {}
class E extends Missing.b {}
`,
    },
    errors: [
      "a.ts(1,14): error TS2395: Individual declarations in merged declaration 'D' must be all exported or all local.",
      "a.ts(2,7): error TS2395: Individual declarations in merged declaration 'D' must be all exported or all local.",
      "a.ts(3,14): error TS2395: Individual declarations in merged declaration 'E' must be all exported or all local.",
      "a.ts(3,24): error TS2304: Cannot find name 'Absent'.",
      "a.ts(4,7): error TS2395: Individual declarations in merged declaration 'E' must be all exported or all local.",
    ],
  },
  {
    name: "a class that calls a missing member of its own in its base expression",
    files: {
      "a.ts": `class A extends A.f() {}
`,
    },
    errors: [
      "a.ts(1,7): error TS2506: 'A' is referenced directly or indirectly in its own base expression.",
      "a.ts(1,19): error TS2339: Property 'f' does not exist on type 'typeof A'.",
    ],
  },
  {
    name: "a namespace in a block beside a function",
    files: {
      "a.ts": `export {};
{
  namespace f {
    export const a = 1;
  }
}
function f() {}
namespace g {
  export const a = 1;
}
function g() {}
`,
    },
    errors: [
      "a.ts(3,3): error TS1235: A namespace declaration is only allowed at the top level of a namespace or module.",
      "a.ts(8,11): error TS2434: A namespace declaration cannot be located prior to a class or function with which it is merged.",
    ],
  },
  {
    name: "type parameters in defaults",
    files: {
      "a.ts": `export type A<T = T, T = number> = T;
export type B<T, U = T, T = string> = U;
export type C<T = U, U = T> = [T, U];
`,
    },
    errors: [
      "a.ts(1,19): error TS2744: Type parameter defaults can only reference previously declared type parameters.",
      "a.ts(1,22): error TS2300: Duplicate identifier 'T'.",
      "a.ts(2,22): error TS2744: Type parameter defaults can only reference previously declared type parameters.",
      "a.ts(2,25): error TS2300: Duplicate identifier 'T'.",
      "a.ts(3,19): error TS2744: Type parameter defaults can only reference previously declared type parameters.",
    ],
  },
  {
    name: "a variable declared again by a for-in statement",
    files: {
      "a.ts": `export {};
var a = "";
for (var a = 1 in {}) {}
for (var b = 1 in {}) {}
var c: string;
for (var c = missing in {}) {}
`,
    },
    errors: [
      "a.ts(3,10): error TS1189: The variable declaration of a 'for...in' statement cannot have an initializer.",
      "a.ts(3,10): error TS2322: Type 'number' is not assignable to type 'string'.",
      "a.ts(4,10): error TS1189: The variable declaration of a 'for...in' statement cannot have an initializer.",
      "a.ts(6,10): error TS1189: The variable declaration of a 'for...in' statement cannot have an initializer.",
      "a.ts(6,14): error TS2304: Cannot find name 'missing'.",
    ],
  },
];

test.concurrent.each(cases)("$name", async ({ files, errors }) => {
  using dir = tempDir("check-declarations-that-share-a-name", {
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect((stdout + stderr).split(/\r?\n/).filter(line => line.includes(": error TS"))).toEqual(errors);
  expect(exitCode).toBe(1);
});
