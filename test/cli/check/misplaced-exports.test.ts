// Exports in functions and blocks, where they aren't allowed.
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

// The errors are those of TypeScript 7.1. It checks the expression of a misplaced `export =` or `export default`.
test.concurrent.each<[string, object, string, string[]]>([
  [
    "a return in a namespace in a function",
    {},
    `function g() {
  return f;
  namespace N {
    return;
  }
  function f() {
    export = missing;
  }
}
`,
    [
      "main.ts(3,3): TS1235: A namespace declaration is only allowed at the top level of a namespace or module.",
      "main.ts(7,5): TS1231: An export assignment must be at the top level of a file or module declaration.",
      "main.ts(7,14): TS2304: Cannot find name 'missing'.",
    ],
  ],
  [
    "the type that such a function returns",
    {},
    `function g() {
  return 1;
  namespace N {
    return "a";
  }
}
const n: boolean = g();
`,
    [
      "main.ts(3,3): TS1235: A namespace declaration is only allowed at the top level of a namespace or module.",
      "main.ts(7,7): TS2322: Type 'number' is not assignable to type 'boolean'.",
    ],
  ],
  [
    "a method whose name is a symbol",
    {},
    `class C {
  [Symbol.iterator]() {
    export default missing;
  }
  m() {
    export default absent;
  }
}
const a: number = new C()[Symbol.iterator];
const b: number = new C().m;
`,
    [
      "main.ts(3,5): TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(3,20): TS2304: Cannot find name 'missing'.",
      "main.ts(6,5): TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(6,20): TS2304: Cannot find name 'absent'.",
      "main.ts(9,7): TS2322: Type '() => void' is not assignable to type 'number'.",
      "main.ts(10,7): TS2322: Type '{ (): void; default: any; }' is not assignable to type 'number'.",
    ],
  ],
  [
    "such a method of an object",
    {},
    `declare const k: unique symbol;
const o = {
  [k]() {
    export = missing;
  },
  m() {
    export = absent;
  },
};
const a: number = o[k];
const b: number = o.m;
`,
    [
      "main.ts(4,5): TS1231: An export assignment must be at the top level of a file or module declaration.",
      "main.ts(4,14): TS2304: Cannot find name 'missing'.",
      "main.ts(7,5): TS1231: An export assignment must be at the top level of a file or module declaration.",
      "main.ts(7,14): TS2304: Cannot find name 'absent'.",
      "main.ts(10,7): TS2322: Type '() => void' is not assignable to type 'number'.",
      "main.ts(11,7): TS2322: Type '{ (): void; \"export=\": any; }' is not assignable to type 'number'.",
    ],
  ],
  [
    "such a method of a generic class",
    {},
    `class C<T> implements C<any> {
  [Symbol.iterator]() {
    export default missing;
  }
}
`,
    [
      "main.ts(3,5): TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(3,20): TS2304: Cannot find name 'missing'.",
    ],
  ],
  [
    "a decorated method",
    {},
    `class C {
  @(() => ({ missing: 1 }))
  m() {
    export = absent;
  }
}
`,
    [
      "main.ts(2,4): TS1241: Unable to resolve signature of method decorator when called as an expression.",
      "main.ts(2,4): TS1270: Decorator function return type '{ missing: number; }' is not assignable to type 'void | (() => void)'.",
      "main.ts(4,5): TS1231: An export assignment must be at the top level of a file or module declaration.",
      "main.ts(4,14): TS2304: Cannot find name 'absent'.",
    ],
  ],
  [
    "a method whose decorator is a generic call",
    {},
    `declare function same<T>(value: T): T;
class C<T> {
  @same(x => 1)
  m(a: T) {
    export default 1;
  }
  @Object.freeze(x => 1)
  n() {
    export default 1;
  }
  @same(x => x)
  o<U>(a: U) {
    export default 1;
  }
}
`,
    [
      "main.ts(3,4): TS1270: Decorator function return type 'number' is not assignable to type 'void | ((a: T) => void)'.",
      "main.ts(5,5): TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(7,4): TS1270: Decorator function return type 'number' is not assignable to type 'void | (() => void)'.",
      "main.ts(9,5): TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(13,5): TS1258: A default export must be at the top level of a file or module declaration.",
    ],
  ],
  [
    "a method with a legacy decorator",
    { experimentalDecorators: true },
    `class C {
  @((t: any, k: any, d: any) => ({ missing: 1 }))
  m() {
    export = absent;
  }
}
`,
    [
      "main.ts(2,4): TS1270: Decorator function return type '{ missing: number; }' is not assignable to type 'void | TypedPropertyDescriptor<{ (): void; \"export=\": any; }>'.",
      "main.ts(4,5): TS1231: An export assignment must be at the top level of a file or module declaration.",
      "main.ts(4,14): TS2304: Cannot find name 'absent'.",
    ],
  ],
  [
    "a name that a misplaced export references",
    { noUnusedLocals: true },
    `{
  export class C {}
  class D {}
  export = C;
}
export {};
`,
    [
      "main.ts(2,3): TS1184: Modifiers cannot appear here.",
      "main.ts(3,9): TS6196: 'D' is declared but never used.",
      "main.ts(4,3): TS1231: An export assignment must be at the top level of a file or module declaration.",
    ],
  ],
  [
    "names that an unresolved name makes the checker resolve",
    { noUnusedLocals: true },
    `{
  class C {}
  class D {}
  class E {}
  export { C };
  export default D;
}
missing;
export {};
`,
    [
      "main.ts(4,9): TS6196: 'E' is declared but never used.",
      "main.ts(5,3): TS1233: An export declaration can only be used at the top level of a namespace or module.",
      "main.ts(6,3): TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(8,1): TS2304: Cannot find name 'missing'.",
    ],
  ],
  // TypeScript 7.0.2 also reports TS6196 for `C`, at (2,9). 7.1 checks the expression of a misplaced `export default`,
  // which reads `C`.
  [
    "names that nothing resolves",
    { noUnusedLocals: true },
    `{
  class C {}
  export { C };
  export default C;
}
export {};
`,
    [
      "main.ts(3,3): TS1233: An export declaration can only be used at the top level of a namespace or module.",
      "main.ts(4,3): TS1258: A default export must be at the top level of a file or module declaration.",
    ],
  ],
  [
    "an arrow function",
    {},
    `export {};
const f = () => {
  export = absent;
};
`,
    [
      "main.ts(3,3): TS1231: An export assignment must be at the top level of a file or module declaration.",
      "main.ts(3,12): TS2304: Cannot find name 'absent'.",
    ],
  ],
  [
    "a function expression that is returned",
    {},
    `export {};
function f() {
  return function () {
    export default absent;
  };
}
`,
    [
      "main.ts(4,5): TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(4,20): TS2304: Cannot find name 'absent'.",
    ],
  ],
  [
    "a method of an object literal",
    {},
    `export {};
const o = {
  m() {
    export = absent;
  },
};
`,
    [
      "main.ts(4,5): TS1231: An export assignment must be at the top level of a file or module declaration.",
      "main.ts(4,14): TS2304: Cannot find name 'absent'.",
    ],
  ],
  [
    "an argument",
    {},
    `export {};
declare function g(f: any): void;
g(x => {
  export = absent;
});
`,
    [
      "main.ts(3,3): TS7006: Parameter 'x' implicitly has an 'any' type.",
      "main.ts(4,3): TS1231: An export assignment must be at the top level of a file or module declaration.",
      "main.ts(4,12): TS2304: Cannot find name 'absent'.",
    ],
  ],
  [
    "a return in a namespace beside an arrow function",
    {},
    `export {};
function f() {
  namespace N {
    return;
  }
  return () => {
    export = absent;
  };
}
`,
    [
      "main.ts(3,3): TS1235: A namespace declaration is only allowed at the top level of a namespace or module.",
      "main.ts(7,5): TS1231: An export assignment must be at the top level of a file or module declaration.",
      "main.ts(7,14): TS2304: Cannot find name 'absent'.",
    ],
  ],
  [
    "a method that is declared twice",
    {},
    `export {};
class C {
  m() {
    export = absent;
  }
  x = 1;
  m() {}
}
const n: number = new C().m;
`,
    [
      "main.ts(3,3): TS2393: Duplicate function implementation.",
      "main.ts(4,5): TS1231: An export assignment must be at the top level of a file or module declaration.",
      "main.ts(4,14): TS2304: Cannot find name 'absent'.",
      "main.ts(7,3): TS2393: Duplicate function implementation.",
      "main.ts(9,7): TS2322: Type '{ (): void; (): void; \"export=\": any; }' is not assignable to type 'number'.",
    ],
  ],
  [
    "a method whose second declaration has a decorator",
    {},
    `export {};
declare function d(...a: any[]): any;
class C {
  m() {
    export = absent;
  }
  [k: string]: number;
  @d m() {}
}
`,
    [
      "main.ts(4,3): TS2393: Duplicate function implementation.",
      "main.ts(4,3): TS2411: Property 'm' of type '{ (): void; (): void; \"export=\": any; }' is not assignable to 'string' index type 'number'.",
      "main.ts(5,5): TS1231: An export assignment must be at the top level of a file or module declaration.",
      "main.ts(5,14): TS2304: Cannot find name 'absent'.",
      "main.ts(8,6): TS2393: Duplicate function implementation.",
    ],
  ],
  [
    "a static method that is declared twice",
    {},
    `export {};
class C {
  static m() {
    export default absent;
  }
  x = 1;
  static m() {}
}
const n: number = C.m;
`,
    [
      "main.ts(3,10): TS2393: Duplicate function implementation.",
      "main.ts(4,5): TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(4,20): TS2304: Cannot find name 'absent'.",
      "main.ts(7,10): TS2393: Duplicate function implementation.",
      "main.ts(9,7): TS2322: Type '{ (): void; (): void; default: any; }' is not assignable to type 'number'.",
    ],
  ],
  [
    "a method with a late-bound name that is declared twice",
    {},
    `export {};
const k = 'q';
class C {
  [k]() {
    export = absent;
  }
  x = 1;
  [k]() {}
}
const n: number = new C().q;
`,
    [
      "main.ts(4,3): TS2393: Duplicate function implementation.",
      "main.ts(5,5): TS1231: An export assignment must be at the top level of a file or module declaration.",
      "main.ts(5,14): TS2304: Cannot find name 'absent'.",
      "main.ts(8,3): TS2393: Duplicate function implementation.",
      "main.ts(10,7): TS2322: Type '{ (): void; (): void; }' is not assignable to type 'number'.",
    ],
  ],
  // TypeScript 7.0.2 doesn't report the TS1362. 7.1 checks the expression of a misplaced `export default`, and `E` is
  // used as a value there.
  [
    "a member of a type-only export that is circular",
    {},
    `export {};
const o = {
  m() {
    export default E.A;
    export type { E };
  },
};
`,
    [
      "main.ts(4,5): TS1258: A default export must be at the top level of a file or module declaration.",
      "main.ts(4,20): TS1362: 'E' cannot be used as a value because it was exported using 'export type'.",
      "main.ts(5,5): TS1233: An export declaration can only be used at the top level of a namespace or module.",
      "main.ts(5,19): TS2303: Circular definition of import alias 'E'.",
    ],
  ],
  // `checkGrammarModifiers` reports the first modifier of a class expression before it looks at a decorator.
  [
    "an export behind the decorator of a class expression, with experimentalDecorators",
    { experimentalDecorators: true },
    `declare const f: any;
export {};
const a = @f export class {};
const b = @f abstract class {};
const c = @f declare class {};
const d = @f public class {};
const e = @(missing) export default class {};
const g = @f class {};
const h = class { m(@f ...a: any[], b: any) {} };
`,
    [
      "main.ts(3,14): TS1184: Modifiers cannot appear here.",
      "main.ts(4,14): TS1184: Modifiers cannot appear here.",
      "main.ts(5,14): TS1184: Modifiers cannot appear here.",
      "main.ts(6,14): TS1184: Modifiers cannot appear here.",
      "main.ts(7,22): TS1184: Modifiers cannot appear here.",
      "main.ts(8,11): TS1206: Decorators are not valid here.",
      "main.ts(9,21): TS1206: Decorators are not valid here.",
      "main.ts(9,24): TS1014: A rest parameter must be last in a parameter list.",
    ],
  ],
  // An `await` that was read in the await context of such a class doesn't get its statement parsed again. After
  // `declare`, an `await` in the class doesn't either, but one in a decorator of the class does.
  [
    "an export or a declare behind the decorator of a class expression, beside an await in a CommonJS module",
    { module: "commonjs", moduleResolution: undefined },
    `declare const f: any;
declare const g: any;
const a = [@f export class extends (await (f)) {}, await g];
@(await g) export class C extends (await (f)) {}
const b = [@f declare class extends (await) {}, await g];
const c = [@(await (f)) declare class {}, await g];
`,
    [
      "main.ts(3,15): TS1184: Modifiers cannot appear here.",
      "main.ts(3,52): TS1378: Top-level 'await' expressions are only allowed when the 'module' option is set to 'es2022', 'esnext', 'system', 'node16', 'node18', 'node20', 'nodenext', or 'preserve', and the 'target' option is set to 'es2017' or higher.",
      "main.ts(4,3): TS1378: Top-level 'await' expressions are only allowed when the 'module' option is set to 'es2022', 'esnext', 'system', 'node16', 'node18', 'node20', 'nodenext', or 'preserve', and the 'target' option is set to 'es2017' or higher.",
      "main.ts(5,15): TS1184: Modifiers cannot appear here.",
      "main.ts(5,38): TS1262: Identifier expected. 'await' is a reserved word at the top-level of a module.",
      "main.ts(5,38): TS2304: Cannot find name 'await'.",
      "main.ts(5,49): TS1378: Top-level 'await' expressions are only allowed when the 'module' option is set to 'es2022', 'esnext', 'system', 'node16', 'node18', 'node20', 'nodenext', or 'preserve', and the 'target' option is set to 'es2017' or higher.",
      "main.ts(6,25): TS1184: Modifiers cannot appear here.",
    ],
  ],
  // The second parse of a statement doesn't enter the await context behind `export`. In a parameter, the `await` in
  // the class is then a name.
  [
    "such a class expression in a parameter, in a statement that is parsed again",
    { module: "commonjs", moduleResolution: undefined },
    `declare const f: any;
declare const g: any;
export {};
function h(c = [await (g), @f export class K<T = typeof await> { [await] = 1 }]) {}
await g;
`,
    [
      "main.ts(4,17): TS2311: Cannot find name 'await'. Did you mean to write this in an async function?",
      "main.ts(4,31): TS1184: Modifiers cannot appear here.",
      "main.ts(4,57): TS2304: Cannot find name 'await'.",
      "main.ts(4,67): TS2304: Cannot find name 'await'.",
      "main.ts(5,1): TS1378: Top-level 'await' expressions are only allowed when the 'module' option is set to 'es2022', 'esnext', 'system', 'node16', 'node18', 'node20', 'nodenext', or 'preserve', and the 'target' option is set to 'es2017' or higher.",
    ],
  ],
  [
    "a declared class with an await in its decorator, behind such a class expression",
    {},
    `declare const f: any; declare const g: any;
export {};
const c = @f export class {};
@(await (g)) declare class C extends (await (f)) {}
`,
    ["main.ts(3,14): TS1184: Modifiers cannot appear here."],
  ],
  [
    "a member of a type-only import that isn't found",
    {},
    `import type { E } from "./missing";
{
  export = E.A.B;
}
`,
    [
      "main.ts(1,24): TS2307: Cannot find module './missing' or its corresponding type declarations.",
      "main.ts(3,3): TS1231: An export assignment must be at the top level of a file or module declaration.",
      "main.ts(3,12): TS1361: 'E' cannot be used as a value because it was imported using 'import type'.",
    ],
  ],
])("%s", async (_, options, program, errors) => {
  using dir = tempDir("check-misplaced-exports", {
    "main.ts": program,
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, ...options } }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = [...(stdout + stderr).matchAll(/^main\.ts\((\d+),(\d+)\): error TS(\d+): .*/gm)];
  told.sort((a, b) => +a[1] - +b[1] || +a[2] - +b[2] || +a[3] - +b[3]);
  expect({ told: told.map(([line]) => line.replace(": error", ":")), exitCode }).toEqual({ told: errors, exitCode: 1 });
});
