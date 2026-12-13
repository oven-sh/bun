// An import in a function isn't checked, so its circular definition is only reported where something else resolves the alias.
// What a namespace's `export =` exports is checked since TypeScript 7.1: an alias is resolved where the namespace is,
// and a name that isn't found resolves the aliases around it. The `export =` itself has no target there, so the
// namespace exports no value and no cycle of aliases goes through it.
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

type Case = { name: string; a: string; errors: string[]; options?: object };
// The errors are those of TypeScript 7.0.2, and those of 7.1 where a namespace has `export =`.
const cases: Case[] = [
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
      "a.ts(4,14): error TS2304: Cannot find name 'missing'.",
      "a.ts(6,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(6,16): error TS2694: Namespace 'N' has no exported member 'b'.",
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
      "a.ts(5,16): error TS2304: Cannot find name 'missing'.",
      "a.ts(7,5): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(7,18): error TS2694: Namespace 'N' has no exported member 'b'.",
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
      "a.ts(4,14): error TS2304: Cannot find name 'missing'.",
      "a.ts(6,3): error TS1235: A namespace declaration is only allowed at the top level of a namespace or module.",
      "a.ts(9,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(9,16): error TS2694: Namespace 'N' has no exported member 'b'.",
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
      "a.ts(5,14): error TS2694: Namespace 'N' has no exported member 'b'.",
    ],
  },
  {
    name: "an alias of a member before `export =` in the namespace",
    a: `export {};
import a = N.b;
namespace N {
  export = a;
}
`,
    errors: [
      "a.ts(2,14): error TS2694: Namespace 'N' has no exported member 'b'.",
      "a.ts(4,3): error TS1063: An export assignment cannot be used in a namespace.",
    ],
  },
  {
    name: "a member of the namespace that `export =` in another namespace names",
    a: `export {};
namespace M {
  export const y = 1;
}
namespace N {
  export = M;
}
import a = N.y;
const z = N.y;
`,
    errors: [
      "a.ts(6,3): error TS1063: An export assignment cannot be used in a namespace.",
      "a.ts(8,14): error TS2694: Namespace 'N' has no exported member 'y'.",
      "a.ts(9,13): error TS2339: Property 'y' does not exist on type 'typeof N'.",
    ],
  },
  {
    name: "aliases of each other beside `export =` in the namespace",
    a: `export {};
namespace N {
  export import c = a;
  export = c;
}
import a = N.c;
`,
    errors: [
      "a.ts(3,3): error TS2303: Circular definition of import alias 'c'.",
      "a.ts(4,3): error TS1063: An export assignment cannot be used in a namespace.",
      "a.ts(6,1): error TS2303: Circular definition of import alias 'a'.",
      "a.ts(6,14): error TS2694: Namespace 'N' has no exported member 'c'.",
    ],
  },
  {
    name: "an unused type that `export =` in its namespace names",
    options: { noUnusedLocals: true },
    a: `export namespace N {
  interface I {}
  export = I;
  export const q = missing;
}
`,
    errors: [
      "a.ts(2,13): error TS6196: 'I' is declared but never used.",
      "a.ts(3,3): error TS1063: An export assignment cannot be used in a namespace.",
      "a.ts(4,20): error TS2304: Cannot find name 'missing'.",
    ],
  },
  {
    name: "an alias that `export =` in a namespace resolves first",
    a: `export {};
namespace N {
  export = a;
}
import b = missing.x;
import a = b.y;
`,
    errors: [
      "a.ts(3,3): error TS1063: An export assignment cannot be used in a namespace.",
      "a.ts(5,12): error TS2304: Cannot find name 'missing'.",
      "a.ts(5,12): error TS2503: Cannot find namespace 'missing'.",
    ],
  },
  {
    name: "an alias that `export default` in a namespace resolves first",
    a: `export {};
namespace N {
  export default a;
}
import b = missing.x;
import a = b.y;
`,
    errors: [
      "a.ts(3,3): error TS1319: A default export can only be used in an ECMAScript-style module.",
      "a.ts(5,12): error TS2304: Cannot find name 'missing'.",
      "a.ts(5,12): error TS2503: Cannot find namespace 'missing'.",
    ],
  },
];

test.concurrent.each(cases)("$name", async ({ a, errors, options }) => {
  using dir = tempDir("check-aliases-that-lookups-resolve", {
    "a.ts": a,
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, ...options } }),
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
