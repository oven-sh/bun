// TypeScript stops a comparison at the third instantiation of one declaration that the comparison itself makes on each side, and takes the
// rest for granted. Each level below is made from a smaller type argument than the level above. The checker took a smaller type for an
// older one, compared every level, and reported what it found at the innermost.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "esnext", lib: ["esnext"], types: [] },
});

const records = (depth: number, innermost: string) =>
  `${"Record<string, ".repeat(depth)}${innermost}${">".repeat(depth)}`;
const serialized = [
  "type Serializable<T> = string | { [K in keyof T]: Serializable<T[K]> };",
  "type Check<R> = R extends Serializable<R> ? R : never;",
  "type Json = Array<Json> | { [key: string]: Json };",
  "type Serialized<T> = T extends object ? { [K in keyof T]: Serialized<T[K]> } : Json;",
];
const boxes = "type Boxes = Box<Box<Box<Box<Box<0>>>>>;";
const assigned = (from: string, to: string) => [`declare const from: ${from};`, `export const to: ${to} = from;`];

// The errors are those of TypeScript 7.0.2.
test.concurrent.each([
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
    ["(6,21) TS2589"],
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
    [
      "type A<T> = T extends object ? { [K in keyof T]: A<T[K]> } : string;",
      "type B<T> = T extends object ? { [K in keyof T]: B<T[K]> } : number;",
      `type R = ${records(5, "0")};`,
      ...assigned("A<R>", "B<R>"),
    ],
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
    "an inference, which stops at the second",
    [
      "type S<T> = T extends object ? { [K in keyof T]: S<T[K]> } : number;",
      "type G<T, X> = T extends object ? { [K in keyof T]: G<T[K], X> } : X;",
      `type R = ${records(4, "0")};`,
      "declare function f<X>(t: G<R, X>): X;",
      "declare const s: S<R>;",
      "export const inferred = f(s);",
      "export const to: number = inferred;",
    ],
    ["(7,14) TS2322"],
  ],
  [
    "a union that names itself, from arrays of functions",
    ["type Node = string | null | Iterable<Node>;", ...assigned("(() => void)[][][]", "Node")],
    [],
  ],
  [
    "levels that declarations say, which exist before the comparison",
    [
      "type Box<T> = { value: T };",
      "type I1 = { b: Box<string> };",
      "type I2 = { b: Box<I1[]> };",
      "type I3 = { b: Box<I2[][]> };",
      "type J1 = { b: Box<number> };",
      "type J2 = { b: Box<J1[]> };",
      "type J3 = { b: Box<J2[][]> };",
      ...assigned("Box<J3[][][]>", "Box<I3[][][]>"),
    ],
    ["(9,14) TS2322"],
  ],
] as [string, string[], string[]][])("instantiations that a comparison makes: %s", async (_, source, errors) => {
  using dir = tempDir("check-instantiations-of-a-comparison", {
    "tsconfig.json": tsconfig,
    "main.ts": source.join("\n") + "\n",
  });
  const { stdout, stderr } = await run([bunExe(), "check", "--no-pretty"], String(dir), { ...bunEnv, NO_COLOR: "1" });
  const told = (stdout + stderr).matchAll(/^main\.ts(\(\d+,\d+\)): error (TS\d+)/gm);
  expect([...told].map(([, at, code]) => `${at} ${code}`).sort()).toEqual(errors);
});

// The files compare the same two mapped types, over five records and over two. The answer for one must not depend on whether the task that
// checks it has checked the other.
test.concurrent.each([1, 8])("instantiations that a comparison makes, in two files, %d threads", async threads => {
  const file = (depth: number) =>
    ['import type { A, B } from "./types";', `type R = ${records(depth, "0")};`, ...assigned("A<R>", "B<R>")].join(
      "\n",
    ) + "\n";
  using dir = tempDir("check-instantiations-of-a-comparison", {
    "tsconfig.json": tsconfig,
    "types.ts":
      "export type A<T> = T extends object ? { [K in keyof T]: A<T[K]> } : string;\n" +
      "export type B<T> = T extends object ? { [K in keyof T]: B<T[K]> } : number;\n",
    "deep.ts": file(5),
    "shallow.ts": file(2),
  });
  const command = [bunExe(), "check", "--no-pretty", `--threads=${threads}`];
  const { stdout, stderr } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const told = (stdout + stderr).matchAll(/^(\w+\.ts\(\d+,\d+\)): error (TS\d+)/gm);
  expect([...told].map(([, at, code]) => `${at} ${code}`).sort()).toEqual(["shallow.ts(4,14) TS2322"]);
});
