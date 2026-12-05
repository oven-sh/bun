// An import or an export list in a function isn't checked, so its circular definition is only reported where something else
// resolves the alias. A namespace's `export =` isn't checked either, so a cycle of aliases isn't entered there.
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

type Case = { name: string; a: string; errors: string[] };
// The errors are those of TypeScript 7.0.2.
const cases: Case[] = [
  {
    name: "an export list in a function, and a captured variable of the file",
    a: `export {};
let q = 1;
q = 2;
const read = () => q;
function g() {
  export { a };
}
`,
    errors: [
      "a.ts(6,3): error TS1233: An export declaration can only be used at the top level of a namespace or module.",
      "a.ts(6,12): error TS2303: Circular definition of import alias 'a'.",
    ],
  },
  {
    name: "an export list in a function, and a captured parameter",
    a: `export {};
function g(p: number | string) {
  export { a };
  return () => p;
}
`,
    errors: [
      "a.ts(3,3): error TS1233: An export declaration can only be used at the top level of a namespace or module.",
      "a.ts(3,12): error TS2303: Circular definition of import alias 'a'.",
    ],
  },
  {
    name: "an export list in a function whose names refer to each other, and a captured variable",
    a: `export {};
let q: number | string = 1;
{
  const read = () => q;
}
function g() {
  export { x as a, a as x };
}
`,
    errors: [
      "a.ts(7,3): error TS1233: An export declaration can only be used at the top level of a namespace or module.",
      "a.ts(7,12): error TS2303: Circular definition of import alias 'a'.",
      "a.ts(7,20): error TS2303: Circular definition of import alias 'x'.",
    ],
  },
  {
    name: "an import alias that an export list names, and a captured variable",
    a: `export {};
let q: number | string = 1;
if (q) {
  const read = () => q;
}
function g() {
  import a = b;
  import b = a;
  export { a as c };
}
`,
    errors: [
      "a.ts(7,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(7,3): error TS2303: Circular definition of import alias 'a'.",
      "a.ts(8,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(8,3): error TS2303: Circular definition of import alias 'b'.",
      "a.ts(9,3): error TS1233: An export declaration can only be used at the top level of a namespace or module.",
    ],
  },
  {
    name: "an export list in a function, and a variable that isn't captured",
    a: `export {};
let q = 1;
q = 2;
q;
function g() {
  export { a };
}
`,
    errors: [
      "a.ts(6,3): error TS1233: An export declaration can only be used at the top level of a namespace or module.",
    ],
  },
  {
    name: "an export list in a function, and a captured variable of another function",
    a: `export {};
function h(p: number | string) {
  p = 1;
  return () => p;
}
function g() {
  export { a };
}
`,
    errors: [
      "a.ts(7,3): error TS1233: An export declaration can only be used at the top level of a namespace or module.",
    ],
  },
  {
    name: "a class expression in a message",
    a: `export {};
function g() {
  import a = a;
  f(class {});
}
function f(x: 1) {
  return 1;
}
`,
    errors: [
      "a.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(3,3): error TS2303: Circular definition of import alias 'a'.",
      "a.ts(4,5): error TS2345: Argument of type 'typeof (Anonymous class)' is not assignable to parameter of type '1'.",
    ],
  },
  {
    name: "a class expression in a message in a block in a method",
    a: `export {};
class C {
  m() {
    import a = a;
    {
      f(class {});
    }
  }
}
function f(x: 1) {
  return 1;
}
`,
    errors: [
      "a.ts(4,5): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(4,5): error TS2303: Circular definition of import alias 'a'.",
      "a.ts(6,9): error TS2345: Argument of type 'typeof (Anonymous class)' is not assignable to parameter of type '1'.",
    ],
  },
  {
    name: "an object literal in a message, whose type names a class",
    a: `export {};
class D {
  z = 1;
}
function g() {
  import a = a;
  f({ d: new D() });
}
function f(x: 1) {
  return 1;
}
`,
    errors: [
      "a.ts(6,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(6,3): error TS2303: Circular definition of import alias 'a'.",
      "a.ts(7,5): error TS2345: Argument of type '{ d: D; }' is not assignable to parameter of type '1'.",
    ],
  },
  {
    name: "a function in a message, whose type names a class",
    a: `export {};
class D {
  z = 1;
}
function g() {
  import a = a;
  f(() => new D());
}
function f(x: 1) {
  return 1;
}
`,
    errors: [
      "a.ts(6,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(6,3): error TS2303: Circular definition of import alias 'a'.",
      "a.ts(7,5): error TS2345: Argument of type '() => D' is not assignable to parameter of type '1'.",
    ],
  },
  {
    name: "a class expression in a message, and an alias of a namespace that isn't found",
    a: `export {};
function g() {
  import a = missing.b;
  f(class {});
}
function f(x: 1) {
  return 1;
}
`,
    errors: [
      "a.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(3,14): error TS2503: Cannot find namespace 'missing'.",
      "a.ts(4,5): error TS2345: Argument of type 'typeof (Anonymous class)' is not assignable to parameter of type '1'.",
    ],
  },
  {
    name: "a class expression in a message, and aliases of each other",
    a: `export {};
function g() {
  import a = b;
  import b = a;
  f(class {});
}
function f(x: 1) {
  return 1;
}
`,
    errors: [
      "a.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(3,3): error TS2303: Circular definition of import alias 'a'.",
      "a.ts(4,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(4,3): error TS2303: Circular definition of import alias 'b'.",
      "a.ts(5,5): error TS2345: Argument of type 'typeof (Anonymous class)' is not assignable to parameter of type '1'.",
    ],
  },
  {
    name: "a named class in a message",
    a: `export {};
function g() {
  import a = a;
  class D {}
  f(D);
}
function f(x: 1) {
  return 1;
}
`,
    errors: [
      "a.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(5,5): error TS2345: Argument of type 'typeof D' is not assignable to parameter of type '1'.",
    ],
  },
  {
    name: "a class expression in a message that is printed while another one is",
    a: `export {};
class C {
  [k: string]: 1;
  m() {
    import a = a;
    return f(class {});
  }
}
function f(x: 1) {
  return 1;
}
`,
    errors: [
      "a.ts(4,3): error TS2411: Property 'm' of type '() => number' is not assignable to 'string' index type '1'.",
      "a.ts(5,5): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(6,14): error TS2345: Argument of type 'typeof (Anonymous class)' is not assignable to parameter of type '1'.",
    ],
  },
  {
    name: "a class expression in a message outside the function",
    a: `export {};
function g() {
  import a = a;
}
f(class {});
function f(x: 1) {
  return 1;
}
`,
    errors: [
      "a.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(5,3): error TS2345: Argument of type 'typeof (Anonymous class)' is not assignable to parameter of type '1'.",
    ],
  },
  {
    name: "a missing name after `export =` in a namespace in a function",
    a: `export {};
function g() {
  namespace N {
    export = missing;
  }
  import a = N.b;
}
`,
    errors: [
      "a.ts(3,3): error TS1235: A namespace declaration is only allowed at the top level of a namespace or module.",
      "a.ts(4,5): error TS1063: An export assignment cannot be used in a namespace.",
      "a.ts(6,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
    ],
  },
  {
    name: "a missing namespace after `export =` in a namespace in a method",
    a: `export {};
class C {
  m() {
    namespace N {
      export = missing.x;
    }
    import a = N.b;
  }
}
`,
    errors: [
      "a.ts(4,5): error TS1235: A namespace declaration is only allowed at the top level of a namespace or module.",
      "a.ts(5,7): error TS1063: An export assignment cannot be used in a namespace.",
      "a.ts(7,5): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
    ],
  },
  {
    name: "a missing name after `export =` in a merged namespace in a function",
    a: `export {};
function g() {
  namespace N {
    export = missing;
  }
  namespace N {
    let y = 1;
  }
  import a = N.b;
}
`,
    errors: [
      "a.ts(3,3): error TS1235: A namespace declaration is only allowed at the top level of a namespace or module.",
      "a.ts(4,5): error TS1063: An export assignment cannot be used in a namespace.",
      "a.ts(6,3): error TS1235: A namespace declaration is only allowed at the top level of a namespace or module.",
      "a.ts(9,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
    ],
  },
  {
    name: "an alias of a member after `export =` in the namespace",
    a: `export {};
namespace N {
  export = a;
}
import a = N.b;
`,
    errors: [
      "a.ts(3,3): error TS1063: An export assignment cannot be used in a namespace.",
      "a.ts(3,3): error TS2303: Circular definition of import alias 'a'.",
      "a.ts(5,1): error TS2303: Circular definition of import alias 'a'.",
      "a.ts(5,14): error TS2694: Namespace 'N' has no exported member 'b'.",
    ],
  },
];

test.concurrent.each(cases)("$name", async ({ a, errors }) => {
  using dir = tempDir("check-aliases-that-lookups-resolve", {
    "a.ts": a,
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
