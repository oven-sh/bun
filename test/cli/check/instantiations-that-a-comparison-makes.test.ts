// TypeScript stops a comparison at the third instantiation of one declaration on each side, if each is newer than the one before, and
// takes the rest for granted. It knows which is newer from the order in which it created them. The checker has no such order. It took a
// type that is built from less for an older one, so where each level is made from a smaller type argument than the level above, it
// compared every level and reported what it found at the innermost.
//
// Now an instantiation of a mapped type, a type literal or a function type whose type arguments are parts of those of the entry before it
// is the newer one: only the members of that entry lead to it.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "esnext", lib: ["esnext"], types: [] },
});

/** The errors of `bun check` in `files`, as `file(line,column) code`, and its exit code. */
async function check(files: Record<string, string>, ...flags: string[]) {
  using dir = tempDir("check-instantiations-of-a-comparison", { "tsconfig.json": tsconfig, ...files });
  const command = [bunExe(), "check", "--no-pretty", ...flags];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const told = (stdout + stderr).matchAll(/^(\S+\.ts\(\d+,\d+\)): error (TS\d+)/gm);
  return { errors: [...told].map(([, at, code]) => `${at} ${code}`).sort(), exitCode };
}
const told = (...errors: string[]) => ({ errors, exitCode: errors.length ? 1 : 0 });
const text = (lines: string[]) => lines.join("\n") + "\n";

const records = (depth: number, innermost: string) =>
  `${"Record<string, ".repeat(depth)}${innermost}${">".repeat(depth)}`;
const serialized = [
  "type Serializable<T> = string | { [K in keyof T]: Serializable<T[K]> };",
  "type Check<R> = R extends Serializable<R> ? R : never;",
  "type Json = Array<Json> | { [key: string]: Json };",
  "type Serialized<T> = T extends object ? { [K in keyof T]: Serialized<T[K]> } : Json;",
];
const mapped = [
  "type A<T> = T extends object ? { [K in keyof T]: A<T[K]> } : string;",
  "type B<T> = T extends object ? { [K in keyof T]: B<T[K]> } : number;",
];
const boxes = "type Boxes = Box<Box<Box<Box<Box<0>>>>>;";
const assigned = (from: string, to: string) => [`declare const from: ${from};`, `export const to: ${to} = from;`];
// Each level is a type literal of its own, and what it holds is what its declaration says.
const declared = (hold: (inner: string) => string) => [
  "type Box<T> = { value: T };",
  `type I1 = { b${hold("Box<string>")} };`,
  `type I2 = { b${hold("Box<I1[]>")} };`,
  `type I3 = { b${hold("Box<I2[][]>")} };`,
  `type J1 = { b${hold("Box<number>")} };`,
  `type J2 = { b${hold("Box<J1[]>")} };`,
  `type J3 = { b${hold("Box<J2[][]>")} };`,
];

// The errors are those of TypeScript 7.0.2.
test.concurrent.each([
  // The comparison makes every level below the first, so the third is where it stops.
  [
    "a mapped type over four records",
    [...serialized, `type Payload = Serialized<${records(4, "unknown")}>;`, ...assigned("Check<Payload>", "Payload")],
    [],
  ],
  [
    "a mapped type over five records",
    [...serialized, `type Payload = Serialized<${records(5, "unknown")}>;`, ...assigned("Check<Payload>", "Payload")],
    [],
  ],
  [
    "a mapped type over three records, which ends before the third",
    [...serialized, `type Payload = Serialized<${records(3, "unknown")}>;`, ...assigned("Check<Payload>", "Payload")],
    ["main.ts(6,21) TS2589"],
  ],
  [
    "a mapped type over four records, without the conditional type",
    [
      ...serialized,
      `type Payload = Serialized<${records(4, "unknown")}>;`,
      ...assigned("Payload", "Serializable<Payload>"),
    ],
    [],
  ],
  [
    "two mapped types that differ at the innermost level",
    [...mapped, `type R = ${records(5, "0")};`, ...assigned("A<R>", "B<R>")],
    [],
  ],
  [
    "two type literals that differ at the innermost level",
    [
      "type Box<T> = { box: T };",
      'type A<T> = { inner: T extends { box: unknown } ? A<T["box"]> : string };',
      'type B<T> = { inner: T extends { box: unknown } ? B<T["box"]> : number };',
      boxes,
      ...assigned("A<Boxes>", "B<Boxes>"),
    ],
    [],
  ],
  [
    "two function types that differ at the innermost level",
    [
      "type Box<T> = { box: T };",
      "type A<T> = () => T extends Box<infer U> ? A<U> : string;",
      "type B<T> = () => T extends Box<infer U> ? B<U> : number;",
      boxes,
      ...assigned("A<Boxes>", "B<Boxes>"),
    ],
    [],
  ],
  [
    "a union that names itself, from arrays of functions",
    ["type Node = string | null | Iterable<Node>;", ...assigned("(() => void)[][][]", "Node")],
    [],
  ],

  // Not every lower type is newer.
  [
    "levels that declarations say: each is a type literal of its own",
    [...declared(inner => `: ${inner}`), ...assigned("Box<J3[][][]>", "Box<I3[][][]>")],
    ["main.ts(9,14) TS2322"],
  ],
  [
    "levels that declarations say, in optional properties",
    [...declared(inner => `?: ${inner}`), ...assigned("Box<J3[][][]>", "Box<I3[][][]>")],
    ["main.ts(9,14) TS2322"],
  ],
  [
    "a type that the comparison meets again after a lower one",
    [
      "type F<T> = { flip: F<T extends [infer U] ? U : [T]>; v: string };",
      "type G<T> = { flip: G<[T]>; v: T extends [[infer _]] ? number : string };",
      ...assigned("F<[0]>", "G<0>"),
    ],
    ["main.ts(4,14) TS2322"],
  ],
  [
    "a lower type that the first of the three is built from",
    [
      "type Z<T> = T extends unknown ? 0 : never;",
      "type A<T> = { v: T extends [infer K, unknown] ? A<[K]> : T extends 0 ? string : A<Z<T>> };",
      "type B<T> = { v: T extends [infer K, unknown] ? B<[K]> : T extends 0 ? number : B<Z<T>> };",
      ...assigned('A<["a", A<0>]>', 'B<["a", B<0>]>'),
    ],
    ["main.ts(5,14) TS2322"],
  ],
  // An inference keeps the order by height.
  [
    "an inference through two levels, one of which an earlier statement says",
    [
      "type S<T> = T extends object ? { [K in keyof T]: S<T[K]> } : number;",
      "type G<T, X> = T extends object ? { [K in keyof T]: G<T[K], X> } : X;",
      "type R1 = Record<string, 0>;",
      "type R2 = Record<string, R1>;",
      "export declare const inner: S<R1>;",
      "declare function f<X>(t: G<R2, X>): X;",
      "declare const s: S<R2>;",
      "export const inferred = f(s);",
      "export const to: number = inferred;",
    ],
    [],
  ],
] as [string, string[], string[]][])("instantiations that a comparison makes: %s", async (_, source, errors) => {
  expect(await check({ "main.ts": text(source) })).toEqual(told(...errors));
});

// What TypeScript reports here depends on what the file checked before the comparison: a type that exists keeps its low id, and isn't
// the newer one. The checker answers as TypeScript does when the comparison is the first to need the types, so it reports nothing
// where TypeScript 7.0.2 reports the error in the third column.
test.concurrent.each([
  [
    "levels that earlier statements say, the innermost first",
    [
      ...serialized,
      `type R1 = ${records(1, "unknown")}; type R2 = Record<string, R1>; type R3 = Record<string, R2>; type R4 = Record<string, R3>;`,
      "declare const p3: Serialized<R2>; export const q3 = p3;",
      "declare const p2: Serialized<R3>; export const q2 = p2;",
      ...assigned("Serialized<R4>", "Serializable<Serialized<R4>>"),
    ],
    "main.ts(9,14) TS2589",
  ],
  [
    "levels that earlier calls return",
    [
      ...mapped,
      "declare function wrap<T>(t: T): { w: T };",
      "declare function toA<T>(t: T): A<T>;",
      "declare function toB<T>(t: T): B<T>;",
      "const r1 = wrap(0 as const); const a1 = toA(r1);",
      "const r2 = wrap(r1); const a2 = toA(r2);",
      "const r3 = wrap(r2); const a3 = toA(r3);",
      "const r4 = wrap(r3); const a4 = toA(r4);",
      "const r5 = wrap(r4); const a5 = toA(r5);",
      "let b5 = toB(r5);",
      "b5 = a5;",
      "export { a1, a2, a3, a4, b5 };",
    ],
    "main.ts(12,1) TS2322",
  ],
] as [string, string[], string][])("a level that exists before the comparison: %s", async (_, source, theirs) => {
  expect(theirs).not.toBe("");
  expect(await check({ "main.ts": text(source) })).toEqual(told());
});

// The comparison of five levels stops at the third, above the two that the other file compares.
test.concurrent.each([1, 8])("two files that compare two depths of one mapped type, %d threads", async threads => {
  const inFile = (depth: number) =>
    text(['import type { A, B } from "./types";', `type R = ${records(depth, "0")};`, ...assigned("A<R>", "B<R>")]);
  const files = {
    "types.ts": mapped.map(line => `export ${line}\n`).join(""),
    "deep.ts": inFile(5),
    "shallow.ts": inFile(2),
  };
  expect(await check(files, `--threads=${threads}`)).toEqual(told("shallow.ts(4,14) TS2322"));
});

// A mapped type over an interface is as deeply nested as the interface, which has the identity of its declaration only if no type node
// has said it. Which of the two asks first depends on what the task has checked, so such a type keeps the order by height, and the
// error that TypeScript doesn't report here stays.
test.concurrent.each([1, 8])("a mapped type over an interface that another file names, %d threads", async threads => {
  const files = {
    "types.ts": text([
      "export interface I<X> { a: X }",
      "export interface Holder<X> { v: I<X> }",
      "export type W<T, P> = P extends [infer Q] ? { [K in keyof T]: W<T, Q> } : string;",
      "export type V<T, P> = P extends [infer Q] ? { [K in keyof T]: V<T, Q> } : number;",
      "export type P4 = [[[[0]]]];",
    ]),
    "a.ts": text([
      'import type { Holder, W, V, P4 } from "./types";',
      "declare const h: Holder<0>;",
      "declare function w<T>(t: T): W<T, P4>;",
      "declare function v<T>(t: T): V<T, P4>;",
      "const from = w(h.v);",
      "export let to = v(h.v);",
      "to = from;",
    ]),
    "b.ts": text(['import type { I } from "./types";', "export declare const named: I<0>;"]),
  };
  expect(await check(files, `--threads=${threads}`)).toEqual(told("a.ts(7,1) TS2322"));
});
