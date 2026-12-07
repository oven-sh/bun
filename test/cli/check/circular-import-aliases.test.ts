// Import aliases whose targets lead back to them through the members of an enum.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["esnext", "dom"],
  types: [],
  skipLibCheck: true,
};
const misplaced = "error TS1232: An import declaration can only be used at the top level of a namespace or module.";

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  [
    "a call with a missing name in an enum whose alias a missing name resolves, in a script",
    `v2;
enum E65 {
  A = v3(),
  C = 'x' + v66,
}
{
  import v66 = E65.a;
}
`,
    [
      "main.ts(1,1): error TS2304: Cannot find name 'v2'.",
      "main.ts(3,7): error TS2304: Cannot find name 'v3'.",
      "main.ts(4,7): error TS18033: Type 'string' is not assignable to type 'number' as required for computed enum member values.",
      `main.ts(7,3): ${misplaced}`,
      "main.ts(7,20): error TS2694: Namespace 'E65' has no exported member 'a'.",
    ],
  ],
  [
    "a call with a missing name in an enum whose alias a missing name resolves, in a module",
    `export {};
missing;
enum E {
  A = other(),
  C = 'x' + a,
}
{
  import a = E.b;
}
`,
    [
      "main.ts(2,1): error TS2304: Cannot find name 'missing'.",
      "main.ts(4,7): error TS2304: Cannot find name 'other'.",
      "main.ts(5,7): error TS18033: Type 'string' is not assignable to type 'number' as required for computed enum member values.",
      `main.ts(8,3): ${misplaced}`,
      "main.ts(8,16): error TS2694: Namespace 'E' has no exported member 'b'.",
    ],
  ],
  [
    "a class that a call extends in an enum whose alias a missing name resolves",
    `for (const x of v2?.a) 1;
enum E65 {
  A = class extends v3() {},
  C = 'x' + v66,
}
try {
} catch {
  import v66 = E65.a;
}
`,
    [
      "main.ts(1,17): error TS2304: Cannot find name 'v2'.",
      "main.ts(3,7): error TS18033: Type 'typeof (Anonymous class)' is not assignable to type 'number' as required for computed enum member values.",
      "main.ts(3,21): error TS2304: Cannot find name 'v3'.",
      "main.ts(4,7): error TS18033: Type 'string' is not assignable to type 'number' as required for computed enum member values.",
      `main.ts(8,3): ${misplaced}`,
      "main.ts(8,20): error TS2694: Namespace 'E65' has no exported member 'a'.",
    ],
  ],
  [
    "an alias of an alias of a member that isn't in the enum that names it",
    `export {};
enum E {
  A,
  C = 'x' + a,
}
{
  import b = E.x;
  import a = b;
}
`,
    [
      "main.ts(4,7): error TS18033: Type 'string' is not assignable to type 'number' as required for computed enum member values.",
      `main.ts(7,3): ${misplaced}`,
      "main.ts(7,3): error TS2303: Circular definition of import alias 'b'.",
      "main.ts(7,16): error TS2694: Namespace 'E' has no exported member 'x'.",
      `main.ts(8,3): ${misplaced}`,
      "main.ts(8,3): error TS2303: Circular definition of import alias 'a'.",
    ],
  ],
  [
    "a class printed in a message while the alias around it is resolved",
    `export {};
declare function f(x: unknown): void;
missing;
enum E {
  A = class {},
  C = f(a),
}
{
  import a = E.x;
}
`,
    [
      "main.ts(3,1): error TS2304: Cannot find name 'missing'.",
      "main.ts(5,7): error TS18033: Type 'typeof (Anonymous class)' is not assignable to type 'number' as required for computed enum member values.",
      "main.ts(6,7): error TS18033: Type 'void' is not assignable to type 'number' as required for computed enum member values.",
      `main.ts(9,3): ${misplaced}`,
      "main.ts(9,3): error TS2303: Circular definition of import alias 'a'.",
      "main.ts(9,16): error TS2694: Namespace 'E' has no exported member 'x'.",
    ],
  ],
  [
    "an alias of a member of the alias that a printed class resolves",
    `export {};
enum E {
  A = class {},
  C = 'x' + a,
}
{
  import a = E.x;
  import b = a.y;
}
`,
    [
      "main.ts(3,7): error TS18033: Type 'typeof (Anonymous class)' is not assignable to type 'number' as required for computed enum member values.",
      "main.ts(4,7): error TS18033: Type 'string' is not assignable to type 'number' as required for computed enum member values.",
      `main.ts(7,3): ${misplaced}`,
      "main.ts(7,3): error TS2303: Circular definition of import alias 'a'.",
      "main.ts(7,16): error TS2694: Namespace 'E' has no exported member 'x'.",
      `main.ts(8,3): ${misplaced}`,
      "main.ts(8,3): error TS2303: Circular definition of import alias 'b'.",
    ],
  ],
  [
    "an alias before the enum, at the top of a file",
    `import a = E.b;
enum E {
  A = a,
}
`,
    [
      "main.ts(1,1): error TS2303: Circular definition of import alias 'a'.",
      "main.ts(1,12): error TS2450: Enum 'E' used before its declaration.",
      "main.ts(1,14): error TS2694: Namespace 'E' has no exported member 'b'.",
    ],
  ],
  [
    "an exported alias after the enum",
    `enum E {
  A = -a,
}
export import a = E.b;
`,
    [
      "main.ts(4,1): error TS2303: Circular definition of import alias 'a'.",
      "main.ts(4,21): error TS2694: Namespace 'E' has no exported member 'b'.",
    ],
  ],
  [
    "an alias that an ambient enum names",
    `declare enum E {
  A = a,
}
import a = E.b;
`,
    [
      "main.ts(2,7): error TS1066: In ambient enum declarations member initializer must be constant expression.",
      "main.ts(4,1): error TS2303: Circular definition of import alias 'a'.",
      "main.ts(4,14): error TS2694: Namespace 'E' has no exported member 'b'.",
    ],
  ],
  [
    "an alias that a constant enum names",
    `export {};
const enum E {
  A = a.c,
}
{
  import a = E.b;
}
`,
    [
      "main.ts(3,7): error TS2474: const enum member initializers must be constant expressions.",
      `main.ts(6,3): ${misplaced}`,
      "main.ts(6,3): error TS2303: Circular definition of import alias 'a'.",
      "main.ts(6,16): error TS2694: Namespace 'E' has no exported member 'b'.",
    ],
  ],
  [
    "an alias that's resolved before the call that names it",
    `namespace N {
  import a = E.b;
  enum E {
    A = a(),
  }
}
`,
    [
      "main.ts(2,14): error TS2450: Enum 'E' used before its declaration.",
      "main.ts(2,16): error TS2694: Namespace 'E' has no exported member 'b'.",
    ],
  ],
  [
    "an alias that a type resolves before the call that names it",
    `let x: a;
enum E {
  A = a(),
}
{
  import a = E.b;
}
`,
    [`main.ts(6,3): ${misplaced}`, "main.ts(6,16): error TS2694: Namespace 'E' has no exported member 'b'."],
  ],
  [
    "an alias in an object literal that a message prints",
    `enum E {
  A = { a },
}
import a = E.b;
`,
    [
      "main.ts(2,7): error TS18033: Type '{ a: any; }' is not assignable to type 'number' as required for computed enum member values.",
      "main.ts(2,9): error TS7022: 'a' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "main.ts(4,1): error TS2303: Circular definition of import alias 'a'.",
      "main.ts(4,14): error TS2694: Namespace 'E' has no exported member 'b'.",
    ],
  ],
])("%s", async (_, text, errors) => {
  using dir = tempDir("check-circular-import-aliases", {
    "main.ts": text,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^main\.ts\((\d+),(\d+)\): error .*$/gm);
  const sorted = [...told].sort((a, b) => +a[1] - +b[1] || +a[2] - +b[2] || (a[0] < b[0] ? -1 : 1));
  expect(sorted.map(([line]) => line)).toEqual(errors);
  expect(exitCode).toBe(1);
});
