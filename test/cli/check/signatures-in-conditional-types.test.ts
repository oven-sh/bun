// An object type in a conditional type is generic in the type parameters that `infer` declares there, wherever it is in the conditional type, and so are its
// signatures. Comparing two instantiations resolves what the signatures return.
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
};
const circularAlias = "error TS2456: Type alias 'T' circularly references itself.";
const circularReturn = "error TS2577: Return type annotation circularly references itself.";

test.concurrent.each([
  ["a call signature in the false branch", "2 extends [infer I] ? 1 : { (): T }", `m.ts(1,64): ${circularReturn}`],
  [
    "a construct signature in the false branch",
    "2 extends [infer I] ? 1 : { new (): T }",
    `m.ts(1,68): ${circularReturn}`,
  ],
  ["a function type in the false branch", "2 extends [infer I] ? 1 : () => T", `m.ts(1,64): ${circularReturn}`],
  ["a method in the false branch", "2 extends [infer I] ? 1 : { m(): T }", `m.ts(1,65): ${circularReturn}`],
  ["a nested type in the false branch", "2 extends [infer I] ? 1 : { a: { (): T } }", `m.ts(1,69): ${circularReturn}`],
  [
    "a parameter in the false branch",
    "2 extends [infer I] ? 1 : (a: T) => 1",
    "m.ts(1,59): error TS2502: 'a' is referenced directly or indirectly in its own type annotation.",
  ],
  ["a call signature in the check type", "{ (): T } extends infer I ? I : 1", `m.ts(1,38): ${circularReturn}`],
])("%s", async (_, type, expected) => {
  using dir = tempDir("check-signatures-in-conditional-types", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: ["m.ts"] }),
    "m.ts": `export type T = Parameters<(x: ${type}) => void>;\n`,
  });
  for (const threads of [1, 2, 8, 64]) {
    const { stdout } = await run([bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."], String(dir), {
      ...bunEnv,
      NO_COLOR: "1",
    });
    expect(
      stdout
        .split("\n")
        .filter(line => line.includes("error TS"))
        .sort(),
    ).toEqual([`m.ts(1,13): ${circularAlias}`, expected].sort());
  }
});
