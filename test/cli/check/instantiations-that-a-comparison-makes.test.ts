// TypeScript stops a comparison at the third instantiation of one declaration on each side, if each is newer than the one before, and
// takes the rest for granted. It knows which is newer from the order in which it created them. The checker has no such order. It took a
// type that is built from less for an older one, so where each level is made from a smaller type argument than the level above, it
// compared every level and reported what it found at the innermost.
//
// A type that the check of the file has got before the comparison is older than one that the comparison makes: what a type reference or
// an expression in an earlier statement says, and what a declaration in an earlier file says.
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
    ["main.ts(7,14) TS2322"],
  ],
  [
    "a union that names itself, from arrays of functions",
    ["type Node = string | null | Iterable<Node>;", ...assigned("(() => void)[][][]", "Node")],
    [],
  ],
  [
    "levels that declarations after the comparison say",
    [
      "type Box<T> = { value: T };",
      ...assigned("Box<J3[][][]>", "Box<I3[][][]>"),
      "interface I1 { b: Box<string> }",
      "interface I2 { b: Box<I1[]> }",
      "interface I3 { b: Box<I2[][]> }",
      "interface J1 { b: Box<number> }",
      "interface J2 { b: Box<J1[]> }",
      "interface J3 { b: Box<J2[][]> }",
    ],
    [],
  ],

  // The check of the file has got a level before the comparison, so that level is older than the one above it.
  [
    "levels that declarations say",
    [...declared(inner => `: ${inner}`), ...assigned("Box<J3[][][]>", "Box<I3[][][]>")],
    ["main.ts(9,14) TS2322"],
  ],
  [
    "levels that declarations say, in optional properties",
    [...declared(inner => `?: ${inner}`), ...assigned("Box<J3[][][]>", "Box<I3[][][]>")],
    ["main.ts(9,14) TS2322"],
  ],
  [
    "levels that declarations say, in intersections",
    [...declared(inner => `: ${inner} & { tag: 1 }`), ...assigned("Box<J3[][][]>", "Box<I3[][][]>")],
    ["main.ts(9,14) TS2322"],
  ],
  [
    "levels of one height that declarations say",
    [
      "type Box<T> = { v: T };",
      "interface I0 { next: Box<number> }",
      "interface I1 { next: Box<I0> }",
      "interface I2 { next: Box<I1> }",
      "interface I3 { next: Box<I2> }",
      "interface I4 { next: Box<I3> }",
      "type Node = null | { next: Node } | { v: Node };",
      ...assigned("I4", "Node"),
    ],
    ["main.ts(9,14) TS2322"],
  ],
  [
    "levels that earlier statements say, the innermost first",
    [
      ...serialized,
      `type R1 = ${records(1, "unknown")}; type R2 = Record<string, R1>; type R3 = Record<string, R2>; type R4 = Record<string, R3>;`,
      "declare const p3: Serialized<R2>; export const q3 = p3;",
      "declare const p2: Serialized<R3>; export const q2 = p2;",
      ...assigned("Serialized<R4>", "Serializable<Serialized<R4>>"),
    ],
    ["main.ts(9,14) TS2589"],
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
    ["main.ts(12,1) TS2322"],
  ],
  [
    "a level that an earlier statement says, for an inference",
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

  // A level that the comparison comes back to isn't newer than the one it made in between.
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
] as [string, string[], string[]][])("instantiations that a comparison makes: %s", async (_, source, errors) => {
  expect(await check({ "main.ts": source.join("\n") + "\n" })).toEqual({ errors, exitCode: errors.length ? 1 : 0 });
});

// The files compare the same two mapped types, over five records and over two. The answer for one must not depend on whether the task that
// checks it has checked the other.
test.concurrent.each([1, 8])("instantiations that a comparison makes, in two files, %d threads", async threads => {
  const file = (depth: number) =>
    ['import type { A, B } from "./types";', `type R = ${records(depth, "0")};`, ...assigned("A<R>", "B<R>")].join(
      "\n",
    ) + "\n";
  const files = {
    "types.ts": mapped.map(line => `export ${line}\n`).join(""),
    "deep.ts": file(5),
    "shallow.ts": file(2),
  };
  expect(await check(files, `--threads=${threads}`)).toEqual({ errors: ["shallow.ts(4,14) TS2322"], exitCode: 1 });
});

// TypeScript has checked an imported file before the file that imports it, unless the file isn't checked at all. These are the answers of
// `tsc --singleThreaded`.
const main = ['import type { Box, I3, J3 } from "./levels";', ...assigned("Box<J3[][][]>", "Box<I3[][][]>")];
const inAnotherFile = (levels: string[]) => ({
  "levels.ts": levels.map(line => `export ${line}\n`).join(""),
  "main.ts": main.join("\n") + "\n",
});
const as = (to: (name: string, holds: string) => string) =>
  declared(inner => `: ${inner}`).map(line =>
    line.replace(/^type ([IJ]\d) = \{ b: (.*) \};$/, (_, name, holds) => to(name, holds)),
  );
test.concurrent.each(
  [
    ["type literals", declared(inner => `: ${inner}`)],
    ["type literals with optional properties", declared(inner => `?: ${inner}`)],
    ["interfaces", as((name, holds) => `interface ${name} { b: ${holds} }`)],
    ["classes", as((name, holds) => `declare class ${name} { b: ${holds} }`)],
    ["function types", as((name, holds) => `type ${name} = () => ${holds};`)],
    ["methods", as((name, holds) => `interface ${name} { b(): ${holds} }`)],
  ].flatMap(([name, levels]) => [1, 8].map(threads => [name, threads, levels] as [string, number, string[]])),
)("levels that the declarations of another file say: %s, %d threads", async (_, threads, levels) => {
  const told = await check(inAnotherFile(levels), `--threads=${threads}`);
  expect(told).toEqual({ errors: ["main.ts(3,14) TS2322"], exitCode: 1 });
});

test.concurrent.each([1, 8])("levels that a file that isn't checked declares, %d threads", async threads => {
  const ambient = [
    "type Box<T> = { v: T };",
    "interface I0 { next: Box<number> }",
    "interface I1 { next: Box<[I0]> }",
    "interface I2 { next: Box<[[I1]]> }",
    "interface I3 { next: Box<[[[I2]]]> }",
    "interface I4 { next: Box<[[[[I3]]]]> }",
  ];
  const uses = ["type Node = null | { next: Node } | { v: Node } | [Node];", ...assigned("I4", "Node")];
  const unchecked = { "levels.d.ts": ambient.join("\n") + "\n", "main.ts": uses.join("\n") + "\n" };
  expect(await check(unchecked, `--threads=${threads}`, "--skipLibCheck")).toEqual({ errors: [], exitCode: 0 });
  const checked = { "main.ts": [...ambient, ...uses].join("\n") + "\n" };
  expect(await check(checked, `--threads=${threads}`)).toEqual({ errors: ["main.ts(9,14) TS2322"], exitCode: 1 });
});

// TypeScript reports both assignments. It compares `last` first, and the two levels that it makes there are the second and the third of
// `send`, so the third isn't newer than the first. A task can't tell which types an earlier comparison has made: another task may have
// made the comparison, and then this one only reads the result.
test.failing("a level that the comparison of an earlier property has made", async () => {
  const source = [
    "type DeepPartial<T> = T extends object ? { [K in keyof T]?: DeepPartial<T[K]> } : T;",
    "type Envelope<T> = { data: T };",
    "type Api<T> = {",
    "  last: DeepPartial<Envelope<Envelope<T>>>;",
    "  send: (patch: DeepPartial<Envelope<Envelope<Envelope<T>>>>) => void;",
    "};",
    'declare const narrow: Api<"a">;',
    "export const wide: Api<string> = narrow;",
    "declare const wide2: Api<string>;",
    'export const narrow2: Api<"a"> = wide2;',
  ];
  expect(await check({ "main.ts": source.join("\n") + "\n" })).toEqual({
    errors: ["main.ts(10,14) TS2322", "main.ts(8,14) TS2322"],
    exitCode: 1,
  });
});
