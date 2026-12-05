// Import aliases where they aren't allowed, beside names that aren't found.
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
const misplaced = "error TS1232: An import declaration can only be used at the top level of a namespace or module.";

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  [
    "a name that only lacks its class, in a static block",
    `class C {
  static {
    for (;;) import v = w;
    arguments;
  }
}
`,
    [
      `main.ts(3,14): ${misplaced}`,
      "main.ts(4,5): error TS2662: Cannot find name 'arguments'. Did you mean the static member 'C.arguments'?",
    ],
  ],
  [
    "a static member and an instance member",
    `class C {
  static own = 1;
  field = 1;
  static {
    for (;;) import v = w;
    own;
  }
  method() {
    for (;;) import v = w;
    field;
  }
}
`,
    [
      `main.ts(5,14): ${misplaced}`,
      "main.ts(6,5): error TS2662: Cannot find name 'own'. Did you mean the static member 'C.own'?",
      `main.ts(9,14): ${misplaced}`,
      "main.ts(10,5): error TS2663: Cannot find name 'field'. Did you mean the instance member 'this.field'?",
    ],
  ],
  [
    "a name in the constraint of a type parameter, and the base of a class",
    `declare function d(): void;
function f<T extends ReturnType<typeof missing>>() {
  switch (1 as number) {
    case 1:
      @d()
      class C extends Missing {}
    default:
      import v = C.a;
  }
}
`,
    [
      "main.ts(2,40): error TS2304: Cannot find name 'missing'.",
      "main.ts(5,8): error TS1238: Unable to resolve signature of class decorator when called as an expression.",
      "main.ts(6,23): error TS2304: Cannot find name 'Missing'.",
      `main.ts(8,7): ${misplaced}`,
      "main.ts(8,18): error TS2702: 'C' only refers to a type, but is being used as a namespace here.",
    ],
  ],
  [
    "an enum with a member that is the alias",
    `function f() {
  while (missing) enum E { B = v }
  switch (other) {
    case 1:
      import v = E.a;
  }
}
`,
    [
      "main.ts(2,10): error TS2304: Cannot find name 'missing'.",
      "main.ts(3,11): error TS2304: Cannot find name 'other'.",
      `main.ts(5,7): ${misplaced}`,
      "main.ts(5,7): error TS2303: Circular definition of import alias 'v'.",
      "main.ts(5,20): error TS2694: Namespace 'E' has no exported member 'a'.",
    ],
  ],
  [
    "the same in a static block",
    `class C {
  static {
    if (missing) {
      enum E { A = v as A }
      while (true) import v = E.a;
    }
    if (() => other) {}
  }
}
`,
    [
      "main.ts(3,9): error TS2304: Cannot find name 'missing'.",
      `main.ts(5,20): ${misplaced}`,
      "main.ts(5,20): error TS2303: Circular definition of import alias 'v'.",
      "main.ts(5,33): error TS2694: Namespace 'E' has no exported member 'a'.",
      "main.ts(7,9): error TS2872: This kind of expression is always truthy.",
      "main.ts(7,15): error TS2304: Cannot find name 'other'.",
    ],
  ],
  [
    "an enum that needs the missing name for a value, and a misplaced default export",
    `export {};
enum E7 { A, B = missing as any }
{ export default E7.a; }
`,
    [
      "main.ts(2,18): error TS2304: Cannot find name 'missing'.",
      "main.ts(3,3): error TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(3,21): error TS2551: Property 'a' does not exist on type 'typeof E7'. Did you mean 'A'?",
    ],
  ],
  [
    "a missing name in an export, asked for by an import of the file itself",
    `import * as self from "./main";
{
  class C extends Missing {}
  import v = C.a;
}
export { other };
`,
    [
      "main.ts(3,19): error TS2304: Cannot find name 'Missing'.",
      "main.ts(4,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(4,14): error TS2702: 'C' only refers to a type, but is being used as a namespace here.",
      "main.ts(6,10): error TS2304: Cannot find name 'other'.",
    ],
  ],
  [
    "a missing name in an export before the class",
    `export { other };
{
  class C extends Missing {}
  import v = C.a;
}
`,
    [
      "main.ts(1,10): error TS2304: Cannot find name 'other'.",
      "main.ts(3,19): error TS2304: Cannot find name 'Missing'.",
      "main.ts(4,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(4,14): error TS2702: 'C' only refers to a type, but is being used as a namespace here.",
    ],
  ],
  [
    "a missing name in an import before the class",
    `import q = Other.a;
{
  class C extends Missing {}
  import v = C.a;
}
export {};
`,
    [
      "main.ts(1,12): error TS2503: Cannot find namespace 'Other'.",
      "main.ts(3,19): error TS2304: Cannot find name 'Missing'.",
      "main.ts(4,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(4,14): error TS2702: 'C' only refers to a type, but is being used as a namespace here.",
    ],
  ],
  [
    "a missing name in an export after the class",
    `{
  class C extends Missing {}
  import v = C.a;
}
export { other };
`,
    [
      "main.ts(2,9): error TS2310: Type 'C' recursively references itself as a base type.",
      "main.ts(2,9): error TS2506: 'C' is referenced directly or indirectly in its own base expression.",
      "main.ts(2,19): error TS2304: Cannot find name 'Missing'.",
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(3,3): error TS2303: Circular definition of import alias 'v'.",
      "main.ts(3,14): error TS2702: 'C' only refers to a type, but is being used as a namespace here.",
      "main.ts(5,10): error TS2304: Cannot find name 'other'.",
    ],
  ],
  [
    "a name in the body of a with",
    `declare const o: any;
function f() {
  import a = b.c;
  with (o) {
    a;
  }
}
`,
    [
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "a name in a with that declares a variable which is used",
    `declare const o: any;
function f() {
  import a = b.c;
  with (o) {
    var q = a;
  }
  q;
}
`,
    [
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(3,14): error TS2304: Cannot find name 'b'.",
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "a name in the body of a with beside a missing name",
    `declare const o: any;
function f() {
  import a = b.c;
  with (o) {
    a;
  }
  missing;
}
`,
    [
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "main.ts(7,3): error TS2304: Cannot find name 'missing'.",
    ],
  ],
  [
    "an import alias in the body of a with",
    `declare const o: any;
function f() {
  import a = b.c;
  with (o) {
    import z = a.y;
    z;
  }
}
`,
    [
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "a return in the body of a with",
    `declare const o: any;
function f() {
  import a = b.c;
  with (o) {
    return a;
  }
}
`,
    [
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "a return in the body of a with in a function that is called",
    `declare const o: any;
function f() {
  import a = b.c;
  with (o) {
    return a;
  }
}
f();
`,
    [
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(3,14): error TS2304: Cannot find name 'b'.",
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "a return of a missing name in the body of a with",
    `declare const o: any;
function f() {
  import a = b.c;
  with (o) {
    return missing;
  }
}
`,
    [
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "a missing name in a mapped type in the body of a with",
    `declare const o: any;
function f() {
  import a = b.c;
  with (o) {
    let x: { [K in keyof missing]: 1 };
  }
}
`,
    [
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "an assigned name in a with in a function that captures a variable",
    `declare const o: any;
function f() {
  let v;
  import a = b.c;
  with (o) {
    a = 1;
  }
  return () => v;
}
`,
    [
      "main.ts(4,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(4,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(5,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(5,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "an assigned name in a with in a function that captures nothing",
    `declare const o: any;
function f() {
  import a = b.c;
  with (o) {
    a = 1;
  }
}
`,
    [
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "an assigned name in a with before a function that is invoked at once",
    `declare const o: any;
function f() {
  import a = b.c;
  with (o) {
    a = 1;
  }
  let v: string | undefined = o;
  if (v) {
    (() => v.length)();
  }
}
`,
    [
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "an assigned name in a with beside a function declaration that captures a variable",
    `declare const o: any;
function f() {
  import a = b.c;
  with (o) {
    a = 1;
  }
  let v = 1;
  function g() {
    v;
  }
}
`,
    [
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "an assigned name in a with beside methods of a class declaration that capture a variable",
    `declare const o: any;
function f() {
  import a = b.c;
  with (o) {
    a = 1;
  }
  let v = 1;
  class C {
    constructor() {
      v;
    }
    method() {
      v;
    }
    get accessor() {
      return v;
    }
  }
}
`,
    [
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "an assigned name in a with beside a class expression whose constructor captures a variable",
    `declare const o: any;
function f() {
  import a = b.c;
  with (o) {
    a = 1;
  }
  let v = 1;
  return class {
    constructor() {
      v;
    }
  };
}
`,
    [
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "an assigned name in a with beside a class expression whose method captures a variable",
    `declare const o: any;
function f() {
  import a = b.c;
  with (o) {
    a = 1;
  }
  let v = 1;
  return class {
    method() {
      v;
    }
  };
}
`,
    [
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "an assigned name in a with beside an object whose accessor captures a variable",
    `declare const o: any;
function f() {
  import a = b.c;
  with (o) {
    a = 1;
  }
  let v = 1;
  return {
    get accessor() {
      return v;
    },
  };
}
`,
    [
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "an assigned name in a with before a variable that a function invoked at once uses",
    `declare const o: any;
function f() {
  import a = b.c;
  with (o) {
    a = 1;
  }
  let v = 1;
  (() => v)();
}
`,
    [
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "an assigned name in a with after a parameter is used",
    `declare const o: any;
function f(p: number) {
  (() => p)();
  import a = b.c;
  with (o) {
    a = 1;
  }
}
`,
    [
      "main.ts(4,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(5,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(5,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "an assigned name in a with before a parameter is used",
    `declare const o: any;
function f(p: number) {
  import a = b.c;
  with (o) {
    a = 1;
  }
  p;
}
`,
    [
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "an assigned name in a with before a static block uses a parameter",
    `declare const o: any;
function f(p: number) {
  import a = b.c;
  with (o) {
    a = 1;
  }
  class C {
    static {
      p;
    }
  }
}
`,
    [
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "an assigned name in a with before a parameter is assigned and used",
    `declare const o: any;
function f(p: number) {
  import a = b.c;
  with (o) {
    a = 1;
  }
  p = 1;
  p;
}
`,
    [
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "an assigned name in a with before a function that captures a constant",
    `declare const o: any;
function f() {
  const c: any = 1;
  import a = b.c;
  with (o) {
    a = 1;
  }
  return () => c;
}
`,
    [
      "main.ts(4,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(4,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(5,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(5,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "an assigned name in a with beside a function declaration with a constant condition",
    `declare const o: any;
function f(p: unknown) {
  import a = b.c;
  with (o) {
    a = 1;
  }
  function g() {
    const isString = typeof p === "string";
    if (isString) p;
  }
}
`,
    [
      "main.ts(3,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(4,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(4,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "an assigned name in a with before a function that captures a constant array that evolves",
    `declare const o: any;
function f() {
  const list = [];
  import a = b.c;
  with (o) {
    a = 1;
  }
  return () => list;
}
`,
    [
      "main.ts(3,9): error TS7034: Variable 'list' implicitly has type 'any[]' in some locations where its type cannot be determined.",
      "main.ts(4,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(5,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(5,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "main.ts(8,16): error TS7005: Variable 'list' implicitly has an 'any[]' type.",
    ],
  ],
  [
    "an assigned name in a with after a condition with a type annotation",
    `declare const o: any;
function f(p: number) {
  const isSet: any = o;
  if (isSet) p;
  import a = b.c;
  with (o) {
    a = 1;
  }
}
`,
    [
      "main.ts(5,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(6,3): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(6,3): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  ],
  [
    "an assigned name in a with in a loop, after a function invoked at once uses a variable before its declaration",
    `declare const o: any;
function f() {
  for (;;) {
    (() => v)();
    let v: string | number = 1;
    with (o) {
      a = 1;
    }
    import a = b.c;
  }
}
`,
    [
      "main.ts(4,12): error TS2448: Block-scoped variable 'v' used before its declaration.",
      "main.ts(4,12): error TS2454: Variable 'v' is used before being assigned.",
      "main.ts(6,5): error TS1101: 'with' statements are not allowed in strict mode.",
      "main.ts(6,5): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "main.ts(9,5): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "main.ts(9,16): error TS2503: Cannot find namespace 'b'.",
    ],
  ],
  [
    "a misplaced export of a name beside a missing name",
    `export {};
function f() {
  import a = b.c;
  export default a;
  missing;
}
`,
    [
      `main.ts(3,3): ${misplaced}`,
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(4,3): error TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(5,3): error TS2304: Cannot find name 'missing'.",
    ],
  ],
  [
    "a misplaced export of an expression beside a missing name",
    `export {};
function f() {
  import a = b.c;
  {
    namespace N.M {}
    export default (a?.x);
  }
  missing;
}
`,
    [
      `main.ts(3,3): ${misplaced}`,
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(5,5): error TS1235: A namespace declaration is only allowed at the top level of a namespace or module.",
      "main.ts(6,5): error TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(8,3): error TS2304: Cannot find name 'missing'.",
    ],
  ],
  [
    "a misplaced export of a member in a function whose type is printed",
    `export {};
function f() {
  import a = b.c;
  export default a.x;
}
const s: string = f;
`,
    [
      `main.ts(3,3): ${misplaced}`,
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(4,3): error TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(6,7): error TS2322: Type '{ (): void; default: any; }' is not assignable to type 'string'.",
    ],
  ],
  [
    "a misplaced export of an expression in a function whose type is printed",
    `export {};
function f() {
  import a = b.c;
  export default (a);
}
const s: string = f;
`,
    [
      `main.ts(3,3): ${misplaced}`,
      "main.ts(3,14): error TS2304: Cannot find name 'b'.",
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(4,3): error TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(6,7): error TS2322: Type '{ (): void; default: any; }' is not assignable to type 'string'.",
    ],
  ],
  [
    "a misplaced export = of the alias",
    `export {};
{
  import a = b.c;
  export = a;
}
`,
    [
      `main.ts(3,3): ${misplaced}`,
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
    ],
  ],
  [
    "a misplaced export = of an alias of a member",
    `export {};
namespace N {
  export const x = 1;
}
{
  import a = N.b;
  export = a;
}
`,
    [
      `main.ts(6,3): ${misplaced}`,
      "main.ts(6,16): error TS2694: Namespace 'N' has no exported member 'b'.",
      "main.ts(7,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
    ],
  ],
  [
    "an assigned name in a misplaced export in a function that captures a variable",
    `export {};
function f() {
  let v;
  import a = b.c;
  export default () => {
    a = 1;
  };
  return () => v;
}
`,
    [
      `main.ts(4,3): ${misplaced}`,
      "main.ts(4,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(5,3): error TS1258: A default export must be at the top level of a file or module declaration.",
    ],
  ],
  [
    "a misplaced export = in a method whose type is printed",
    `export {};
{
  import a = b.c;
  let b = 1;
}
const o = {
  m() {
    export = a;
  },
};
const s: string = o;
`,
    [
      `main.ts(3,3): ${misplaced}`,
      "main.ts(3,14): error TS2448: Block-scoped variable 'b' used before its declaration.",
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(8,5): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      `main.ts(11,7): error TS2322: Type '{ m: { (): void; "export=": any; }; }' is not assignable to type 'string'.`,
    ],
  ],
  [
    "a misplaced export = in a method that a missing member is asked of",
    `export {};
{
  import a = b.c;
  let b = 1;
}
const o = {
  m() {
    export = a;
  },
};
o.missing;
`,
    [
      `main.ts(3,3): ${misplaced}`,
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(8,5): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      `main.ts(11,3): error TS2339: Property 'missing' does not exist on type '{ m: { (): void; "export=": any; }; }'.`,
    ],
  ],
  [
    "a misplaced export = in an arrow function that a switch compares",
    `export {};
{
  import a = b.c;
  let b = 1;
}
const o = {
  m: () => {
    export = a;
  },
};
switch (o) {
  case 1:
}
`,
    [
      `main.ts(3,3): ${misplaced}`,
      "main.ts(3,14): error TS2448: Block-scoped variable 'b' used before its declaration.",
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(8,5): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      `main.ts(12,8): error TS2678: Type 'number' is not comparable to type '{ m: { (): void; "export=": any; }; }'.`,
    ],
  ],
  [
    "a misplaced export = in a function whose type is printed",
    `export {};
{
  import a = b.c;
  let b = 1;
}
function f() {
  export = a;
}
const s: string = f;
`,
    [
      `main.ts(3,3): ${misplaced}`,
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(7,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      `main.ts(9,7): error TS2322: Type '{ (): void; "export=": any; }' is not assignable to type 'string'.`,
    ],
  ],
  [
    "a misplaced default export in a function whose type is printed",
    `export {};
{
  import a = b.c;
  let b = 1;
}
function f() {
  export default a;
}
const s: string = f;
`,
    [
      `main.ts(3,3): ${misplaced}`,
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(7,3): error TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(9,7): error TS2322: Type '{ (): void; default: any; }' is not assignable to type 'string'.",
    ],
  ],
  [
    "a misplaced export = of a class in a method",
    `export {};
{
  import a = b.c;
  let b = 1;
}
const o = {
  m() {
    export = class {
      p = a;
    };
  },
};
`,
    [
      `main.ts(3,3): ${misplaced}`,
      "main.ts(3,14): error TS2448: Block-scoped variable 'b' used before its declaration.",
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(8,5): error TS1231: An export assignment must be at the top level of a file or module declaration.",
    ],
  ],
  [
    "a misplaced export = of a class in a function that isn't used",
    `export {};
{
  import a = b.c;
  let b = 1;
}
function f() {
  export = class {
    p = a;
  };
}
`,
    [
      `main.ts(3,3): ${misplaced}`,
      "main.ts(7,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
    ],
  ],
  [
    "a misplaced export = of a class in a function that a missing member is asked of",
    `export {};
{
  import a = b.c;
  let b = 1;
}
function f() {
  export = class {
    p = a;
  };
}
f.missing;
`,
    [
      `main.ts(3,3): ${misplaced}`,
      "main.ts(3,14): error TS2448: Block-scoped variable 'b' used before its declaration.",
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
      "main.ts(7,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      `main.ts(11,3): error TS2339: Property 'missing' does not exist on type '{ (): void; "export=": typeof (Anonymous class); }'.`,
    ],
  ],
  [
    "a misplaced export = of a class with a missing name in a method",
    `export {};
const o = {
  m() {
    export = class {
      p = missing;
    };
  },
};
`,
    [
      "main.ts(4,5): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "main.ts(5,11): error TS2304: Cannot find name 'missing'.",
    ],
  ],
  [
    "a misplaced export = of a class in parentheses in a method",
    `export {};
{
  import a = b.c;
  let b = 1;
}
const o = {
  m() {
    export = (class {
      p = a;
    });
  },
};
`,
    [
      `main.ts(3,3): ${misplaced}`,
      "main.ts(8,5): error TS1231: An export assignment must be at the top level of a file or module declaration.",
    ],
  ],
  [
    "an export list before the block with the import alias that it names",
    `export { a };
{
  import a = b.c;
}
`,
    [
      `main.ts(3,3): ${misplaced}`,
      "main.ts(3,14): error TS2304: Cannot find name 'b'.",
      "main.ts(3,14): error TS2503: Cannot find namespace 'b'.",
    ],
  ],
  [
    "an export list and a misplaced export = in a method before the block with the import alias that they name",
    `export { a };
class C {
  m() {
    export = a;
  }
}
{
  import a = b.c;
}
`,
    [
      "main.ts(4,5): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      `main.ts(8,3): ${misplaced}`,
      "main.ts(8,14): error TS2304: Cannot find name 'b'.",
      "main.ts(8,14): error TS2503: Cannot find namespace 'b'.",
    ],
  ],
])("%s", async (_, text, errors) => {
  using dir = tempDir("check-misplaced-import-aliases", {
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
