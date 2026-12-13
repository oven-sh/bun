// A misplaced `export =` beside an exported type is a namespace too, for that type. If a value is exported as well, TypeScript
// doesn't resolve the `export =`, and only reports its missing name where something else in the program does. `bun check`
// always reports it.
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

type Case = { name: string; a: string; b?: string; errors: string[] };
// The other errors are those of TypeScript 7.0.2.
const cases: Case[] = [
  {
    name: "a class",
    a: `export class C {}
{
  export = y;
}
`,
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(3,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "an enum",
    a: `{
  export = y;
}
export enum E {
  A,
}
`,
    errors: [
      "a.ts(2,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(2,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(2,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a namespace with a value",
    a: `export namespace N {
  export const z = 1;
}
{
  export = y;
}
`,
    errors: [
      "a.ts(5,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(5,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(5,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a namespace of types",
    a: `export namespace N {
  export type T = 1;
}
{
  export = y;
}
`,
    errors: [
      "a.ts(5,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(5,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a constant and an interface",
    a: `export const c = 1;
export interface I {}
{
  export = y;
}
`,
    errors: [
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(4,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(4,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "an interface",
    a: `export interface I {}
{
  export = y;
}
`,
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a constant",
    a: `export const c = 1;
{
  export = y;
}
`,
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(3,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a class that is exported under its name",
    a: `class C {}
export { C };
{
  export = y;
}
`,
    errors: [
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(4,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(4,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a class, in unreachable code beside an import alias",
    a: `export class C {}
{
  while (true) {}
  {
    export = y;
    import x = z.a;
  }
}
`,
    errors: [
      "a.ts(5,5): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(5,5): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(5,14): error TS2304: Cannot find name 'y'.",
      "a.ts(6,5): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(6,16): error TS2503: Cannot find namespace 'z'.",
    ],
  },
  {
    name: "a class, where a name elsewhere is missing",
    a: `export class C {}
{
  export = y;
}
z;
`,
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(3,12): error TS2304: Cannot find name 'y'.",
      "a.ts(5,1): error TS2304: Cannot find name 'z'.",
    ],
  },
  {
    name: "a class, where a name in the same block is missing",
    a: `export class C {}
{
  export = y;
  y;
}
`,
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(3,12): error TS2304: Cannot find name 'y'.",
      "a.ts(4,3): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a class and a missing default",
    a: `export class C {}
{
  export default z;
  export = y;
}
`,
    errors: [
      "a.ts(3,3): error TS1258: A default export must be at the top level of a file or module declaration.",
      "a.ts(3,18): error TS2304: Cannot find name 'z'.",
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(4,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(4,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a class and a missing member of something exported",
    a: `export class C {}
const o = { a: 1 };
{
  export = o.b;
}
`,
    errors: [
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(4,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(4,14): error TS2339: Property 'b' does not exist on type '{ a: number; }'.",
    ],
  },
  {
    name: "a class and a class that extends a missing name",
    a: `export class C {}
{
  export = class extends y {};
}
`,
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(3,26): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a class and an import of the file itself",
    a: `export class C {}
{
  export = y;
}
import * as self from './a';
self;
`,
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(3,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a class and an `import()` of the file itself",
    a: `export class C {}
{
  export = y;
}
import('./a');
`,
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(3,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a class and an `export *` as a name of the file itself",
    a: `export class C {}
{
  export = y;
}
export * as self from './a';
`,
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(3,12): error TS2304: Cannot find name 'y'.",
      `a.ts(5,23): error TS2498: Module '"<dir>/a"' uses 'export =' and cannot be used with 'export *'.`,
    ],
  },
  {
    name: "a class, and an import cycle",
    a: `import { x } from './b';
export class C {}
{
  export = y;
}
x;
`,
    b: `import { C } from './a';
export const x = new C();
`,
    errors: [
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(4,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(4,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a class, and a file that imports it",
    a: `export class C {}
{
  export = y;
}
`,
    b: `import { C } from './a';
new C();
`,
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(3,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a class, a misplaced default export and a misplaced import alias",
    a: `export class C {}
{
  import a = o.d;
}
{
  export default x;
  export = y;
}
`,
    errors: [
      "a.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(3,14): error TS2503: Cannot find namespace 'o'.",
      "a.ts(6,3): error TS1258: A default export must be at the top level of a file or module declaration.",
      "a.ts(6,18): error TS2304: Cannot find name 'x'.",
      "a.ts(7,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(7,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(7,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a class that another file adds to, a misplaced default export and a misplaced import alias",
    a: `export class C {}
{
  import a = o.d;
}
{
  export default x;
  export = y;
}
`,
    b: `declare module './a' {
  class D {}
}
export {};
`,
    errors: [
      "a.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(3,14): error TS2503: Cannot find namespace 'o'.",
      "a.ts(6,3): error TS1258: A default export must be at the top level of a file or module declaration.",
      "a.ts(6,18): error TS2304: Cannot find name 'x'.",
      "a.ts(7,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(7,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(7,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a class, a misplaced default export and two misplaced import aliases",
    a: `export class C {}
{
  import a = o.d;
}
{
  export default x;
  import b = p.a;
  export = y.a.b;
}
`,
    errors: [
      "a.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(3,14): error TS2503: Cannot find namespace 'o'.",
      "a.ts(6,3): error TS1258: A default export must be at the top level of a file or module declaration.",
      "a.ts(6,18): error TS2304: Cannot find name 'x'.",
      "a.ts(7,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(7,14): error TS2503: Cannot find namespace 'p'.",
      "a.ts(8,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(8,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(8,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a class that another file adds to, a misplaced default export and two misplaced import aliases",
    a: `export class C {}
{
  import a = o.d;
}
{
  export default x;
  import b = p.a;
  export = y.a.b;
}
`,
    b: `declare module './a' {
  class D {}
}
export {};
`,
    errors: [
      "a.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(3,14): error TS2503: Cannot find namespace 'o'.",
      "a.ts(6,3): error TS1258: A default export must be at the top level of a file or module declaration.",
      "a.ts(6,18): error TS2304: Cannot find name 'x'.",
      "a.ts(7,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(7,14): error TS2503: Cannot find namespace 'p'.",
      "a.ts(8,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(8,3): error TS2309: An export assignment cannot be used in a module with other exported elements.",
      "a.ts(8,12): error TS2304: Cannot find name 'y'.",
    ],
  },
];

test.concurrent.each(cases)("$name", async ({ a, b, errors }) => {
  using dir = tempDir("check-misplaced-export-equals-beside-types", {
    "a.ts": a,
    ...(b === undefined ? {} : { "b.ts": b }),
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const output = (stdout + stderr).replaceAll("\\", "/").replaceAll(String(dir).replaceAll("\\", "/"), "<dir>");
  const told = [...output.matchAll(/^(\w+\.ts)\((\d+),(\d+)\): error .*$/gm)];
  const sorted = told.sort((x, y) =>
    x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : +x[2] - +y[2] || +x[3] - +y[3] || (x[0] < y[0] ? -1 : 1),
  );
  expect(sorted.map(([line]) => line)).toEqual(errors);
  expect(exitCode).toBe(1);
});
