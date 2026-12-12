// Statements where they aren't allowed.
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

// The errors are those of TypeScript 7.1. It checks what a misplaced `return` or `export default` contains, and under
// `noEmit` it reports the errors of declaration files only if there are no other errors.
test.concurrent.each<[string, object, Record<string, string>, string[]]>([
  [
    "unused exports in a block",
    { noUnusedLocals: true },
    {
      "main.ts": `{
  export function f() {}
  export class C {}
  export interface I {}
  export const c = 1;
  export default class D {}
}
export {};
`,
    },
    [
      "main.ts(2,3) TS1184",
      "main.ts(2,19) TS6133",
      "main.ts(3,3) TS1184",
      "main.ts(3,16) TS6196",
      "main.ts(4,3) TS1184",
      "main.ts(4,20) TS6196",
      "main.ts(5,3) TS1184",
      "main.ts(5,16) TS6133",
      "main.ts(6,3) TS1184",
      "main.ts(6,24) TS6196",
    ],
  ],
  [
    "exports of a module and of a namespace",
    { noUnusedLocals: true },
    {
      "main.ts": `export default function f() {}
export class C {}
namespace N { export function g() {} export interface I {} class H {} }
N;
`,
    },
    ["main.ts(3,66) TS6196"],
  ],
  // TypeScript 7.0.2 also reports TS9011 for each parameter, at (1,30) and (2,19).
  [
    "a parameter without a name",
    { isolatedDeclarations: true, declaration: true },
    {
      "main.ts": `export class C { constructor(  1) {} }
export function f(/* a */ "b"): void {}
`,
    },
    ["main.ts(1,32) TS1003", "main.ts(2,27) TS1003"],
  ],
  // TypeScript 7.0.2 doesn't report `third`: it looks at the value of a misplaced `return` only to infer a return
  // type, and nothing asks for that of `g`.
  [
    "a return statement in an ambient function",
    {},
    {
      "main.ts": `declare function f(): void {
  (() => { { return first } });
  (function () { if (1) { return second } });
  function g() { { return third } }
}
export {};
`,
    },
    [
      "main.ts(1,28) TS1183",
      "main.ts(2,10) TS1183",
      "main.ts(2,14) TS1036",
      "main.ts(2,21) TS2304",
      "main.ts(3,16) TS1183",
      "main.ts(3,27) TS1036",
      "main.ts(3,34) TS2304",
      "main.ts(4,16) TS1183",
      "main.ts(4,20) TS1036",
      "main.ts(4,27) TS2304",
    ],
  ],
  [
    "`export default` in a function that is called",
    {},
    {
      "main.ts": `function f() { export default missing }
f();
export {};
`,
    },
    ["main.ts(1,16) TS1258", "main.ts(1,31) TS2304"],
  ],
  [
    "`export default` in a function that isn't used",
    {},
    {
      "main.ts": `function f() { export default missing }
export {};
`,
    },
    ["main.ts(1,16) TS1258", "main.ts(1,31) TS2304"],
  ],
  [
    "`export default` without an expression",
    { isolatedDeclarations: true, declaration: true },
    {
      "main.ts": `export default ;
`,
    },
    ["main.ts(1,16) TS1109"],
  ],
  // TypeScript 7.0.2 also reports TS9039 for `missing`, at (1,30).
  [
    "two implementations, one behind the other",
    { isolatedDeclarations: true, declaration: true },
    {
      "main.ts": `export function f() { return missing }
export function f() { return [1, f] }
`,
    },
    [
      "main.ts(1,17) TS2323",
      "main.ts(1,17) TS2393",
      "main.ts(1,30) TS2304",
      "main.ts(2,17) TS2323",
      "main.ts(2,17) TS2393",
    ],
  ],
  [
    "two implementations apart",
    { isolatedDeclarations: true, declaration: true },
    {
      "main.ts": `export function f() { return missing }
const between = 1;
export function f() { return [1, between] }
`,
    },
    [
      "main.ts(1,17) TS2323",
      "main.ts(1,17) TS2393",
      "main.ts(1,30) TS2304",
      "main.ts(3,17) TS2323",
      "main.ts(3,17) TS2393",
    ],
  ],
  // TypeScript 7.0.2 also reports TS9039 for `missing`, at (1,31).
  [
    "two implementations of a method",
    { isolatedDeclarations: true, declaration: true },
    {
      "main.ts": `export class C { m() { return missing } m() { return [1, 2] } }
`,
    },
    ["main.ts(1,18) TS2393", "main.ts(1,31) TS2304", "main.ts(1,41) TS2393"],
  ],
  [
    "an implementation behind an overload",
    { isolatedDeclarations: true, declaration: true },
    {
      "main.ts": `export function f(a: string): void;
export function f(a: unknown) { return missing }
`,
    },
    ["main.ts(2,40) TS2304"],
  ],
  [
    "an awaited return value in an ambient function",
    {},
    {
      "main.ts": `declare function run(f: unknown): number;
declare function f(): void {
  run(async () => {
    if (1) {
      return await run(async () => missing);
    }
  });
}
export {};
`,
    },
    [
      "main.ts(2,28) TS1183",
      "main.ts(3,7) TS1040",
      "main.ts(3,19) TS1183",
      "main.ts(5,7) TS1036",
      "main.ts(5,24) TS1040",
      "main.ts(5,36) TS2304",
    ],
  ],
])("%s", async (_, options, files, errors) => {
  using dir = tempDir("check-misplaced-declarations", {
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, ...options } }),
  });
  const { stdout, stderr } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^(\w+\.ts)\((\d+),(\d+)\): error (TS\d+)/gm);
  const order = (a: string[], b: string[]) =>
    a[1] === b[1] ? +a[2] - +b[2] || +a[3] - +b[3] || (a[4] < b[4] ? -1 : 1) : a[1] < b[1] ? -1 : 1;
  const sorted = [...told].sort(order);
  expect(sorted.map(([, file, line, column, code]) => `${file}(${line},${column}) ${code}`)).toEqual(errors);
});
