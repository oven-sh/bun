import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { checkProgram } from "./alias-order-fuzz";
import { tsc } from "./differential";

// Each alias in the name of an `import a = b.c` is resolved, also one that is merged with a namespace. The errors are
// those that `tsc --singleThreaded` of TypeScript 7.0.2 reports, as "line,column:code", with the name of the file in
// front unless it is a.ts. The programs are the lines of a.ts, or the lines of each file.
type Form = [name: string, files: string[] | Record<string, string[]>, errors: string, compilerOptions?: object];
const forms: Form[] = [
  [
    "in the namespace, by its whole name",
    ["namespace N { export namespace b { export interface I { x: number } } export import b = N.b.I; }", "export {};"],
    "1,71:2303",
  ],
  [
    "in another part of the namespace",
    [
      "namespace N { export namespace b { export interface I { x: number } } }",
      "namespace N { export import b = N.b.I; }",
      "export {};",
    ],
    "2,15:2303",
  ],
  [
    "in two namespaces",
    [
      "namespace N { export namespace b { export interface I { x: number } } export import b = M.b.I; }",
      "namespace M { export import b = N.b; }",
      "export {};",
    ],
    "1,71:2303 2,15:2303",
  ],
  [
    "in the namespace, by its name",
    ["namespace N { export namespace b { export interface I { x: number } } export import b = b.I; }", "export {};"],
    "1,71:2303",
  ],
  [
    "an alias of something else",
    [
      "namespace M { export interface I { x: number } export namespace J { export interface K { y: number } } }",
      "namespace a { export interface L { z: number } }",
      "import a = M.J;",
      "import c = a.K;",
      "import d = a.L;",
      "let v: c = { y: '' };",
      "let w: d = { z: '' };",
      "export {};",
    ],
    "3,1:2440 6,14:2322 7,14:2322",
  ],
  [
    "an alias of an interface of another namespace",
    [
      "namespace M { export interface I { x: number } }",
      "namespace a { export interface L { z: number } }",
      "import a = M.I;",
      "import c = a.L;",
      "let w: c = { z: '' };",
      "let u: a = { x: '' };",
      "export {};",
    ],
    "5,14:2322 6,14:2322",
  ],
  [
    "two aliases, the first beside a namespace",
    ["namespace a { export interface I { x: number } }", "import a = b.I;", "import b = a.I;", "export {};"],
    "2,1:2303 3,1:2303",
  ],
  [
    "three aliases",
    [
      "namespace a { export interface I { x: number } }",
      "import a = c.I;",
      "namespace b { import c = a; export import I = c.I; }",
      "import c = b;",
      "export {};",
    ],
    "2,1:2303 3,15:2303 3,29:2303",
  ],
  [
    "beside a function and a namespace",
    ["function a() {}", "namespace a { export interface I { x: number } }", "import a = a.I;", "export {};"],
    "3,1:2303",
  ],
  [
    "exported beside a local namespace",
    ["namespace a { export interface I { x: number } }", "export import a = a.I;", "export {};"],
    "",
  ],
  [
    "exported beside an exported namespace",
    ["export namespace a { export interface I { x: number } }", "export import a = a.I;"],
    "2,1:2303",
  ],
  [
    "beside nested namespaces",
    ["namespace a.b { export interface I { x: number } }", "import a = a.b.I;", "let v: a = { x: '' };", "export {};"],
    "2,1:2303",
  ],
  [
    "a namespace with values",
    ["namespace a { export namespace I { export const x = 1 } }", "import a = a.I;", "a.x;", "export {};"],
    "2,1:2303 3,3:2339",
  ],
  [
    "in a namespace beside a local namespace",
    [
      "namespace N { namespace a { export interface I { x: number } } import a = a.I; export type T = a; }",
      "let v: N.T = { x: '' };",
      "export {};",
    ],
    "1,64:2303",
  ],
  [
    "in a namespace beside an exported namespace",
    [
      "namespace N { export namespace a { export interface I { x: number } } import a = N.a.I; export type T = a; }",
      "let v: N.T = { x: '' };",
      "export {};",
    ],
    "2,16:2322",
  ],
  [
    "aliases of each other",
    ["namespace a { export interface I { x: number } }", "import a = b;", "import b = a;", "export {};"],
    "2,1:2303 3,1:2303",
  ],
  [
    "aliases of each other, used",
    [
      "namespace a { export interface I { x: number } }",
      "import a = c;",
      "import c = a;",
      "let v: c.I = { x: '' };",
      "export {};",
    ],
    "2,1:2303 3,1:2303",
  ],
  [
    "the second beside a namespace",
    ["namespace b { export interface I { x: number } }", "import a = b.I;", "import b = a;", "export {};"],
    "2,1:2303 3,1:2303",
  ],
  [
    "the second beside a nested namespace",
    [
      "namespace b { export namespace I { export interface K { x: number } } }",
      "import a = b.I;",
      "import b = a.K;",
      "export {};",
    ],
    "2,1:2303 3,1:2303",
  ],
  [
    "an alias behind it",
    [
      "namespace a { export interface I { x: number } }",
      "import a = a.I;",
      "import b = a.I;",
      "let v: b = { x: '' };",
      "export {};",
    ],
    "2,1:2303 4,14:2322",
  ],
  [
    "members behind it",
    [
      "namespace a { export interface I { x: number } export namespace J { export interface K { y: number } } }",
      "import a = a.J;",
      "let v: a.K = { y: '' };",
      "let w: a.I = { x: '' };",
      "export {};",
    ],
    "2,1:2303 3,10:2694 4,16:2322",
  ],
  [
    "exported in a namespace",
    [
      "namespace M { export namespace a { export interface I { x: number } } export import a = M.a; }",
      "let v: M.a.I = { x: '' };",
      "export {};",
    ],
    "1,71:2303 2,18:2322",
  ],
  [
    "in another part, local",
    [
      "namespace M { export namespace a { export interface I { x: number } } }",
      "namespace M { import a = M.a; export type T = a.I; }",
      "let v: M.T = { x: '' };",
      "export {};",
    ],
    "3,16:2322",
  ],
  [
    "values behind it",
    [
      "namespace a { export const n = 1; export namespace b { export const m = 2; } }",
      "import a = a.b;",
      "a.m; a.n;",
      "export {};",
    ],
    "2,1:2303 3,3:2339",
  ],
  [
    "a class behind it",
    [
      "namespace a { export class I { x = 1 } }",
      "import a = a.I;",
      "class D extends a.I { y = '' }",
      "let d: D = new a.I();",
      "export {};",
    ],
    "2,1:2303 4,5:2741",
  ],
  // TypeScript resolves an alias where its walk of the file first asks for it. For an alias that is declared behind
  // the namespace, function, class or enum of the same name, that is its own statement, not the first declaration.
  // Where the order of the symbols ends in a cycle, `bun check` resolves the aliases again in the order of that walk.
  [
    "an alias of a member before it",
    [
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "3,12:2503 4,14:2322",
  ],
  [
    "an alias of a member before it, whose error a comment silences",
    [
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "// @ts-expect-error the types of bbbbbbbbbbbb are not installed",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: 1 };",
      "export {};",
    ],
    "",
  ],
  [
    "an alias of a member before it, behind an alias of something else",
    [
      "namespace M { export interface Q { y: number } }",
      "namespace a { export interface I { x: number } }",
      "import z = M.Q;",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "5,12:2503 6,14:2322",
  ],
  [
    "beside a function and a namespace, an alias before it",
    [
      "function a() {}",
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "4,12:2503 5,14:2322",
  ],
  [
    "beside an enum, an alias before it",
    ["enum a { I }", "import c = a.I;", "import a = bbbbbbbbbbbb.I;", "let v: c = '';", "export {};"],
    "3,12:2503 4,5:2322",
  ],
  [
    "beside a class, an alias before it",
    ["class a { x = 1 }", "import c = a.I;", "import a = bbbbbbbbbbbb.I;", "export {};"],
    "3,12:2503",
  ],
  [
    "in a namespace, an alias before it",
    [
      "namespace N {",
      "  namespace a { export interface I { x: number } }",
      "  import c = a.I;",
      "  import a = bbbbbbbbbbbb.I;",
      "  export let v: c = { x: '' };",
      "}",
      "export {};",
    ],
    "4,14:2503 5,23:2322",
  ],
  [
    "in an ambient namespace, an alias in the namespace beside it",
    [
      "declare namespace N {",
      "  namespace a { interface I { x: number } import p = c; }",
      "  import c = a.I;",
      "  import a = bbbbbbbbbbbb.I;",
      "}",
      "export {};",
    ],
    "4,14:2503",
  ],
  [
    "exported beside an exported namespace, an alias before it",
    [
      "export namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "export import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
    ],
    "3,19:2304 3,19:2503 4,14:2322",
  ],
  [
    "an export specifier beside an exported namespace, an alias before it",
    [
      "export namespace b { export interface I { x: number } }",
      "import c = b.I;",
      "export { zzzzzzzzzzzz as b };",
      "let v: c = { x: '' };",
    ],
    "3,10:2304 4,14:2322",
  ],
  [
    "beside a function, then an exported namespace",
    [
      "function a() {}",
      "import c = a.I;",
      "export namespace a { export interface I { x: number } }",
      "import a = bbbbbbbbbbbb.I;",
    ],
    "4,12:2503",
  ],
  [
    "in a block, an alias before it",
    [
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "{",
      "  import a = bbbbbbbbbbbb.I;",
      "}",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "4,3:1232 4,14:2503 6,14:2322",
  ],
  [
    "in a block, an alias behind it",
    [
      "namespace a { export interface I { x: number } }",
      "{",
      "  import a = bbbbbbbbbbbb.I;",
      "}",
      "import c = a.I;",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "3,3:1232 3,14:2503 6,14:2322",
  ],
  [
    "aliases before and behind it",
    [
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import d = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "import e = a.I;",
      "export {};",
    ],
    "3,1:2303 4,1:2303 4,12:2503 5,1:2303",
  ],
  [
    "behind a function type, a method and a class",
    [
      "type F = (a: number) => void;",
      "interface G { m(a: number): void }",
      "class K { p = [1, { q: 'r' }]; m(): void {} }",
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "6,12:2503 7,14:2322",
  ],
  [
    "behind two parts of an enum and of a namespace, the later ones behind both",
    [
      "enum E { A }",
      "namespace M { export const p = 1; }",
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "enum E { B = zzzzzzzzzz }",
      "namespace M { export const q = yyyyyyyyyy; }",
      "export {};",
    ],
    "5,12:2503 6,14:2304 7,32:2304",
  ],
  [
    "behind an import of another file that stands beside a namespace",
    {
      "a.ts": [
        "namespace a { export interface I { x: number } }",
        "namespace x { export interface I { x: number } }",
        "import { n as x } from './b';",
        "import c = a.I;",
        "import a = bbbbbbbbbbbb.I;",
        "let v: c = { x: '' };",
      ],
      "b.ts": ["export namespace n { export interface I { x: number } }"],
    },
    "3,10:2440 5,12:2503 6,14:2322",
  ],
  [
    "before an `export * as` that stands beside an exported namespace",
    {
      "a.ts": [
        "export namespace x { export interface I { x: number } }",
        "namespace a { export interface I { x: number } }",
        "import c = a.I;",
        "export * as x from './b';",
        "import a = bbbbbbbbbbbb.I;",
        "let v: c = { x: '' };",
      ],
      "b.ts": ["export const y = 1;"],
    },
    "4,8:2440 5,12:2503 6,14:2322",
  ],
  [
    "with `declaration`",
    [
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
      "const q = 1;",
      "export { q };",
    ],
    "3,12:2503 4,14:2322",
    { "declaration": true },
  ],
  [
    "in a file that another file imports",
    {
      "a.ts": [
        "namespace a { export interface I { x: number } }",
        "import c = a.I;",
        "import a = bbbbbbbbbbbb.I;",
        "let v: c = { x: '' };",
        "export const q = 1;",
      ],
      "b.ts": ["import { q } from './a';", "export const r: string = q;"],
    },
    "3,12:2503 4,14:2322 b.ts:2,14:2322",
  ],
  [
    "behind an overloaded function",
    [
      "function f(): void;",
      "function f(): void {}",
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "5,12:2503 6,14:2322",
  ],
  [
    "behind a class that is the default export",
    [
      "export default class { x = 1 }",
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
    ],
    "4,12:2503 5,14:2322",
  ],
  [
    "behind a function that is the default export",
    [
      "export default function () {}",
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
    ],
    "4,12:2503 5,14:2322",
  ],
  [
    "before an `export =` of a number",
    [
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
      "export = 1;",
    ],
    "3,12:2503 4,14:2322 5,1:1203",
  ],
  [
    "behind an object with a property that has its name",
    [
      "namespace a { export interface I { x: number } }",
      "const o = { a: 1 };",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "4,12:2503 5,14:2322",
  ],
  [
    "an exported alias that leads to nothing, before an alias of a member and before it",
    [
      "namespace d { export interface I { x: number } }",
      "export import z = yyyyyyyyyy.K;",
      "import c = d.I;",
      "import d = bbbbbbbbbbbb;",
    ],
    "2,19:2304 2,19:2503 4,12:2503",
  ],
  [
    "an alias that leads to nothing and is not exported, before an alias of a member and before it",
    [
      "namespace d { export interface I { x: number } }",
      "import z = yyyyyyyyyy.K;",
      "import c = d.I;",
      "import d = bbbbbbbbbbbb;",
      "export {};",
    ],
    "2,12:2503 4,12:2503",
  ],
  [
    "valid code: an alias of a member of an alias in a namespace that has a constant of the same name, used",
    [
      "namespace a { export interface I { x: number } }",
      "namespace N {",
      "  const a = 1;",
      "  export import c = a.I;",
      "}",
      "import a = N.c;",
      "export const v: a = { x: 1 };",
      "console.log(v.x);",
    ],
    "8,1:2584",
  ],
  [
    "valid code: the same behind statements that name something",
    [
      "const y = 1; y;",
      "function f(d: Date): string[] { return [d.toISOString()]; }",
      "namespace a { export interface I { x: Date } }",
      "namespace N {",
      "  const a = 1;",
      "  export import c = a.I;",
      "}",
      "import a = N.c;",
      "export const v: a = { x: new Date() };",
      "f(v.x);",
    ],
    "",
  ],
  [
    "behind statements that name nothing",
    [
      "'use strict';",
      ";",
      "null; true; false; 1; 's'; 1n; `t`;",
      "[1, 'a']; ({ p: 1, q: [2] });",
      "-1; !true; 1 + 2; true ? 1 : 2;",
      "(1 as number); (1 satisfies number); ([1] as const); (1)!;",
      "const f1 = function () {}; const f2 = () => 1;",
      "let l1: string | number = 1; var v1: string & {} = '';",
      "let t1: [number, string?] = [1]; let a1: readonly number[] = [];",
      "let o1: { p: boolean; m(): void } = null as any;",
      "type F1 = (x: number) => void; type L1 = 'a' | 1 | true | 1n | null | undefined;",
      "interface I1 { p: unknown; q: never; r: object; s: symbol; t: bigint; u: void }",
      "function g1(): void { return; }",
      "class C1 { p = 1; m(): void {} }",
      "enum E1 { A, B = 2 }",
      "{ let b1 = 1; }",
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "19,12:2503 20,14:2322",
  ],
  [
    "behind an `export *` of another file",
    {
      "a.ts": [
        "export * from './b';",
        "namespace a { export interface I { x: number } }",
        "import c = a.I;",
        "import a = bbbbbbbbbbbb.I;",
        "let v: c = { x: '' };",
      ],
      "b.ts": ["export const q = 1;"],
    },
    "4,12:2503 5,14:2322",
  ],
  [
    "behind an exported `import = require` of a missing module",
    [
      "export import r = require('./missing');",
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
    ],
    "1,1:1202 1,27:2307 4,12:2503 5,14:2322",
  ],
  [
    "behind an export specifier from a missing module",
    [
      "export { zz } from './missing';",
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
    ],
    "1,20:2307 4,12:2503 5,14:2322",
  ],
  [
    "an alias of an alias of a type-only import in a namespace, beside an alias of the first alias",
    {
      "m.ts": ["export namespace T { export interface R { r: number } }"],
      "a.ts": [
        "import type { T } from './m';",
        "namespace a { export import b = T; }",
        "import x = a.b;",
        "import a = x;",
        "export {};",
      ],
    },
    "2,33:1380 3,12:1380 4,1:2440 4,12:1380",
  ],
  [
    "behind an exported alias of a value whose type names it",
    [
      "namespace a { export interface I { x: number } }",
      "export import w = ns.v;",
      "import c = a.I;",
      "namespace ns { export const v: typeof a = null!; }",
      "import a = bbbbbbbbbbbb.I;",
    ],
    "5,12:2503",
  ],
  [
    "behind an alias of a member of an interface beside a namespace, which has a member of its name",
    [
      "namespace a { export interface I { x: number } }",
      "import x = b.J;",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "interface b { [a]: number }",
      "namespace b { export interface J { y: number } }",
      "export {};",
    ],
    "4,12:2304 4,12:2503",
  ],
  [
    "behind an alias of a member of a type",
    [
      "type T = number;",
      "import z = T.K;",
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "2,12:2702 5,12:2503 6,14:2322",
  ],
  // The check of a class, an interface, an enum, a namespace, a variable or a type alias that is exported asks for an
  // `import a = b.c` of the same name. A namespace asks behind its body.
  [
    "beside an exported namespace, an alias before it",
    [
      "export namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
    ],
    "2,1:2303 3,1:2303 3,12:2503",
  ],
  [
    "beside an exported class, an alias before it",
    ["export class a { x = 1 }", "import c = a.I;", "import a = bbbbbbbbbbbb.I;", "let v: c = '';"],
    "2,1:2303 3,1:2303 3,12:2503",
  ],
  [
    "beside an exported namespace that holds an alias of an alias before it",
    [
      "export namespace a { export interface I { x: number } import p = c; }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
    ],
    "3,12:2503",
  ],
  [
    "beside an exported namespace that ends where an alias before it starts",
    [
      "function a() {}",
      "export namespace a { export interface I { x: number } }import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
    ],
    "2,56:2303 3,1:2303 3,12:2503",
  ],
  [
    "beside an exported namespace, behind aliases beside a namespace and a function",
    [
      "namespace d { export interface I { x: number } }",
      "function c() {}",
      "export namespace b { export interface I { x: number } }",
      "import d = bbbbbbbbbbbb.I;",
      "import c = bbbbbbbbbbbb.I;",
      "import b = d.I;",
    ],
    "4,12:2503 5,12:2503",
  ],
  [
    "beside an exported namespace, an alias of it before and the alias it names behind",
    [
      "namespace d { export interface Q {} }",
      "namespace b { export interface I { x: number } }",
      "export namespace c { export interface I { x: number } }",
      "import b = zzzzzzzzzzzz.J;",
      "import d = c.I;",
      "import c = b.I;",
    ],
    "4,12:2503",
  ],
  [
    "beside an exported namespace, the alias it names and an alias of it behind",
    [
      "namespace d { export interface Q {} }",
      "namespace b { export interface I { x: number } }",
      "export namespace c { export interface I { x: number } }",
      "import c = b.I;",
      "import b = zzzzzzzzzzzz.J;",
      "import d = c.I;",
    ],
    "5,12:2503",
  ],
  [
    "beside an exported namespace, between an alias of it and the alias it names",
    [
      "namespace b { export namespace I { export interface K { y: number } } }",
      "class d { x = 1 }",
      "export namespace c { export interface I { x: number } }",
      "import d = c.I;",
      "import c = b.I;",
      "import b = zzzzzzzzzzzz.J;",
    ],
    "4,1:2303 5,1:2303 6,1:2303 6,12:2503",
  ],
  // An export specifier asks for what it names. With `isolatedModules`, an alias asks for its export symbol too.
  [
    "an export specifier that names it, before an alias of a member and before it",
    [
      "namespace a { export interface I { x: number } }",
      "export { a };",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
    ],
    "3,1:2303 4,1:2303 4,12:2304 4,12:2503",
  ],
  [
    "an alias of the whole of it, before an alias of a member and before it",
    [
      "namespace a { export interface I { x: number } }",
      "import z = a;",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "export {};",
    ],
    "3,1:2303 4,1:2303 4,12:2503",
  ],
  [
    "an export specifier beside an exported interface, with `isolatedModules`",
    [
      "export interface a { x: number }",
      "namespace M { export interface K { y: number } }",
      "import a = M.K;",
      "import d = bbbbbbbbbbbb.I;",
      "export { d as a };",
    ],
    "1,18:2395 3,1:2440 3,8:2395 4,12:2304 4,12:2503",
    { "isolatedModules": true },
  ],
  [
    "an export specifier that names nothing, before an exported alias of a member",
    [
      "namespace d { export interface I { x: number } }",
      "export { yyyyyyyyyy };",
      "export import a = d.I;",
      "import d = bbbbbbbbbbbb;",
    ],
    "2,10:2304 3,1:2303 4,1:2303 4,12:2304 4,12:2503",
  ],
  // Each name of an `import a = b.c` is looked up again with every meaning, the longest first.
  [
    "a constant of the same name nearer than the namespace",
    [
      "namespace a { export interface I { x: number } }",
      "namespace N {",
      "  const a = 1;",
      "  export import c = a.I;",
      "}",
      "import a = N.c;",
      "export {};",
    ],
    "",
  ],
  [
    "a member that is an alias in a later part of the namespace",
    [
      "namespace a { export namespace q { export interface I { x: number } } }",
      "import c = a.x;",
      "import a = c.I;",
      "namespace a { export import x = a.q; }",
      "export {};",
    ],
    "2,1:2303 3,1:2303 4,15:2303",
  ],
  // Where that order is not known, where it adds a cycle, or where the order of the symbols ends in none, the aliases
  // keep the order of their symbols.
  [
    "an alias of a member behind it",
    [
      "namespace a { export interface I { x: number } }",
      "import a = bbbbbbbbbbbb.I;",
      "import c = a.I;",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "2,1:2303 2,12:2503 3,1:2303",
  ],
  [
    "a type of the namespace before both",
    [
      "namespace a { export interface I { x: number } }",
      "let q: a.J = 1 as any;",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "2,10:2694 3,1:2303 4,1:2303 4,12:2503",
  ],
  [
    "typeof the class before both",
    ["class a { x = 1 }", "let q: typeof a = 1 as any;", "import c = a.I;", "import a = bbbbbbbbbbbb.I;", "export {};"],
    "3,1:2303 4,1:2303 4,12:2503",
  ],
  [
    "the namespace that exports it, named before it",
    [
      "N.q;",
      "namespace N {",
      "  export namespace a { export interface I { x: number } }",
      "  import c = a.I;",
      "  export import a = bbbbbbbbbbbb.I;",
      "  export const q = 1;",
      "}",
      "export {};",
    ],
    "4,3:2303 5,3:2303 5,21:2304 5,21:2503",
  ],
  [
    "an alias of the namespace that exports it, used before it",
    [
      "import P = N;",
      "let q: P.a.J = 1 as any;",
      "namespace N {",
      "  export class a { x = 1 }",
      "  import c = a.I;",
      "  export import a = bbbbbbbbbbbb.I;",
      "}",
      "export {};",
    ],
    "5,3:2303 6,3:2303 6,21:2304 6,21:2503",
  ],
  [
    "an alias of the namespace that exports it, used before it, one error silenced",
    [
      "import M = N;",
      "let r: M.a.I = null as any;",
      "namespace N {",
      "  export class a { x = 1 }",
      "  import c = a.I;",
      "// @ts-ignore",
      "  export import a = bbbbbbbbbbbb.I;",
      "  export const q = 1;",
      "}",
      "export {};",
    ],
    "5,3:2303",
  ],
  [
    "exported from a file that imports itself",
    [
      "import { a as z } from './a';",
      "export namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "export import a = bbbbbbbbbbbb.I;",
      "export const q = 1;",
    ],
    "3,1:2303 4,1:2303 4,19:2304 4,19:2503",
  ],
  [
    "exported from a file in a ring, which the other file asks for first",
    {
      "a.ts": [
        "import { r } from './b';",
        "export namespace a { export interface I { x: number } }",
        "import c = a.I;",
        "export import a = bbbbbbbbbbbb.I;",
        "export const q = r;",
      ],
      "b.ts": ["import { a } from './a';", "export const r = 1;"],
    },
    "3,1:2303 4,1:2303 4,19:2304 4,19:2503",
  ],
  [
    "named by a global interface that a script reads first",
    {
      "0.ts": ["declare let z: G;", "z.p;"],
      "a.ts": [
        "namespace a { export interface I { x: number } }",
        "import c = a.I;",
        "import a = bbbbbbbbbbbb.I;",
        "declare global { interface G { p: typeof a } }",
        "export {};",
      ],
    },
    "2,1:2303 3,1:2303 3,12:2503",
  ],
  [
    "a type that is declared behind both and used before",
    [
      "namespace a { export interface I { x: number } }",
      "let q: T = 1 as any;",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "type T = a.J;",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "3,1:2303 4,1:2303 4,12:2503 5,12:2694",
  ],
  [
    "a name that nothing declares before both",
    [
      "namespace a { export interface I { x: number } }",
      "class c { y = 1 }",
      "zzzzzzzzzz;",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "export {};",
    ],
    "3,1:2304 4,1:2303 5,1:2303 5,12:2503",
  ],
  [
    "a name that nothing declares, in a function that is called before both",
    [
      "namespace a { export interface I { x: number } }",
      "class c { y = 1 }",
      "let q = f();",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "function f() { return zzzzzzzzzz; }",
      "export {};",
    ],
    "4,1:2303 5,1:2303 5,12:2503 6,23:2304",
  ],
  [
    "an alias in a later namespace that a type before both leads to",
    [
      "namespace a { export interface I { x: number } }",
      "let q: N.T = 1 as any;",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "namespace N { import x = a.I; export type T = x; }",
      "export {};",
    ],
    "3,1:2303 4,1:2303 4,12:2503",
  ],
  [
    "a later alias beside a namespace that is used before both",
    [
      "namespace a { export interface I { x: number } }",
      "let q: d = 1 as any;",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "namespace d { export interface K {} }",
      "import d = a.I;",
      "export {};",
    ],
    "3,1:2303 4,1:2303 4,12:2503",
  ],
  [
    "an overload, its implementation behind both names a missing member",
    [
      "function f(): void;",
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "function f(x?: a.J): void {}",
      "export {};",
    ],
    "1,10:2391 3,1:2303 4,1:2303 4,12:2503 5,18:2694",
  ],
  [
    "a class, an interface of its name behind both extends a missing member",
    [
      "class K { x = 1 }",
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "interface K extends a.J {}",
      "export {};",
    ],
    "3,1:2303 4,1:2303 4,12:2503 5,23:2694",
  ],
  [
    "an interface, another part of it behind both names a missing member",
    [
      "interface K { [k: string]: unknown }",
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "interface K { y: a.J }",
      "export {};",
    ],
    "3,1:2303 4,1:2303 4,12:2503 5,20:2694",
  ],
  [
    "a link in a comment before both",
    [
      "namespace a { export interface I { x: number } }",
      "/** @see {@link a.I.x} */",
      "let w = 1;",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "4,1:2303 5,1:2303 5,12:2503",
  ],
  [
    "a comment without a link before both",
    [
      "namespace a { export interface I { x: number } }",
      "/** @see a.I.x */",
      "let w = 1;",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "5,12:2503 6,14:2322",
  ],
  [
    "a parameter without a type in a function type before both",
    [
      "type F = (a) => void;",
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "1,11:7051 3,1:2303 4,1:2303 4,12:2503",
  ],
  [
    "a parameter without a type in a method signature before both",
    [
      "interface F { m(a): void }",
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "1,17:7051 3,1:2303 4,1:2303 4,12:2503",
  ],
  [
    "a JSX fragment before both",
    {
      "a.tsx": [
        "const e = <></>;",
        "export namespace React { export interface I { x: number } }",
        "import c = React.I;",
        "export import React = bbbbbbbbbbbb.I;",
        "let v: c = { x: '' };",
      ],
    },
    "a.tsx:3,1:2303 a.tsx:4,1:2303 a.tsx:4,23:2304 a.tsx:4,23:2503",
    { "jsx": "react" },
  ],
  [
    "no JSX before both",
    {
      "a.tsx": [
        "const e = 1;",
        "export namespace React { export interface I { x: number } }",
        "import c = React.I;",
        "export import React = bbbbbbbbbbbb.I;",
        "let v: c = { x: '' };",
      ],
    },
    "a.tsx:4,23:2304 a.tsx:4,23:2503 a.tsx:5,14:2322",
    { "jsx": "react" },
  ],
  [
    "`export =` before both",
    [
      "export namespace a { export interface I { x: number } }",
      "declare const Q: { y: number };",
      "export = Q;",
      "import c = a.I;",
      "export import a = bbbbbbbbbbbb.I;",
    ],
    "3,1:1203 3,1:2309 4,1:2303 5,1:2303 5,19:2304 5,19:2503",
  ],
  [
    "a declared constant before both",
    [
      "export namespace a { export interface I { x: number } }",
      "declare const Q: { y: number };",
      "import c = a.I;",
      "export import a = bbbbbbbbbbbb.I;",
    ],
    "4,19:2304 4,19:2503",
  ],
  [
    "an alias of a member before it that uses `import type`",
    ["namespace d { export interface I { x: number } }", "import type b = d.I;", "import d = b;", "export {};"],
    "2,1:1392 2,1:2303 2,17:1380 3,1:2303 3,12:1380",
  ],
  [
    "two of them, the second used",
    [
      "interface d { x: number }",
      "namespace c { export interface I { x: number } }",
      "import d = c.I;",
      "import c = bbbbbbbbbbbb.I;",
      "interface X { p: c.I }",
      "export {};",
    ],
    "3,1:2440 4,12:2503",
  ],
  [
    "an alias of a missing member of an alias beside a namespace",
    [
      "class a { x = 1 }",
      "import b = bbbbbbbbbbbb.I;",
      "import a = b.J;",
      "namespace b { export interface I { x: number } }",
      "import d = a.I;",
      "export {};",
    ],
    "2,1:2303 2,12:2503 3,1:2303 3,14:2694 5,1:2303",
  ],
  [
    "an alias that is declared first, and again as a variable",
    [
      "namespace b { export interface I { x: number } }",
      "namespace c { export interface I { x: number } }",
      "import a = b.I;",
      "export function c() {}",
      "var a = 1;",
      "import b = N.I;",
      "export import c = bbbbbbbbbbbb;",
    ],
    "4,17:2323 6,12:2503 7,1:2323 7,19:2304 7,19:2503",
  ],
  [
    "an `export =` before an exported alias that a function declares first",
    [
      "export = 1;",
      "namespace d { export interface I { x: number } }",
      "import c = d.I;",
      "import d = bbbbbbbbbbbb.I;",
      "export import z = d.I;",
      "export function z() {}",
    ],
    "1,1:1203 1,1:2309 3,1:2303 4,1:2303 4,12:2304 4,12:2503",
  ],
  [
    "a type parameter of an exported class beside it names an alias that a function declares first",
    ["function c() {}", "export class a<T extends c> {}", "import c = a.I;", "import a = bbbbbbbbbbbb.I;"],
    "4,12:2503",
  ],
  [
    "in a script, an alias of a constant beside an alias, where another script has an alias of that name",
    {
      "a.ts": ["namespace d { export interface I { x: number } }", "import d = b.I.K;", "import b = d.I;"],
      "b.ts": ["const b = 1;", "import a = b;", "import b = d;", "import d = a.I;"],
    },
    "2,1:2303 3,1:2303 3,8:2451 b.ts:1,7:2451 b.ts:3,1:2440 b.ts:3,8:2451 b.ts:4,8:2649",
  ],
  [
    "a shorthand property that names it before both",
    [
      "namespace a { export interface I { x: number } }",
      "const o = { a };",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "3,1:2303 4,1:2303 4,12:2304 4,12:2503",
  ],
  [
    "an exported alias of a type beside an enum, through an alias beside a namespace that leads to nothing",
    [
      "export enum b { I }",
      "namespace a { export interface I { x: number } }",
      "export import b = a.I;",
      "import a = bbbbbbbbbbbb.I;",
    ],
    "3,1:2440 4,12:2304 4,12:2503",
  ],
  [
    "an exported alias beside a namespace with values, through an alias of a missing member of a namespace of types",
    [
      "export namespace a { export const x = 1; }",
      "namespace b { export interface I { x: number } }",
      "namespace N { export interface K { y: number } }",
      "import b = N.zz;",
      "export import a = b.I;",
    ],
    "4,12:2708 4,14:2694",
  ],
  [
    "two aliases of each other, one used as a value, its first name an enum that is declared behind it",
    [
      "namespace d { export interface I { x: number } }",
      "d;",
      "import d = c.I;",
      "enum c { I }",
      "import c = d.I;",
      "export {};",
    ],
    "3,1:2303 3,12:2450 5,1:2303",
  ],
  [
    "an alias with `import type` that leads to nothing, used as a value",
    ["import type a = bbbbbbbbbbbb.I;", "a;", "export {};"],
    "1,1:1392 1,17:2304 1,17:2503",
  ],
  [
    "an alias of a type beside an exported constant, used, its first name an alias that leads to nothing",
    [
      "import x = zzzzzz.Q;",
      "namespace M {",
      "  namespace x { export interface T { y: number } }",
      "  export const a = 1;",
      "  import a = x.T;",
      "  a;",
      "}",
      "export {};",
    ],
    "1,12:2503",
  ],
  [
    "an alias of a member of an alias that leads to nothing, used as a value",
    ["import x = zzzzzz.R;", "import a = x.Q;", "a;", "export {};"],
    "1,1:2303 1,12:2304 1,12:2503 2,1:2303",
  ],
  [
    "an exported alias of a member of a name that a library would declare",
    ["type a = { x: number };", "export import b = NumberFormat.I;", "import a = b.I;"],
    "2,19:2304 2,19:2503",
  ],
  [
    "an alias of a member of a missing member",
    [
      "declare function c(): void;",
      "namespace b { export interface I { x: number } }",
      "namespace d { export interface I { x: number } }",
      "import a = b.J.K;",
      "import d = zzzzzzzzzzzz.I;",
      "import c = d.I;",
      "declare var b: c;",
      "export {};",
    ],
    "4,14:2694 5,12:2503",
  ],
  [
    "an alias of a member of a type that names an alias",
    [
      "declare function c(): void;",
      "namespace d { export interface I { x: number } }",
      "import a = T.K;",
      "import d = zzzzzzzzzzzz.I;",
      "import c = d.I;",
      "type T = c;",
      "export {};",
    ],
    "3,12:2702 4,12:2503",
  ],
  [
    "an alias of a member of a class whose static name is an alias",
    [
      "declare function c(): void;",
      "import a = b.I;",
      "import d = zzzzzzzzzzzz.I;",
      "import c = d.I;",
      "declare class b { static [c]: number }",
      "declare namespace b { export interface I { y: number } }",
      "export {};",
    ],
    "3,12:2503 5,26:2464",
  ],
  [
    "read by a file that declares a global",
    {
      "a.ts": [
        "namespace a { export interface I { x: number } }",
        "import c = a.I;",
        "import a = bbbbbbbbbbbb.I;",
        "let v: c = { x: '' };",
        "export type T = a;",
      ],
      "g.ts": ["import { T } from './a';", "declare global { interface Array<T> { foo: import('./a').T } }"],
    },
    "2,1:2303 3,1:2303 3,12:2503",
  ],
  [
    "in a file with `// @ts-nocheck` that another file reads",
    {
      "a.ts": [
        "// @ts-nocheck",
        "declare const c: number;",
        "namespace a { export interface I { x: number } }",
        "import a = bbbbbbbbbbbb.I;",
        "import c = a.I;",
        "export type T = c;",
      ],
      "b.ts": ["import { T } from './a';", "let v: T = { x: '' };"],
    },
    "b.ts:2,14:2322",
  ],
  [
    "behind an alias of a missing member of a namespace, whose later part exports an alias of it",
    [
      "namespace a { export interface I { x: number } }",
      "namespace n { export interface J { y: number } }",
      "import x = n.zz.K;",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "namespace n { export import q = a; }",
      "export {};",
    ],
    "3,14:2694 4,1:2303 5,1:2303 5,12:2304 5,12:2503",
  ],
  [
    "behind an alias of a member of a type that names it",
    [
      "namespace a { export interface I { x: number } }",
      "import x = T.K;",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "type T = typeof a;",
      "export {};",
    ],
    "2,12:2702 3,1:2303 4,1:2303 4,12:2503",
  ],
  [
    "behind an alias of a member of a function beside a namespace, which is assigned a member of its name",
    [
      "namespace a { export interface I { x: number } }",
      "import x = b.J;",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "function b() {}",
      "namespace b { export interface J { y: number } }",
      "b[a] = 1;",
      "export {};",
    ],
    "3,1:2303 4,1:2303 4,12:2304 4,12:2503 7,1:7053",
  ],
];

// Programs for which `bun check` still resolves the aliases in the order of the symbols and differs from TypeScript:
// what TypeScript reports, then what `bun check` reports. The order of the walk is not tried in a script, in a
// declaration file, in a file of an import cycle or in a file that another file augments. It is only known up to the
// first statement that names something. A row whose two lists become equal belongs in `forms`.
type Difference = [name: string, files: Form[1], tsc: string, bun: string];
const knownDifferences: Difference[] = [
  [
    "behind a use of a constant",
    [
      "const y = 1; y;",
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "4,12:2503 5,14:2322",
    "3,1:2303 4,1:2303 4,12:2503",
  ],
  [
    "valid code: its error silenced, behind a use of a constant",
    [
      "const y = 1; y;",
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "// @ts-expect-error the types of bbbbbbbbbbbb are not installed",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: 1 };",
      "export {};",
    ],
    "",
    "3,1:2303",
  ],
  [
    "beside a namespace that names a type of the library",
    [
      "namespace a { export interface I { x: Date } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "3,12:2503 4,14:2322",
    "2,1:2303 3,1:2303 3,12:2503",
  ],
  [
    "behind an import of another file",
    {
      "a.ts": [
        "import { helper } from './helper';",
        "export const h = helper(1);",
        "namespace a { export interface I { x: number } }",
        "import c = a.I;",
        "import a = bbbbbbbbbbbb.I;",
        "let v: c = { x: '' };",
      ],
      "helper.ts": ["export function helper(n: number): number { return n; }"],
    },
    "5,12:2503 6,14:2322",
    "4,1:2303 5,1:2303 5,12:2503",
  ],
  [
    "behind a pattern",
    [
      "const { x } = { x: 1 };",
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
      "export {};",
    ],
    "4,12:2503 5,14:2322",
    "3,1:2303 4,1:2303 4,12:2503",
  ],
  [
    "behind `export default` of a number",
    [
      "export default 1;",
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
    ],
    "4,12:2503 5,14:2322",
    "3,1:2303 4,1:2303 4,12:2503",
  ],
  [
    "valid code in a script: a constant of the same name nearer than the namespace",
    [
      "namespace a { export interface I { x: number } }",
      "namespace N {",
      "  const a = 1;",
      "  export import c = a.I;",
      "}",
      "import a = N.c;",
      "const v: a = { x: 1 };",
    ],
    "",
    "4,3:2303 6,1:2303",
  ],
  [
    "in a file of an import cycle",
    {
      "a.ts": [
        "import './b';",
        "export const y = 1;",
        "namespace a { export interface I { x: number } }",
        "import c = a.I;",
        "import a = bbbbbbbbbbbb.I;",
        "let v: c = { x: '' };",
      ],
      "b.ts": ["import { y } from './a';", "export const z = y;"],
    },
    "5,12:2503 6,14:2322",
    "4,1:2303 5,1:2303 5,12:2503",
  ],
  [
    "in a declaration file",
    {
      "a.d.ts": [
        "declare namespace a { interface I { x: number } }",
        "import c = a.I;",
        "import a = bbbbbbbbbbbb.I;",
        "declare let v: c;",
        "export {};",
      ],
    },
    "a.d.ts:3,12:2503",
    "a.d.ts:2,1:2303 a.d.ts:3,1:2303 a.d.ts:3,12:2503",
  ],
  [
    "in a file that another file augments",
    {
      "a.ts": [
        "namespace a { export interface I { x: number } }",
        "import c = a.I;",
        "import a = bbbbbbbbbbbb.I;",
        "export interface J { y: number }",
      ],
      "b.ts": ["import './a';", "declare module './a' { interface J { z: string } }"],
    },
    "3,12:2503",
    "2,1:2303 3,1:2303 3,12:2503",
  ],
  [
    "beside a class that is the default export, before an alias that a function declares first",
    ["export default class a {}", "import c = a.I;", "import a = bbbbbbbbbbbb.I;", "function c() {}"],
    "2,1:2303 3,1:2303 3,12:2503",
    "3,12:2503",
  ],
  [
    "an alias before it that is exported",
    [
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
      "export { c };",
    ],
    "2,1:2303 3,1:2303 3,12:2304 3,12:2503 5,10:2303",
    "2,1:2303 3,1:2303 3,12:2304 3,12:2503",
  ],
  [
    "behind an exported alias of an alias in a cycle",
    [
      "export import x = p;",
      "import p = q;",
      "import q = p;",
      "namespace a { export interface I { x: number } }",
      "import c = a.I;",
      "import a = bbbbbbbbbbbb.I;",
      "let v: c = { x: '' };",
    ],
    "2,1:2303 3,1:2303 6,12:2503 7,14:2322",
    "2,1:2303 3,1:2303 5,1:2303 6,1:2303 6,12:2503",
  ],
];

async function check([, files, , compilerOptions]: Form, ...flags: string[]) {
  const tsconfig = {
    compilerOptions: {
      strict: true,
      noEmit: true,
      target: "esnext",
      module: "esnext",
      moduleResolution: "bundler",
      lib: ["esnext"],
      types: [],
      ...compilerOptions,
    },
    include: ["*.ts", "*.tsx"],
  };
  const sources = Object.entries(Array.isArray(files) ? { "a.ts": files } : files);
  using dir = tempDir("import-aliases-beside-namespaces", {
    "tsconfig.json": JSON.stringify(tsconfig),
    ...Object.fromEntries(sources.map(([path, lines]) => [path, lines.join("\n") + "\n"])),
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "check", "--no-pretty", ...flags],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const reported = Array.from(
    (stdout + stderr).matchAll(/^(\S+)\((\d+,\d+)\): error TS(\d+)/gm),
    it => `${it[1] === "a.ts" ? "" : it[1] + ":"}${it[2]}:${it[3]}`,
  );
  return { reported: reported.sort(), exitCode };
}

const expected = ([, , errors]: Form) => ({
  reported: errors.split(" ").filter(Boolean).sort(),
  exitCode: errors ? 1 : 0,
});

test.concurrent.each(forms)("%s", async (...form) => {
  expect(await check(form)).toEqual(expected(form));
});

// The order in which the aliases of a file are resolved doesn't depend on the number of threads.
test.concurrent.each(["--threads=1", "--threads=8"])("an alias of a member before it, with %s", async threads => {
  const form = forms.find(form => form[0] === "an alias of a member before it")!;
  expect(await check(form, threads)).toEqual(expected(form));
});

test.concurrent.each(knownDifferences)("not yet like tsc: %s", async (name, files, tsc, bun) => {
  expect(bun).not.toBe(tsc);
  expect(await check([name, files, bun])).toEqual(expected([name, files, bun]));
});

// Random programs of alias-order-fuzz.ts that `bun check` got wrong while it resolved every alias in the order of the
// symbols. TypeScript is the oracle, and it gave one answer for each of them in 100 runs.
test.concurrent.skipIf(!tsc).each([127, 158, 218, 225, 276, 321])("matches tsc on random program %d", async seed => {
  const { ours, theirs } = await checkProgram(bunExe(), seed, 2);
  for (const output of ours) expect(theirs).toContain(output);
});
