// Where an intersection is checked for properties that contradict each other, the properties of its members are listed. For a conditional type those are
// the properties of its constraint, and an alias that this leads back to refers to itself.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const aliases = (navigators: string, groups = "G extends { [name: string]: any } ? Screens<G> : {}") => `
type Screen<T> = T extends { config: any } ? Params<T> : 1;
type Screens<S> = { [K in keyof S]: Screen<S[K]> };
type Groups<G> = ${groups};
type Flat<T> = { [K in keyof T]: T[K] };
export type Params<T extends { config: ${navigators} }> = Flat<Screens<T["config"]["screens"]> & Groups<T["config"]["groups"]>>;
`;

// The errors are those of TypeScript 7.0.2.
test.concurrent.each([
  [
    "required properties",
    true,
    aliases("{ screens: Record<string, any>; groups: Record<string, any> }"),
    ["2,46 TS2315", "6,13 TS2456"],
  ],
  [
    "optional properties",
    true,
    aliases("{ screens?: Record<string, any>; groups?: Record<string, any> }"),
    ["2,46 TS2315", "6,13 TS2456"],
  ],
  [
    "optional properties without strictNullChecks",
    false,
    aliases("{ screens?: Record<string, any>; groups?: Record<string, any> }"),
    ["2,46 TS2315", "6,13 TS2456"],
  ],
  ["properties with names", true, aliases("{ screens: { a: 1 }; groups: { b: 1 } }"), []],
  [
    "no conditional type",
    true,
    aliases("{ screens: Record<string, any>; groups: Record<string, any> }", "{ [K in keyof G]: 1 }"),
    [],
  ],
] as [string, boolean, string, string[]][])(
  "an alias that an intersection leads back to: %s",
  async (_, strictNullChecks, source, expected) => {
    using dir = tempDir("check-alias-through-an-intersection", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { strict: true, strictNullChecks, noEmit: true, lib: ["esnext"], types: [] },
      }),
      "main.ts": source,
    });
    const { stdout, stderr } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
      ...bunEnv,
      NO_COLOR: "1",
    });
    const errors = (stdout + stderr).matchAll(/^main\.ts\((\d+,\d+)\): error (TS\d+)/gm);
    expect([...errors].map(([, at, code]) => `${at} ${code}`)).toEqual(expected);
  },
);
