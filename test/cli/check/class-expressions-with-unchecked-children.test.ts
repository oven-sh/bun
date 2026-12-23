// What the check of a class reports on a node that it doesn't check itself, such as the element of an `implements` clause
// that isn't a name. A class expression is checked where its type is asked for, and a class declaration by the walk
// over the file.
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

type Case = {
  name: string;
  options?: object;
  // The order in which the files are checked, if it isn't that of their names.
  order?: string[];
  files: Record<string, string>;
  errors: string[];
};

// The errors are those of TypeScript 7.1.1-rc, with one checker and with several.
const cases: Case[] = [
  {
    name: "TS2500 for a class expression in every position",
    files: {
      "positions.ts": `declare const a: any;
declare function f(x: unknown): void;
declare function g<T>(x: T): T;
declare function dec(x: unknown, context: unknown): void;
export const c = class X implements (a) {};
(class X implements (a) {});
f(class X implements (a) {});
g(class X implements (a) {});
export function r() { return class X implements (a) {}; }
export const o = { c: class X implements (a) {} };
export const arrow = () => class X implements (a) {};
export let w: unknown; while (!w) { w = class X implements (a) {}; }
export declare const d = class X implements (a) {};
export const decorated = @dec class X implements (a) {};
`,
    },
    errors: [
      "positions.ts(5,37): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "positions.ts(6,21): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "positions.ts(7,22): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "positions.ts(8,22): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "positions.ts(9,49): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "positions.ts(10,42): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "positions.ts(11,47): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "positions.ts(12,60): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "positions.ts(13,32): error TS1254: A 'const' initializer in an ambient context must be a string or numeric literal or literal enum reference.",
      "positions.ts(13,45): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "positions.ts(14,50): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
    ],
  },
  {
    name: "TS2500 for every element that isn't a name",
    files: {
      "elements.ts": `declare const a: any; declare const b: any;
declare function mix(): new () => {};
export const c1 = class X implements (a), (b) {};
export const c2 = class X implements a.b() {};
export const c3 = class X implements a[0] {};
export const c4 = class X implements a! {};
export const c5 = class X extends mix() implements (a) {};
export const c6 = class X implements /* c */ (a) {};
`,
    },
    errors: [
      "elements.ts(3,38): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "elements.ts(3,43): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "elements.ts(4,38): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "elements.ts(5,38): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "elements.ts(6,38): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "elements.ts(7,52): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "elements.ts(8,46): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
    ],
  },
  {
    name: "one TS2500 if the element holds a class, which nothing checks",
    files: {
      "nested.ts": `declare const a: any;
// The class in the element is never checked.
export const c = class X implements (class Y implements (a) {}) {};
export class H implements (function () { export default (class Y implements (a) {}); }) {}
`,
      "function.ts": `interface I<T> {}
declare const a: any; declare let o: any;
export class H implements (function () { export default (class Y implements I<{ get p() { interface J extends (a) {} declare let [] = o; declare const [] = o; declare class C { x: number = 1; } return 1; } }> {}); }) {}
`,
    },
    errors: [
      "function.ts(3,27): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "nested.ts(3,37): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "nested.ts(4,27): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
    ],
  },
  {
    name: "nothing below a directive that expects the TS2500",
    files: {
      "suppressed.ts": `declare const a: any;
// @ts-expect-error
export const c = class X implements (a) {};
`,
    },
    errors: [],
  },
  {
    name: "the same for a class declaration, an interface and an ambient initializer",
    files: {
      "declarations.ts": `declare const a: any; declare function f(): number;
export class X implements (a) {}
export interface J extends (a) {}
export declare const x: number = 1;
export declare const y = f();
`,
    },
    errors: [
      "declarations.ts(2,27): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "declarations.ts(3,28): error TS2499: An interface can only extend an identifier/qualified-name with optional type arguments.",
      "declarations.ts(4,34): error TS1039: Initializers are not allowed in ambient contexts.",
      "declarations.ts(5,26): error TS1254: A 'const' initializer in an ambient context must be a string or numeric literal or literal enum reference.",
    ],
  },
  {
    name: "TS1136, TS2499, TS1039 and TS1254 below a class expression",
    files: {
      "a.ts": `interface I<T> {}
declare const a: any; declare let o: any;
declare function f(x: unknown): void;
export const c1 = class X extends ({ m() {} } = o) {};
export const c2 = class X extends ({ get p() { return 1; } } = o) {};
f(class X implements I<{ get p() { interface J extends (a) {} return 1; } }> {});
(class X implements I<{ set p(v: number) { declare let [] = o; } }> {});
export function g() { return class X<T extends { get p() { declare const [] = o; return 1; } }> {}; }
`,
    },
    errors: [
      "a.ts(4,38): error TS1136: Property assignment expected.",
      "a.ts(5,42): error TS1136: Property assignment expected.",
      "a.ts(6,34): error TS1183: An implementation cannot be declared in ambient contexts.",
      "a.ts(6,56): error TS2499: An interface can only extend an identifier/qualified-name with optional type arguments.",
      "a.ts(7,42): error TS1183: An implementation cannot be declared in ambient contexts.",
      "a.ts(7,44): error TS1184: Modifiers cannot appear here.",
      "a.ts(7,61): error TS1039: Initializers are not allowed in ambient contexts.",
      "a.ts(8,58): error TS1183: An implementation cannot be declared in ambient contexts.",
      "a.ts(8,60): error TS1184: Modifiers cannot appear here.",
      "a.ts(8,79): error TS1254: A 'const' initializer in an ambient context must be a string or numeric literal or literal enum reference.",
    ],
  },
  {
    name: "TS2500 in a `with` statement only if something reads the class",
    options: { allowJs: true, checkJs: true },
    files: {
      "read.ts": `declare const a: any; declare const o: any;
with (o) { var c = class X implements (a) {}; }
export const i = c;
`,
      "unread.ts": `declare const a: any; declare const o: any;
with (o) { export default (class X implements (a) {}); }
`,
      "unread-members.ts": `interface I<T> {}
declare const a: any; declare let o: any;
with (o) { export default (class X implements I<{ get p() { interface J extends (a) {} declare let [] = o; declare const [] = o; declare class C { x: number = 1; } return 1; } }> {}); }
export {};
`,
      "script.js": `function F() {}
/** @type {any} */
let q;
with (q) { F.a = class X extends ({ m() {} } = q) {}; }
`,
    },
    errors: [
      "read.ts(2,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "read.ts(2,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "read.ts(2,39): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "script.js(4,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "script.js(4,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "unread-members.ts(3,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "unread-members.ts(3,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "unread.ts(2,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "unread.ts(2,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  },
  {
    name: "TS2500 once if a file that is checked earlier asks for the class",
    order: ["use.ts", "a.ts"],
    files: {
      "a.ts": `declare const a: any;
const c = class X implements (a) {};
`,
      "use.ts": `const made = new c();
`,
    },
    errors: [
      "a.ts(2,30): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
    ],
  },
  {
    name: "TS2500 if only a part of an earlier file that is never checked asks for the class",
    order: ["use.ts", "a.ts"],
    files: {
      "a.ts": `declare const a: any;
/* pad */
var c = class X implements (a) {};
`,
      "use.ts": `declare const o: any;
with (o) { export default (c); }
export {};
`,
    },
    errors: [
      "a.ts(3,28): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "use.ts(2,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "use.ts(2,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  },
  {
    name: "TS2500 in a `with` statement if an earlier file reads the class",
    order: ["use.ts", "a.ts"],
    files: {
      "a.ts": `declare const a: any; declare const o: any;
with (o) { var c = class X implements (a) {}; }
`,
      "use.ts": `export const i = c;
`,
    },
    errors: [
      "a.ts(2,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "a.ts(2,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "a.ts(2,39): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
    ],
  },
  {
    // TypeScript has the diagnostics of `a.ts` before it checks `use.ts`.
    name: "no TS2500 in a `with` statement if only a later file reads the class",
    order: ["a.ts", "use.ts"],
    files: {
      "a.ts": `declare const a: any; declare const o: any;
with (o) { var c = class X implements (a) {}; }
`,
      "use.ts": `export const i = c;
`,
    },
    errors: [
      "a.ts(2,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "a.ts(2,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  },
  {
    name: "TS2500 once in an import cycle",
    files: {
      "a.ts": `import { made } from "./b";
declare const a: any;
export const c = class X implements (a) {};
export const again = made;
`,
      "b.ts": `import { c } from "./a";
export const made = new c();
`,
    },
    errors: [
      "a.ts(3,37): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
    ],
  },
  {
    name: "TS2500 once in an import cycle, beside a node of the other file that is never checked",
    files: {
      "a.ts": `import { made } from "./b";
declare const a: any;
export const c = class X implements (a) {};
export const again = made;
`,
      "b.ts": `import { c } from "./a";
class K { @(0 as any, 0 as any, 0 as any, 0 as any, 0 as any, 0 as any) constructor() {} }
export const made = new c();
`,
    },
    errors: [
      "a.ts(3,37): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "b.ts(2,11): error TS1206: Decorators are not valid here.",
    ],
  },
  {
    name: "nothing in an import cycle below a directive that expects the TS2500",
    files: {
      "a.ts": `import { made } from "./b";
declare const a: any;
// @ts-expect-error
export const c = class X implements (a) {};
export const again = made;
`,
      "b.ts": `import { c } from "./a";
export const made = new c();
`,
    },
    errors: [],
  },
  {
    // The check of `b.ts` asks for the class, and leaves the element of `a.ts` unvisited. That is a record for `a.ts`.
    name: "the errors of a file that asks for the class of another file stay",
    files: {
      "a.ts": `import { made } from "./b";
declare const a: any;
export const n = [1, 2, 3];
export const c = class X implements (a) {};
export const again = made;
`,
      "b.ts": `import { c } from "./a";
export const made = new c();
declare function sql(s: TemplateStringsArray): string;
export const bad: number = "x";
export const q = sql\`select 1\`;
`,
    },
    errors: [
      "a.ts(4,37): error TS2500: A class can only implement an identifier/qualified-name with optional type arguments.",
      "b.ts(4,14): error TS2322: Type 'string' is not assignable to type 'number'.",
    ],
  },
];

test.concurrent.each(cases)("$name", async ({ options, order, files, errors }) => {
  using dir = tempDir("check-class-expressions-with-unchecked-children", {
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, ...options }, files: order }),
  });
  // Another file's check can be the first to ask for the type of a class expression.
  for (const threads of ["--threads=1", "--threads=8"]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", threads];
    const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const told = (stdout + stderr).match(/^\S+\(\d+,\d+\): error .*$/gm) ?? [];
    expect({ threads, errors: told, exitCode }).toEqual({ threads, errors, exitCode: errors.length ? 1 : 0 });
  }
});
