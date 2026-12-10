// To resolve what a misplaced `export =` exports, TypeScript checks a path that fails past its first name, and a class expression,
// without its members unless an import gets there first. `bun check` always checks what it exports, except a name that's found.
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

type Case = { name: string; files: Record<string, string>; errors: string[] };
// The other errors are those of TypeScript 7.0.2.
const cases: Case[] = [
  {
    name: "a missing property of an object",
    files: { "a.ts": "export {};\nconst c = { a: 1 };\n{ export = c.z; }\n" },
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,14): error TS2339: Property 'z' does not exist on type '{ a: number; }'.",
    ],
  },
  {
    name: "a missing property of a property",
    files: { "a.ts": "export {};\nconst c = { a: 1 };\n{ export = c.a.z; }\n" },
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,16): error TS2339: Property 'z' does not exist on type 'number'.",
    ],
  },
  {
    name: "a missing member of a namespace",
    files: { "a.ts": "export {};\nnamespace N { export const a = 1; }\nif (1) { export = N.z; }\n" },
    errors: [
      "a.ts(3,10): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,21): error TS2339: Property 'z' does not exist on type 'typeof N'.",
    ],
  },
  {
    name: "a missing member of an enum",
    files: { "a.ts": "export {};\nenum E { A }\n{ export = E.q; }\n" },
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,14): error TS2339: Property 'q' does not exist on type 'typeof E'.",
    ],
  },
  {
    name: "a private property",
    files: { "a.ts": "export {};\nclass C { private static v = 1; }\n{ export = C.v; }\n" },
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,14): error TS2341: Property 'v' is private and only accessible within class 'C'.",
    ],
  },
  {
    name: "a value of type unknown",
    files: { "a.ts": "export {};\nlet u: unknown;\n{ export = u.z; }\n" },
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,12): error TS18046: 'u' is of type 'unknown'.",
    ],
  },
  {
    name: "a property that exists",
    files: { "a.ts": "export {};\nconst c = { a: 1 };\n{ export = c.a; }\n" },
    errors: ["a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration."],
  },
  {
    name: "in a function",
    files: { "a.ts": "export {};\nconst c = { a: 1 };\nfunction f() { export = c.z; }\n" },
    errors: [
      "a.ts(3,16): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,27): error TS2339: Property 'z' does not exist on type '{ a: number; }'.",
    ],
  },
  {
    name: "a class that extends a missing name",
    files: { "a.ts": "export {};\n{ export = class extends Missing {}; }\n" },
    errors: [
      "a.ts(2,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(2,26): error TS2304: Cannot find name 'Missing'.",
    ],
  },
  {
    name: "a class that extends a missing property",
    files: { "a.ts": "export {};\nconst c = { a: 1 };\n{ export = class extends c.z {}; }\n" },
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,28): error TS2339: Property 'z' does not exist on type '{ a: number; }'.",
    ],
  },
  {
    name: "a class that implements a missing name",
    files: { "a.ts": "export {};\n{ export = class implements Missing {}; }\n" },
    errors: [
      "a.ts(2,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(2,29): error TS2304: Cannot find name 'Missing'.",
    ],
  },
  {
    name: "the members of a class",
    files: { "a.ts": 'export {};\n{ export = class { x: number = "a"; }; }\n' },
    errors: [
      "a.ts(2,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(2,20): error TS2322: Type 'string' is not assignable to type 'number'.",
    ],
  },
  {
    name: "the members of a class in a file that imports itself",
    files: { "a.ts": 'import * as self from "./a";\n{ export = class { x: number = "a"; }; }\n' },
    errors: [
      "a.ts(2,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(2,20): error TS2322: Type 'string' is not assignable to type 'number'.",
    ],
  },
  {
    name: "the members of a class in a file that another one imports",
    files: {
      "a.ts": 'export {};\n{ export = class { x: number = "a"; }; }\n',
      "0.ts": 'import * as a from "./a";\na;\n',
    },
    errors: [
      "a.ts(2,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(2,20): error TS2322: Type 'string' is not assignable to type 'number'.",
    ],
  },
  {
    name: "a missing property in a file that another one imports",
    files: {
      "a.ts": "export {};\nconst c = { a: 1 };\n{ export = c.z; }\n",
      "0.ts": 'import * as a from "./a";\na;\n',
    },
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,14): error TS2339: Property 'z' does not exist on type '{ a: number; }'.",
    ],
  },
  {
    name: "a message that discards the errors of a class",
    files: {
      "a.ts":
        'export {};\nfunction f(x: typeof f["a"]): x is Missing { return true; }\n{ export = class extends y {}; }\n',
    },
    errors: [
      "a.ts(2,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(2,24): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,26): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a message behind the class that discards them",
    files: {
      "a.ts":
        'export {};\n{ export = class extends y {}; }\nfunction f(x: typeof f["a"]): x is Missing { return true; }\n',
    },
    errors: [
      "a.ts(2,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(2,26): error TS2304: Cannot find name 'y'.",
      "a.ts(3,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(3,24): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
    ],
  },
  {
    name: "a missing name before that message",
    files: {
      "a.ts":
        'export {};\nmissing;\nfunction f(x: typeof f["a"]): x is Missing { return true; }\n{ export = class extends y {}; }\n',
    },
    errors: [
      "a.ts(2,1): error TS2304: Cannot find name 'missing'.",
      "a.ts(3,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(3,24): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(4,26): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a decorator of a field",
    files: { "a.ts": "export {};\nfunction d() {}\n{ export = class { @d x = 1 }; }\n" },
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,20): error TS1329: 'd' accepts too few arguments to be used as a decorator here. Did you mean to call it first and write '@d()'?",
    ],
  },
  {
    name: "decorators of methods",
    files: { "a.ts": "export {};\nconst d = 1;\n{ export = class { @d m() {} @d() static n() {} }; }\n" },
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,21): error TS1241: Unable to resolve signature of method decorator when called as an expression.",
      "a.ts(3,31): error TS2349: This expression is not callable.",
    ],
  },
  {
    name: "decorators of accessors",
    files: { "a.ts": "export {};\nconst d = 1;\n{ export = class { @d get g() { return 1; } @d accessor a = 1 }; }\n" },
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,21): error TS1241: Unable to resolve signature of method decorator when called as an expression.",
      "a.ts(3,46): error TS1240: Unable to resolve signature of property decorator when called as an expression.",
    ],
  },
  {
    name: "a decorator in front of modifiers",
    files: {
      "a.ts": "export {};\nconst d = 1;\n{ export = class extends Array { @d private static x = missing }; }\n",
    },
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,35): error TS1240: Unable to resolve signature of property decorator when called as an expression.",
      "a.ts(3,56): error TS2304: Cannot find name 'missing'.",
    ],
  },
  {
    name: "a decorator of a member and of the class",
    files: { "a.ts": "export {};\nconst d = 1;\n{ export = @d class { @d x = 1 }; }\n" },
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,13): error TS1238: Unable to resolve signature of class decorator when called as an expression.",
      "a.ts(3,24): error TS1240: Unable to resolve signature of property decorator when called as an expression.",
    ],
  },
  {
    name: "a decorator in front of a computed name",
    files: { "a.ts": "export {};\nfunction d() {}\n{ export = class { @d [missing]() {} }; }\n" },
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,20): error TS1329: 'd' accepts too few arguments to be used as a decorator here. Did you mean to call it first and write '@d()'?",
      "a.ts(3,24): error TS2304: Cannot find name 'missing'.",
    ],
  },
  {
    name: "a class that a file checked earlier imports",
    files: {
      "a.ts": "import './b';\nfunction d() {}\n{ export = class { @d x = 1; y = missing }; }\n",
      "b.ts": "import x from './a';\nx;\n",
    },
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,20): error TS1329: 'd' accepts too few arguments to be used as a decorator here. Did you mean to call it first and write '@d()'?",
      "a.ts(3,34): error TS2304: Cannot find name 'missing'.",
    ],
  },
  {
    name: "a class that a file checked later imports",
    files: {
      "a.ts": "import x from './b';\nx;\n",
      "b.ts": "import './a';\nfunction d() {}\n{ export = class { @d x = 1; y = missing }; }\n",
    },
    errors: [
      "b.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "b.ts(3,20): error TS1329: 'd' accepts too few arguments to be used as a decorator here. Did you mean to call it first and write '@d()'?",
      "b.ts(3,34): error TS2304: Cannot find name 'missing'.",
    ],
  },
  {
    name: "a class in a cycle of imports without names",
    files: {
      "a.ts": "import './b';\nfunction d() {}\n{ export = class { @d x = 1; y = missing }; }\n",
      "b.ts": "import './a';\nimport {} from './a';\nexport {};\n",
    },
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,20): error TS1329: 'd' accepts too few arguments to be used as a decorator here. Did you mean to call it first and write '@d()'?",
      "a.ts(3,34): error TS2304: Cannot find name 'missing'.",
    ],
  },
  {
    name: "a class whose type a file checked earlier imports",
    files: {
      "a.ts": "import './b';\nfunction d() {}\n{ export = class { @d x = 1; y = missing }; }\n",
      "b.ts": "export let x: import('./a');\n",
    },
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,20): error TS1329: 'd' accepts too few arguments to be used as a decorator here. Did you mean to call it first and write '@d()'?",
      "a.ts(3,34): error TS2304: Cannot find name 'missing'.",
    ],
  },
  {
    name: "a class that a file checked earlier exports again",
    files: {
      "a.ts": "import './b';\nfunction d() {}\n{ export = class { @d x = 1; y = missing }; }\n",
      "b.ts": "import './c';\nexport {};\n",
      "c.ts": "export { default as q } from './a';\n",
    },
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,20): error TS1329: 'd' accepts too few arguments to be used as a decorator here. Did you mean to call it first and write '@d()'?",
      "a.ts(3,34): error TS2304: Cannot find name 'missing'.",
    ],
  },
  {
    name: "a class that a file checked earlier imports through another one",
    files: {
      "a.ts": "import './b';\nimport './c';\nfunction d() {}\n{ export = class { @d x = 1; y = missing }; }\n",
      "b.ts": "import { q } from './c';\nq;\n",
      "c.ts": "export { default as q } from './a';\n",
    },
    errors: [
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(4,20): error TS1329: 'd' accepts too few arguments to be used as a decorator here. Did you mean to call it first and write '@d()'?",
      "a.ts(4,34): error TS2304: Cannot find name 'missing'.",
    ],
  },
  {
    name: "a class that the file itself imports",
    files: {
      "a.ts": "import x from './a';\nx;\nfunction d() {}\n{ export = class { @d x = 1; y = missing }; }\n",
    },
    errors: [
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(4,20): error TS1329: 'd' accepts too few arguments to be used as a decorator here. Did you mean to call it first and write '@d()'?",
      "a.ts(4,34): error TS2304: Cannot find name 'missing'.",
    ],
  },
  {
    name: "a class in a file that imports itself without names",
    files: {
      "a.ts": "import './a';\nfunction d() {}\n{ export = class { @d x = 1; y = missing }; }\n",
    },
    errors: [
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,20): error TS1329: 'd' accepts too few arguments to be used as a decorator here. Did you mean to call it first and write '@d()'?",
      "a.ts(3,34): error TS2304: Cannot find name 'missing'.",
    ],
  },
  {
    // Following every import from both of the others would take 2 ** 32 steps.
    name: "a class beside files that import a name from each other twice",
    files: {
      "a.ts": "import './b';\n{ export = class { m() {} }; }\n",
      "b.ts": "import { x } from './c';\nimport { x } from './c';\nimport './a';\nexport const b = 1;\n",
      "c.ts": "import { x } from './b';\nimport { x } from './b';\nexport const c = 1;\n",
    },
    errors: [
      "a.ts(2,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "b.ts(1,10): error TS2300: Duplicate identifier 'x'.",
      "b.ts(1,10): error TS2303: Circular definition of import alias 'x'.",
      "b.ts(1,10): error TS2459: Module '\"./c\"' declares 'x' locally, but it is not exported.",
      "b.ts(2,10): error TS2300: Duplicate identifier 'x'.",
      "b.ts(2,10): error TS2459: Module '\"./c\"' declares 'x' locally, but it is not exported.",
      "c.ts(1,10): error TS2300: Duplicate identifier 'x'.",
      "c.ts(1,10): error TS2303: Circular definition of import alias 'x'.",
      "c.ts(1,10): error TS2459: Module '\"./b\"' declares 'x' locally, but it is not exported.",
      "c.ts(2,10): error TS2300: Duplicate identifier 'x'.",
      "c.ts(2,10): error TS2459: Module '\"./b\"' declares 'x' locally, but it is not exported.",
    ],
  },
];

test.concurrent.each(cases)("$name", async ({ files, errors }) => {
  using dir = tempDir("check-misplaced-export-equals-expressions", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: Object.keys(files).sort() }),
    ...files,
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).split("\n").filter(line => line.includes(": error TS"));
  expect(told).toEqual(errors);
  expect(exitCode).toBe(1);
});
