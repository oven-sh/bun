// A name that is not found makes the checker resolve every import alias in reach. What such an alias depends on may be in
// progress, and then it is circular, unless an earlier name has resolved it.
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
    name: "an enum, behind a missing type",
    files: {
      "a.ts": `export {};
function f() {
  let y: Missing;
  enum E {
    A = x,
  }
  import x = E.a;
}
`,
    },
    errors: [
      "a.ts(3,10): error TS2304: Cannot find name 'Missing'.",
      "a.ts(7,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(7,3): error TS2303: Circular definition of import alias 'x'.",
      "a.ts(7,16): error TS2694: Namespace 'E' has no exported member 'a'.",
    ],
  },
  {
    name: "an enum, behind a missing namespace",
    files: {
      "a.ts": `export {};
function f() {
  import y = missing;
  enum E {
    A = x,
  }
  import x = E.a;
}
`,
    },
    errors: [
      "a.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(7,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(7,3): error TS2303: Circular definition of import alias 'x'.",
      "a.ts(7,16): error TS2694: Namespace 'E' has no exported member 'a'.",
    ],
  },
  {
    name: "a name assigned after a captured variable is used",
    files: {
      "a.ts": `export {};
let v;
function f() {
  class C<T = typeof v> extends Missing {}
  import x = C.a;
  y = 1;
}
`,
    },
    errors: [
      "a.ts(4,33): error TS2304: Cannot find name 'Missing'.",
      "a.ts(5,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(5,14): error TS2702: 'C' only refers to a type, but is being used as a namespace here.",
      "a.ts(6,3): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a name assigned by a loop",
    files: {
      "a.ts": `export {};
let v;
function f() {
  class C<T = typeof v> extends Missing {}
  import x = C.a;
  for (y of []) {}
}
`,
    },
    errors: [
      "a.ts(4,33): error TS2304: Cannot find name 'Missing'.",
      "a.ts(5,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(5,14): error TS2702: 'C' only refers to a type, but is being used as a namespace here.",
      "a.ts(6,8): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a name assigned in a nested function",
    files: {
      "a.ts": `export {};
let v;
function f() {
  class C<T = typeof v> extends Missing {}
  import x = C.a;
  () => { y++; };
}
`,
    },
    errors: [
      "a.ts(4,33): error TS2304: Cannot find name 'Missing'.",
      "a.ts(5,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(5,14): error TS2702: 'C' only refers to a type, but is being used as a namespace here.",
      "a.ts(6,11): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a name that is read",
    files: {
      "a.ts": `export {};
let v;
function f() {
  class C<T = typeof v> extends Missing {}
  import x = C.a;
  y;
}
`,
    },
    errors: [
      "a.ts(4,9): error TS2310: Type 'C<T>' recursively references itself as a base type.",
      "a.ts(4,9): error TS2506: 'C' is referenced directly or indirectly in its own base expression.",
      "a.ts(4,33): error TS2304: Cannot find name 'Missing'.",
      "a.ts(5,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(5,3): error TS2303: Circular definition of import alias 'x'.",
      "a.ts(5,14): error TS2702: 'C' only refers to a type, but is being used as a namespace here.",
      "a.ts(6,3): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a name assigned where a constant is captured",
    files: {
      "a.ts": `export {};
const v = 1;
function f() {
  class C<T = typeof v> extends Missing {}
  import x = C.a;
  y = 1;
}
`,
    },
    errors: [
      "a.ts(4,9): error TS2310: Type 'C<T>' recursively references itself as a base type.",
      "a.ts(4,9): error TS2506: 'C' is referenced directly or indirectly in its own base expression.",
      "a.ts(4,33): error TS2304: Cannot find name 'Missing'.",
      "a.ts(5,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(5,3): error TS2303: Circular definition of import alias 'x'.",
      "a.ts(5,14): error TS2702: 'C' only refers to a type, but is being used as a namespace here.",
      "a.ts(6,3): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a name assigned before a captured variable is used",
    files: {
      "a.ts": `export {};
let v;
function f() {
  class C extends Missing {}
  import x = C.a;
  y = v;
}
`,
    },
    errors: [
      "a.ts(4,9): error TS2310: Type 'C' recursively references itself as a base type.",
      "a.ts(4,9): error TS2506: 'C' is referenced directly or indirectly in its own base expression.",
      "a.ts(4,19): error TS2304: Cannot find name 'Missing'.",
      "a.ts(5,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(5,3): error TS2303: Circular definition of import alias 'x'.",
      "a.ts(5,14): error TS2702: 'C' only refers to a type, but is being used as a namespace here.",
      "a.ts(6,3): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a name assigned after a captured variable in the body of a with statement",
    files: {
      "a.ts": `export {};
let v;
with (1 as any) {
  v;
}
function f() {
  class C extends Missing {}
  import x = C.a;
  y = v;
}
`,
    },
    errors: [
      "a.ts(3,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "a.ts(3,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "a.ts(7,9): error TS2310: Type 'C' recursively references itself as a base type.",
      "a.ts(7,9): error TS2506: 'C' is referenced directly or indirectly in its own base expression.",
      "a.ts(7,19): error TS2304: Cannot find name 'Missing'.",
      "a.ts(8,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(8,3): error TS2303: Circular definition of import alias 'x'.",
      "a.ts(8,14): error TS2702: 'C' only refers to a type, but is being used as a namespace here.",
      "a.ts(9,3): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a name assigned where another alias is in reach",
    files: {
      "a.ts": `export {};
function g() {
  let v: string;
  y = 1;
  v;
}
function f() {
  class C extends Missing {}
  import x = C.a;
}
import z = missing.a;
`,
    },
    errors: [
      "a.ts(4,3): error TS2304: Cannot find name 'y'.",
      "a.ts(5,3): error TS2454: Variable 'v' is used before being assigned.",
      "a.ts(8,9): error TS2310: Type 'C' recursively references itself as a base type.",
      "a.ts(8,9): error TS2506: 'C' is referenced directly or indirectly in its own base expression.",
      "a.ts(8,19): error TS2304: Cannot find name 'Missing'.",
      "a.ts(9,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(9,3): error TS2303: Circular definition of import alias 'x'.",
      "a.ts(9,14): error TS2702: 'C' only refers to a type, but is being used as a namespace here.",
      "a.ts(11,12): error TS2503: Cannot find namespace 'missing'.",
    ],
  },
  {
    name: "a name assigned beside an alias in another function",
    files: {
      "a.ts": `export {};
function g() {
  let v: string;
  import z = missing.a;
  y = 1;
  v;
}
function f() {
  class C extends Missing {}
  import x = C.a;
}
`,
    },
    errors: [
      "a.ts(4,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(4,14): error TS2503: Cannot find namespace 'missing'.",
      "a.ts(5,3): error TS2304: Cannot find name 'y'.",
      "a.ts(6,3): error TS2454: Variable 'v' is used before being assigned.",
      "a.ts(9,9): error TS2310: Type 'C' recursively references itself as a base type.",
      "a.ts(9,9): error TS2506: 'C' is referenced directly or indirectly in its own base expression.",
      "a.ts(9,19): error TS2304: Cannot find name 'Missing'.",
      "a.ts(10,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(10,3): error TS2303: Circular definition of import alias 'x'.",
      "a.ts(10,14): error TS2702: 'C' only refers to a type, but is being used as a namespace here.",
    ],
  },
  {
    name: "a name assigned in the class that an alias depends on",
    files: {
      "a.ts": `export {};
let v: string;
v;
function f() {
  class C extends Missing {
    constructor() {
      super();
      y = 1;
    }
  }
  import x = C.a;
}
`,
    },
    errors: [
      "a.ts(3,1): error TS2454: Variable 'v' is used before being assigned.",
      "a.ts(5,9): error TS2310: Type 'C' recursively references itself as a base type.",
      "a.ts(5,9): error TS2506: 'C' is referenced directly or indirectly in its own base expression.",
      "a.ts(5,19): error TS2304: Cannot find name 'Missing'.",
      "a.ts(8,7): error TS2304: Cannot find name 'y'.",
      "a.ts(11,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(11,3): error TS2303: Circular definition of import alias 'x'.",
      "a.ts(11,14): error TS2702: 'C' only refers to a type, but is being used as a namespace here.",
    ],
  },
  {
    name: "a name assigned in the class that an alias depends on and behind it",
    files: {
      "a.ts": `export {};
let v: string;
v;
function f() {
  class C extends Missing {
    constructor() {
      super();
      y = 1;
    }
  }
  import x = C.a;
  w = 1;
}
`,
    },
    errors: [
      "a.ts(3,1): error TS2454: Variable 'v' is used before being assigned.",
      "a.ts(5,9): error TS2310: Type 'C' recursively references itself as a base type.",
      "a.ts(5,9): error TS2506: 'C' is referenced directly or indirectly in its own base expression.",
      "a.ts(5,19): error TS2304: Cannot find name 'Missing'.",
      "a.ts(8,7): error TS2304: Cannot find name 'y'.",
      "a.ts(11,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(11,3): error TS2303: Circular definition of import alias 'x'.",
      "a.ts(11,14): error TS2702: 'C' only refers to a type, but is being used as a namespace here.",
      "a.ts(12,3): error TS2304: Cannot find name 'w'.",
    ],
  },
  {
    name: "a name assigned behind an alias",
    files: {
      "a.ts": `export {};
let v: string;
v;
function f() {
  class C extends Missing {}
  import x = C.a;
  w = 1;
}
import z = missing.a;
`,
    },
    errors: [
      "a.ts(3,1): error TS2454: Variable 'v' is used before being assigned.",
      "a.ts(5,19): error TS2304: Cannot find name 'Missing'.",
      "a.ts(6,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(6,14): error TS2702: 'C' only refers to a type, but is being used as a namespace here.",
      "a.ts(7,3): error TS2304: Cannot find name 'w'.",
      "a.ts(9,12): error TS2503: Cannot find namespace 'missing'.",
    ],
  },
  {
    name: "a name assigned behind one of two aliases",
    files: {
      "a.ts": `export {};
let v: string;
v;
function f() {
  class C extends Missing {}
  import x = C.a;
  w = 1;
}
function g() {
  class D extends Missing {}
  import z = D.a;
}
`,
    },
    errors: [
      "a.ts(3,1): error TS2454: Variable 'v' is used before being assigned.",
      "a.ts(5,19): error TS2304: Cannot find name 'Missing'.",
      "a.ts(6,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(6,14): error TS2702: 'C' only refers to a type, but is being used as a namespace here.",
      "a.ts(7,3): error TS2304: Cannot find name 'w'.",
      "a.ts(10,9): error TS2310: Type 'D' recursively references itself as a base type.",
      "a.ts(10,9): error TS2506: 'D' is referenced directly or indirectly in its own base expression.",
      "a.ts(10,19): error TS2304: Cannot find name 'Missing'.",
      "a.ts(11,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(11,3): error TS2303: Circular definition of import alias 'z'.",
      "a.ts(11,14): error TS2702: 'D' only refers to a type, but is being used as a namespace here.",
    ],
  },
  {
    name: "a missing namespace, whose alias only an ambient enum names",
    files: {
      "a.ts": `import x = Missing.a;
declare enum E {
  A = x,
}
`,
    },
    errors: [
      "a.ts(1,12): error TS2503: Cannot find namespace 'Missing'.",
      "a.ts(3,7): error TS1066: In ambient enum declarations member initializer must be constant expression.",
    ],
  },
  {
    name: "a missing namespace, whose misplaced alias only an ambient class names",
    files: {
      "a.ts": `{
  import x = Missing.a;
}
declare class C extends x.b {}
`,
    },
    errors: [
      "a.ts(2,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "a.ts(2,14): error TS2503: Cannot find namespace 'Missing'.",
    ],
  },
  {
    name: "a missing namespace, whose alias only an ambient namespace exports",
    files: {
      "a.ts": `export {};
import x = Missing.a;
declare namespace N {
  export { x };
}
`,
    },
    errors: ["a.ts(2,12): error TS2503: Cannot find namespace 'Missing'."],
  },
  {
    name: "a missing namespace, whose alias is named as a value",
    files: {
      "a.ts": `import x = Missing.a;
enum E {
  A = x,
}
`,
    },
    errors: [
      "a.ts(1,12): error TS2304: Cannot find name 'Missing'.",
      "a.ts(1,12): error TS2503: Cannot find namespace 'Missing'.",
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
