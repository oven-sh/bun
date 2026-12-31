// An exported and a local declaration of one name are two symbols (TS2395). The local one lists both declarations, but has only its own meanings.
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

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, object, Record<string, string>, string[]]>([
  [
    "the type parameters of both count",
    {},
    {
      "main.ts": `export class Lazy<T> { value!: T }
type Lazy = Lazy[];
declare const lazy: Lazy;
lazy;
`,
    },
    ["main.ts(1,14) TS2395", "main.ts(2,6) TS2395", "main.ts(2,13) TS2314", "main.ts(3,21) TS2314"],
  ],
  [
    "an alias has the type parameters",
    {},
    {
      "main.ts": `export type Wide<T> = { wide: T };
interface Wide { narrow: 1 }
export function read(value: Wide<number>): Wide { return value }
`,
    },
    ["main.ts(1,13) TS2395", "main.ts(2,11) TS2395", "main.ts(3,44) TS2314"],
  ],
  [
    "an enum has none",
    {},
    {
      "main.ts": `export class Kind<T> { value!: T }
enum Kind { A }
export const text: string = null! as Kind;
`,
    },
    ["main.ts(1,14) TS2395", "main.ts(2,6) TS2395", "main.ts(3,14) TS2322"],
  ],
  [
    "`export { f as default }` finds the class",
    {},
    {
      "main.ts": `import found, { run } from "./run";
found();
new found();
run();
`,
      "run.ts": `export function run() {}
export { run as default };
class run {}
`,
    },
    ["main.ts(2,1) TS2348", "run.ts(1,17) TS2395", "run.ts(3,7) TS2395"],
  ],
  [
    "`export default` finds the enum",
    {},
    {
      "main.ts": `import Found from "./found";
export const value: Found = Found.A;
`,
      "found.ts": `export function found() {}
export default found;
enum found { A }
`,
    },
    ["found.ts(1,17) TS2395", "found.ts(3,6) TS2395", "main.ts(2,21) TS2304"],
  ],
  [
    "`export { f }` finds the interface",
    { verbatimModuleSyntax: true },
    {
      "main.ts": `export function prefix() {}
export { prefix };
interface prefix {}
`,
    },
    ["main.ts(1,17) TS2323", "main.ts(2,10) TS1205", "main.ts(2,10) TS2323"],
  ],
  [
    "the first class has the base class",
    {},
    {
      "main.ts": `class Base { twice() { return 1 } }
export class Sub extends Base { own = 1 }
class Sub { other = 1 }
new Sub().twice();
new Sub().other;
`,
    },
    ["main.ts(2,14) TS2395", "main.ts(3,7) TS2395", "main.ts(5,11) TS2339"],
  ],
  [
    "the first class has no base class",
    {},
    {
      "main.ts": `class Base { twice() { return 1 } }
export class Sub { own = 1 }
class Sub extends Base { other = 1 }
new Sub().twice();
`,
    },
    ["main.ts(2,14) TS2395", "main.ts(3,7) TS2395", "main.ts(4,11) TS2339"],
  ],
  [
    "an interface doesn't inherit from the class",
    {},
    {
      "main.ts": `class Base { twice() { return 1 } }
export class Sub extends Base { own = 1 }
interface Sub { other: 1 }
declare const sub: Sub;
sub.twice();
sub.other;
`,
    },
    ["main.ts(2,14) TS2395", "main.ts(3,11) TS2395", "main.ts(5,5) TS2339"],
  ],
  [
    "all are exported",
    {},
    {
      "main.ts": `class Base { twice() { return 1 } }
export class Sub extends Base { own = 1 }
export interface Sub { other: 1 }
export namespace Sub { export const inner = 1 }
new Sub().twice();
new Sub().other;
Sub.inner;
`,
    },
    [],
  ],
  [
    "classes: the type parameters of one name are two",
    {},
    {
      "main.ts": `export class X<T> { c!: T }
class X<T> { c!: T }
export let one: X<number>;
export let two: X<number, string>;
`,
    },
    [
      "main.ts(1,14) TS2395",
      "main.ts(1,14) TS2428",
      "main.ts(2,7) TS2395",
      "main.ts(2,7) TS2428",
      "main.ts(3,17) TS2314",
    ],
  ],
  [
    "interfaces: the type parameters of one name are two",
    {},
    {
      "main.ts": `export interface X<T> { i: T }
interface X<T> { i: T }
let one!: X<number>;
let two!: X<number, string>;
export const three = [one, two];
`,
    },
    [
      "main.ts(1,18) TS2395",
      "main.ts(1,18) TS2428",
      "main.ts(2,11) TS2395",
      "main.ts(2,11) TS2428",
      "main.ts(3,11) TS2314",
    ],
  ],
  [
    "a class and an interface: the type parameters of one name are two",
    {},
    {
      "main.ts": `export class X<T> { c!: T }
interface X<T> { i: T }
let one!: X<number>;
export const two = one;
`,
    },
    [
      "main.ts(1,14) TS2395",
      "main.ts(1,14) TS2428",
      "main.ts(2,11) TS2395",
      "main.ts(2,11) TS2428",
      "main.ts(3,11) TS2314",
    ],
  ],
  [
    "an alias and a class: the type parameters of one name are two",
    {},
    {
      "main.ts": `export type X<T> = { t: T };
class X<T> { c!: T }
let one!: X<number>;
export const two = one;
`,
    },
    ["main.ts(1,13) TS2395", "main.ts(2,7) TS2395", "main.ts(3,11) TS2314"],
  ],
  [
    "all are exported: one type parameter",
    {},
    {
      "main.ts": `export interface X<T> { i: T }
export interface X<T> { j: T }
export let one: X<number>;
`,
    },
    [],
  ],
  [
    "none is exported: one type parameter",
    {},
    {
      "main.ts": `interface X<T> { i: T }
interface X<T> { j: T }
export let one: X<number>;
`,
    },
    [],
  ],
])("%s", async (_, options, files, errors) => {
  using dir = tempDir("check-exported-and-local-declarations", {
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, ...options } }),
  });
  const { stdout, stderr } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^(\w+\.ts)\((\d+),(\d+)\): error (TS\d+)/gm);
  const order = (a: string[], b: string[]) =>
    a[1] === b[1] ? +a[2] - +b[2] || +a[3] - +b[3] || (a[4] < b[4] ? -1 : 1) : a[1] < b[1] ? -1 : 1;
  const sorted = [...told].sort(order);
  expect(sorted.map(([, file, line, column, code]) => `${file}(${line},${column}) ${code}`)).toEqual(errors);
});
