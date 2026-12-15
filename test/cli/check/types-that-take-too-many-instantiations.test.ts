// TypeScript allows 5,000,000 instantiations in a statement. The type of a property that needs more is cut short and, as in TypeScript, stays that way
// for the rest of the check. It used to be computed again in each statement that reads the property, up to the limit.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const numbers = Array.from({ length: 200 }, (_, i) => i).join(" | ");
const library = `type Numbers = ${numbers};
type Each<A, B, C> = A extends unknown ? B extends unknown ? C extends unknown ? A extends B ? 1 : never : never : never : never;
interface Wrapper<T> { value: T }
interface Box<T> { each: Each<T, T, T>; one: Wrapper<T>; two: Wrapper<T> }
declare const box: Box<Numbers>;
`;

const digits = "type D = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;";

// The errors are those of TypeScript 7.1. Each list of statements is a file. A debug build takes too long for these.
test.concurrent.skipIf(isDebug || isASAN).each([
  [
    "a later file finds the properties that were cut short",
    [
      ["const both: { each: 1; one: object } = box;"],
      ["box.each;", "const one: string = box.one;", "const two: string = box.two;"],
    ],
    ["0.ts(6,7) TS2589", "1.ts(3,7) TS2322"],
  ],
  [
    "the inference from a return type cuts a property short",
    [
      [
        "interface Made<U> { each: U; one: Wrapper<U> }",
        "interface Wanted<T> { one: Wrapper<T>; each: Each<T, T, T> }",
        "declare const make: <U>(from: U) => Made<U>;",
        "const made: (from: 1) => Wanted<Numbers> = make;",
        "const one: string = made(1).one;",
      ],
    ],
    ["0.ts(9,7) TS2589"],
  ],
  [
    "a type just below it and one just above it",
    [
      [
        digits,
        "type Hundred = `${D}${D}`;",
        "type Below = Each<Hundred, Hundred, Hundred | `a${0 | 1 | 2 | 3 | 4}${D}`>;",
        "type Above = Each<Hundred, Numbers, `b${Hundred}`>;",
      ],
    ],
    ["0.ts(9,14) TS2589"],
  ],
  [
    "each argument starts a new count",
    [
      [
        digits,
        "declare function both<T, U>(t: T[], u: U[], a: Each<T, T, T>, b: Each<U, U, U>): void;",
        "declare const a: `a${D}${D}`[], b: `b${D}${D}`[], one: 1;",
        "const none: string = both(a, b, one, one);",
      ],
    ],
    ["0.ts(9,7) TS2322"],
  ],
  [
    "the keys of one mapped type count for every intersection that has it",
    [
      [
        digits,
        "type Name<T, K, I> = K extends T | I ? never : K;",
        "type Renamed<T, I> = { [K in `${D}${D}${D}` as Name<T, K, I>]: 1 };",
        "type Tagged<N> = N extends unknown ? { tag: N } : never;",
        "type Keys<T> = keyof T;",
        "type Few = Keys<Tagged<`${D}${D}`> & Renamed<1, 2>>;",
        "type Many = Keys<Tagged<`${0 | 1}${D}${D}${D}`> & Renamed<1, 2>>;",
      ],
    ],
    ["0.ts(12,13) TS2589"],
  ],
] as [string, string[][], string[]][])("the limit of instantiations: %s", async (_, files, expected) => {
  using dir = tempDir("check-too-many-instantiations", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
    ...Object.fromEntries(files.map((statements, i) => [`${i}.ts`, (i ? "" : library) + statements.join("\n")])),
  });
  const { stdout } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), { ...bunEnv, NO_COLOR: "1" });
  const errors = stdout.matchAll(/^(\S+): error (TS\d+)/gm);
  expect([...errors].map(([, at, code]) => `${at} ${code}`)).toEqual(expected);
});

// The errors are those of TypeScript 7.0.2. A debug build takes too long for so many instantiations.
test.concurrent.skipIf(isDebug || isASAN).each([
  [
    "read three times",
    ["box.each;", "box.each;", "box.each;", "export const one: string = box.one;"],
    ["6,1 TS2589", "9,14 TS2322"],
  ],
  [
    "called three times",
    ["box.each();", "box.each();", "box.each();", "export const one: string = box.one;"],
    ["6,1 TS2589", "9,14 TS2322"],
  ],
  // `two` has the same declared type as `one`, whose type is cut short as well.
  [
    "compared along with another property",
    [
      "export const both: { each: 1; one: object } = box;",
      "export const two: string = box.two;",
      "export const one: string = box.one;",
    ],
    ["6,14 TS2589", "7,14 TS2322"],
  ],
  [
    "inferred from along with another property",
    [
      "declare function infer<U>(from: { each: unknown; one: U }): U;",
      "export const inferred: number = infer(box);",
      "export const two: string = box.two;",
      "export const one: string = box.one;",
    ],
    ["7,33 TS2589", "8,14 TS2322"],
  ],
] as [string, string[], string[]][])(
  "a property whose type takes too many instantiations, %s",
  async (_, statements, expected) => {
    using dir = tempDir("check-too-many-instantiations", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
      "main.ts": `${library}${statements.join("\n")}\n`,
    });
    for (const threads of [1, 8]) {
      const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
      const { stdout, stderr } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
      const errors = (stdout + stderr).matchAll(/^main\.ts\((\d+,\d+)\): error (TS\d+)/gm);
      expect([...errors].map(([, at, code]) => `${at} ${code}`)).toEqual(expected);
    }
  },
);
