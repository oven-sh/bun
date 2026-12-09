// The missing name of a misplaced `export =` is always reported. TypeScript 7.0 discards the error if something that it looks up two
// messages deep resolves the `export =` first.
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
};

type Case = { name: string; text: string; errors: string[] };
// The errors are those of TypeScript 7.0.2, and those that it discards.
const cases: Case[] = [
  {
    name: "a function with a `with` statement",
    text: `export {};
function f(x: typeof f['a']): x is Missing { function g() { with (z) 1 } return true; }
{ export = y; }
`,
    errors: [
      "a.ts(2,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(2,24): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
      "a.ts(2,61): error TS1101: 'with' statements are not allowed in strict mode.",
      "a.ts(2,61): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "a.ts(2,67): error TS2304: Cannot find name 'z'.",
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a `with` statement in a loop that doesn't end",
    text: `export {};
function f(x: typeof f['a']): x is Missing { try { for (;;) function g() { with (z) 1 } } catch { } finally { } }
{ export = y; }
`,
    errors: [
      "a.ts(2,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(2,24): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
      "a.ts(2,31): error TS2355: A function whose declared type is neither 'undefined', 'void', nor 'any' must return a value.",
      "a.ts(2,76): error TS1101: 'with' statements are not allowed in strict mode.",
      "a.ts(2,76): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "a.ts(2,82): error TS2304: Cannot find name 'z'.",
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "all of it in unreachable code",
    text: `export {};
for (; true; ) function f(x: typeof f['a']): x is Missing { try { for (;;) function g() { with (z) 1 } } catch { } finally { } }
for (const v of []) export = y;
`,
    errors: [
      "a.ts(2,27): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(2,39): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
      "a.ts(2,46): error TS2355: A function whose declared type is neither 'undefined', 'void', nor 'any' must return a value.",
      "a.ts(2,91): error TS1101: 'with' statements are not allowed in strict mode.",
      "a.ts(2,91): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "a.ts(2,97): error TS2304: Cannot find name 'z'.",
      "a.ts(3,21): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,30): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a missing name in a type that is printed two messages deep",
    text: `export {};
function f(x: typeof f['a']): x is Missing { return true; }
{ export = y; }
`,
    errors: [
      "a.ts(2,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(2,24): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "the same behind the statement",
    text: `export {};
{ export = y; }
function f(x: typeof f['a']): x is Missing { return true; }
`,
    errors: [
      "a.ts(2,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(2,12): error TS2304: Cannot find name 'y'.",
      "a.ts(3,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(3,24): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
    ],
  },
  {
    name: "no missing name in that type",
    text: `export {};
function f(x: typeof f['a']): void {}
{ export = y; }
`,
    errors: [
      "a.ts(2,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(2,24): error TS2339: Property 'a' does not exist on type '(x: any) => void'.",
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a missing name one message deep",
    text: `export {};
function f(): asserts x is (x: Missing) => Error {}
f.a;
{ export = y; }
`,
    errors: [
      "a.ts(2,23): error TS1225: Cannot find parameter 'x'.",
      "a.ts(2,32): error TS2304: Cannot find name 'Missing'.",
      "a.ts(3,3): error TS2339: Property 'a' does not exist on type '() => asserts x is (x: Missing) => Error'.",
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(4,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a missing name before it",
    text: `export {};
missing;
function f(x: typeof f['a']): x is Missing { return true; }
{ export = y; }
`,
    errors: [
      "a.ts(2,1): error TS2304: Cannot find name 'missing'.",
      "a.ts(3,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(3,24): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(4,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "an import of the file before it",
    text: `import * as self from "./a";
self;
function f(x: typeof f["a"]): x is Missing { return true; }
{ export = y; }
`,
    errors: [
      "a.ts(3,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(3,24): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(4,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "an import of the file behind it",
    text: `function f(x: typeof f["a"]): x is Missing { return true; }
import * as self from "./a";
self;
{ export = y; }
`,
    errors: [
      "a.ts(1,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(1,24): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(4,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "in unreachable code",
    text: `export {};
function f(x: typeof f['a']): x is Missing { return true; }
for (;;) {}
{ export = y; }
`,
    errors: [
      "a.ts(2,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(2,24): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(4,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a class that a message names as a namespace",
    text: `export {};
class C {
  static {
    function f(): (typeof f)["a"];
    function f(x: C.Z): any;
    function f(x?: any) {}
  }
}
{
  export = absent;
}
`,
    errors: [
      "a.ts(4,19): error TS2577: Return type annotation circularly references itself.",
      "a.ts(4,30): error TS2339: Property 'a' does not exist on type '{ (): any; (x: C.Z): any; }'.",
      "a.ts(10,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(10,12): error TS2304: Cannot find name 'absent'.",
    ],
  },
  {
    name: "an interface that a message names as a value",
    text: `export {};
interface I {}
class C {
  static {
    function f(): (typeof f)["a"];
    function f(x: typeof I): any;
    function f(x?: any) {}
  }
}
{
  export = absent;
}
`,
    errors: [
      "a.ts(5,19): error TS2577: Return type annotation circularly references itself.",
      "a.ts(5,30): error TS2339: Property 'a' does not exist on type '{ (): any; (x: any): any; }'.",
      "a.ts(6,26): error TS2693: 'I' only refers to a type, but is being used as a value here.",
      "a.ts(11,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(11,12): error TS2304: Cannot find name 'absent'.",
    ],
  },
  {
    name: "a misspelled name in a message",
    text: `export {};
type Letters = 1;
class C {
  static {
    function f(): (typeof f)["a"];
    function f(x: Leters): any;
    function f(x?: any) {}
  }
}
{
  export = absent;
}
`,
    errors: [
      "a.ts(5,19): error TS2577: Return type annotation circularly references itself.",
      "a.ts(5,30): error TS2339: Property 'a' does not exist on type '{ (): any; (x: Leters): any; }'.",
      "a.ts(11,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(11,12): error TS2304: Cannot find name 'absent'.",
    ],
  },
  {
    name: "a value that a message names as a type",
    text: `export {};
const v = 1;
class C {
  static {
    function f(): (typeof f)["a"];
    function f(x: v): any;
    function f(x?: any) {}
  }
}
{
  export = absent;
}
`,
    errors: [
      "a.ts(5,19): error TS2577: Return type annotation circularly references itself.",
      "a.ts(5,30): error TS2339: Property 'a' does not exist on type '{ (): any; (x: v): any; }'.",
      "a.ts(11,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(11,12): error TS2304: Cannot find name 'absent'.",
    ],
  },
  {
    name: "a namespace without the member that a message names",
    text: `export {};
namespace N { export type A = 1 }
class C {
  static {
    function f(): (typeof f)["a"];
    function f(x: N.B): any;
    function f(x?: any) {}
  }
}
{
  export = absent;
}
`,
    errors: [
      "a.ts(5,19): error TS2577: Return type annotation circularly references itself.",
      "a.ts(5,30): error TS2339: Property 'a' does not exist on type '{ (): any; (x: N.B): any; }'.",
      "a.ts(11,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(11,12): error TS2304: Cannot find name 'absent'.",
    ],
  },
  {
    name: "a path beside a class that a message names as a namespace",
    text: `export {};
class C {
  static {
    function f(): (typeof f)["a"];
    function f(x: C.Z): any;
    function f(x?: any) {}
  }
}
{
  export = absent.a;
}
`,
    errors: [
      "a.ts(4,19): error TS2577: Return type annotation circularly references itself.",
      "a.ts(4,30): error TS2339: Property 'a' does not exist on type '{ (): any; (x: C.Z): any; }'.",
      "a.ts(10,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(10,12): error TS2304: Cannot find name 'absent'.",
    ],
  },
];

test.concurrent.each(cases)("$name", async ({ text, errors }) => {
  using dir = tempDir("check-misplaced-export-equals-in-messages", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: ["a.ts"] }),
    "a.ts": text,
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).split("\n").filter(line => line.includes(": error TS"));
  expect(told).toEqual(errors);
  expect(exitCode).toBe(1);
});

type CaseOfTwoFiles = { name: string; a: string; b: string; errors: string[] };
// The imports of a.ts are checked before it, so the messages of b.ts come first.
const casesOfTwoFiles: CaseOfTwoFiles[] = [
  {
    name: "a message of a file that is checked first",
    a: `import './b';
{ export = y; }
`,
    b: `export {};
function f<T extends (typeof f)[''] = import('./a')>() {}
`,
    errors: [
      "a.ts(2,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(2,12): error TS2304: Cannot find name 'y'.",
      "b.ts(2,22): error TS2313: Type parameter 'T' has a circular constraint.",
      "b.ts(2,33): error TS2339: Property '' does not exist on type '<T = any>() => void'.",
    ],
  },
  {
    name: "an `import type` of the file before the message",
    a: `import './b';
{ export = y; }
`,
    b: `import type x from './a';
function f<T extends (typeof f)[''] = import('./a')>() {}
`,
    errors: [
      "a.ts(2,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(2,12): error TS2304: Cannot find name 'y'.",
      "b.ts(2,22): error TS2313: Type parameter 'T' has a circular constraint.",
      "b.ts(2,33): error TS2339: Property '' does not exist on type '<T = any>() => void'.",
    ],
  },
  {
    name: "an import type before the message",
    a: `import './b';
{ export = y; }
`,
    b: `export let x: typeof import('./a');
function f<T extends (typeof f)[''] = import('./a')>() {}
`,
    errors: [
      "a.ts(2,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(2,12): error TS2304: Cannot find name 'y'.",
      "b.ts(2,22): error TS2313: Type parameter 'T' has a circular constraint.",
      "b.ts(2,33): error TS2339: Property '' does not exist on type '<T = any>() => void'.",
    ],
  },
  {
    name: "an `import a = require()` before the message",
    a: `import './b';
{ export = y; }
`,
    b: `import x = require('./a');
function f<T extends (typeof f)[''] = import('./a')>() {}
`,
    errors: [
      "a.ts(2,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(2,12): error TS2304: Cannot find name 'y'.",
      `b.ts(1,1): error TS1202: Import assignment cannot be used when targeting ECMAScript modules. Consider using 'import * as ns from "mod"', 'import {a} from "mod"', 'import d from "mod"', or another module format instead.`,
      "b.ts(2,22): error TS2313: Type parameter 'T' has a circular constraint.",
      "b.ts(2,33): error TS2339: Property '' does not exist on type '<T = any>() => void'.",
    ],
  },
  {
    name: "an `export {} from` with a name before the message",
    a: `import './b';
{ export = y; }
`,
    b: `export { x } from './a';
function f<T extends (typeof f)[''] = import('./a')>() {}
`,
    errors: [
      "a.ts(2,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(2,12): error TS2304: Cannot find name 'y'.",
      `b.ts(1,10): error TS2305: Module '"./a"' has no exported member 'x'.`,
      "b.ts(2,22): error TS2313: Type parameter 'T' has a circular constraint.",
      "b.ts(2,33): error TS2339: Property '' does not exist on type '<T = any>() => void'.",
    ],
  },
  {
    name: "an `export {} from` without names before the message",
    a: `import './b';
{ export = y; }
`,
    b: `export {} from './a';
function f<T extends (typeof f)[''] = import('./a')>() {}
`,
    errors: [
      "a.ts(2,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(2,12): error TS2304: Cannot find name 'y'.",
      "b.ts(2,22): error TS2313: Type parameter 'T' has a circular constraint.",
      "b.ts(2,33): error TS2339: Property '' does not exist on type '<T = any>() => void'.",
    ],
  },
  {
    name: "an `export {} from` behind the message",
    a: `import './b';
{ export = y; }
`,
    b: `function f<T extends (typeof f)[''] = import('./a')>() {}
export { x } from './a';
`,
    errors: [
      "a.ts(2,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(2,12): error TS2304: Cannot find name 'y'.",
      "b.ts(1,22): error TS2313: Type parameter 'T' has a circular constraint.",
      "b.ts(1,33): error TS2339: Property '' does not exist on type '<T = any>() => void'.",
      `b.ts(2,10): error TS2305: Module '"./a"' has no exported member 'x'.`,
    ],
  },
  {
    name: "an `import a = require()` behind the message",
    a: `import './b';
{ export = y; }
`,
    b: `function f<T extends (typeof f)[''] = import('./a')>() {}
import x = require('./a');
`,
    errors: [
      "a.ts(2,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(2,12): error TS2304: Cannot find name 'y'.",
      "b.ts(1,22): error TS2313: Type parameter 'T' has a circular constraint.",
      "b.ts(1,33): error TS2339: Property '' does not exist on type '<T = any>() => void'.",
      `b.ts(2,1): error TS1202: Import assignment cannot be used when targeting ECMAScript modules. Consider using 'import * as ns from "mod"', 'import {a} from "mod"', 'import d from "mod"', or another module format instead.`,
    ],
  },
  {
    name: "an import of the namespace before a missing name in a message of the file",
    a: `import * as b from './b';
class C {
  static {
    function f(): (typeof f)["a"];
    function f(x: typeof missing): any;
    function f(x?: any) {}
  }
}
{
  export = absent;
}
`,
    b: `import * as a from './a';
export {};
`,
    errors: [
      "a.ts(4,19): error TS2577: Return type annotation circularly references itself.",
      "a.ts(4,30): error TS2339: Property 'a' does not exist on type '{ (): any; (x: any): any; }'.",
      "a.ts(5,26): error TS2304: Cannot find name 'missing'.",
      "a.ts(10,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(10,12): error TS2304: Cannot find name 'absent'.",
    ],
  },
  {
    name: "an import type before a missing name in a message of the file",
    a: `import * as b from './b';
class C {
  static {
    function f(): (typeof f)["a"];
    function f(x: typeof missing): any;
    function f(x?: any) {}
  }
}
{
  export = absent;
}
`,
    b: `export const x: typeof import('./a') = 1;
`,
    errors: [
      "a.ts(4,19): error TS2577: Return type annotation circularly references itself.",
      "a.ts(4,30): error TS2339: Property 'a' does not exist on type '{ (): any; (x: any): any; }'.",
      "a.ts(5,26): error TS2304: Cannot find name 'missing'.",
      "a.ts(10,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(10,12): error TS2304: Cannot find name 'absent'.",
    ],
  },
  {
    name: "an `import a = require()` before a missing name in a message of the file",
    a: `import * as b from './b';
class C {
  static {
    function f(): (typeof f)["a"];
    function f(x: typeof missing): any;
    function f(x?: any) {}
  }
}
{
  export = absent.x;
}
`,
    b: `import x = require('./a');
`,
    errors: [
      "a.ts(4,19): error TS2577: Return type annotation circularly references itself.",
      "a.ts(4,30): error TS2339: Property 'a' does not exist on type '{ (): any; (x: any): any; }'.",
      "a.ts(5,26): error TS2304: Cannot find name 'missing'.",
      "a.ts(10,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(10,12): error TS2304: Cannot find name 'absent'.",
      `b.ts(1,1): error TS1202: Import assignment cannot be used when targeting ECMAScript modules. Consider using 'import * as ns from "mod"', 'import {a} from "mod"', 'import d from "mod"', or another module format instead.`,
    ],
  },
  {
    name: "an import of a name before a missing name in a message of the file",
    a: `import * as b from './b';
class C {
  static {
    function f(): (typeof f)["a"];
    function f(x: typeof missing): any;
    function f(x?: any) {}
  }
}
{
  export = absent;
}
`,
    b: `import { x } from './a';
`,
    errors: [
      "a.ts(4,19): error TS2577: Return type annotation circularly references itself.",
      "a.ts(4,30): error TS2339: Property 'a' does not exist on type '{ (): any; (x: any): any; }'.",
      "a.ts(5,26): error TS2304: Cannot find name 'missing'.",
      "a.ts(10,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(10,12): error TS2304: Cannot find name 'absent'.",
      `b.ts(1,10): error TS2305: Module '"./a"' has no exported member 'x'.`,
    ],
  },
];

test.concurrent.each(casesOfTwoFiles)("$name", async ({ a, b, errors }) => {
  using dir = tempDir("check-misplaced-export-equals-in-messages", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: ["a.ts"] }),
    "a.ts": a,
    "b.ts": b,
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).split("\n").filter(line => line.includes(": error TS"));
  expect(told).toEqual(errors);
  expect(exitCode).toBe(1);
});
