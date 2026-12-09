// TypeScript allows 5,000,000 instantiations in a statement. The type of a property that needs more is cut short and, as in TypeScript, stays that way
// for the rest of the file. It used to be computed again in each statement that reads the property, up to the limit.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const numbers = Array.from({ length: 200 }, (_, i) => i).join(" | ");
const library = `type Numbers = ${numbers};
type Each<A, B, C> = A extends unknown ? B extends unknown ? C extends unknown ? A extends B ? 1 : never : never : never : never;
interface Box<T> { each: Each<T, T, T>; value: T }
declare const box: Box<Numbers>;
`;

// The errors are those of TypeScript 7.0.2. A debug build takes too long for so many instantiations.
test.concurrent.skipIf(isDebug || isASAN).each([
  ["read three times", 1, "box.each;\n"],
  ["read three times", 8, "box.each;\n"],
  ["called three times", 1, "box.each();\n"],
  ["called three times", 8, "box.each();\n"],
])("a property whose type takes too many instantiations, %s, with %i threads", async (_, threads, use) => {
  using dir = tempDir("check-too-many-instantiations", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
    "main.ts": `${library}${use.repeat(3)}export const value: string = box.value;\n`,
  });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const errors = (stdout + stderr).matchAll(/^main\.ts\((\d+,\d+)\): error (TS\d+)/gm);
  expect([...errors].map(([, at, code]) => `${at} ${code}`)).toEqual(["5,1 TS2589", "8,14 TS2322"]);
});
