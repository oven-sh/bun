import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const mapped = "type Writable<T> = { -readonly [K in keyof T]: T[K] };";
const errorsIn = async (lines: string[]) => {
  using dir = tempDir("check-mapped-array-types-in-intersections", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
    "a.ts": [mapped, ...lines, ""].join("\n"),
  });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  return stdout.split("\n").filter(line => line.includes("error TS"));
};

test("a mapped type over an array's type parameter is assignable to an intersection with an array", async () => {
  expect(
    await errorsIn([
      "export function f<T extends readonly [string, ...string[]], R extends [string, ...string[]], A extends unknown[]>(",
      "  w: Writable<T>, p: Partial<R>, r: { v: Writable<T> }, m: { [K in keyof A]: A[K][] },",
      ") {",
      "  const a: string[] & [string, ...string[]] = w;",
      "  const b: (string | undefined)[] & { length: number } = p;",
      "  const c: { v: string[] | undefined } & { v: [string, ...string[]] } = r;",
      "  const d: string[] & { x?: number } = w;",
      "  const e: unknown[][] & { length: number } = m;",
      "}",
    ]),
  ).toEqual([]);
});

test("type arguments with a mapped type over an array's type parameter are inferred from the return type", async () => {
  expect(
    await errorsIn([
      "interface Config { name: string; values: string[] | undefined }",
      "declare class Column<C extends Config & { values: [string, ...string[]] }> {",
      "  config: C;",
      "  constructor(name: C['name'], values: C['values']);",
      "}",
      "export function column<U extends string, T extends Readonly<[U, ...U[]]>>(values: Writable<T>) {",
      "  return <N extends string>(name: N): Column<{ name: N; values: Writable<T> }> => new Column(name, values);",
      "}",
    ]),
  ).toEqual([]);
});

test("a mapped type over an array's type parameter that isn't assignable to an intersection", async () => {
  expect(
    await errorsIn([
      "export function f<T extends readonly [string, ...string[]]>(w: Writable<T>, r: Readonly<T>) {",
      "  const a: string[] & { x: number } = w;",
      "  const b: number[] & { length: number } = w;",
      "  const c: string[] & { length: number } = r;",
      "  const d: string[] & { length: string } = w;",
      "}",
    ]),
  ).toEqual([
    "a.ts(3,9): error TS2322: Type 'Writable<T>' is not assignable to type 'string[] & { x: number; }'.",
    "a.ts(4,9): error TS2322: Type 'Writable<T>' is not assignable to type 'number[] & { length: number; }'.",
    "a.ts(5,9): error TS2322: Type 'Readonly<T>' is not assignable to type 'string[] & { length: number; }'.",
    "a.ts(6,9): error TS2322: Type 'Writable<T>' is not assignable to type 'string[] & { length: string; }'.",
  ]);
});
