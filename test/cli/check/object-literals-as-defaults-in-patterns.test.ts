// A destructured parameter's default is checked twice. Of the two types of `{}`, the widened one stays. `bun check` kept the other.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const source = `export const arrow = ({ options = {} }, key: string) => options[key];
export const literal = {
  method({ options = {} }, key: string) {
    return options[key];
  },
};
export function declaration({ options = {} }, key: string) {
  return options[key];
}
export const union = ({ value = Math.random() < 0.5 ? {} : 1 }) => {
  const unknown: string = value;
};
export const readByAnotherDefault = ({ options = {}, other = options }, key: string) => options[key];
`;

test("an empty object literal as the default of a destructured parameter", async () => {
  using dir = tempDir("check-object-literals-as-defaults", {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, target: "es2022", lib: ["esnext"], types: [] },
    }),
    "a.ts": source,
  });
  for (const threads of [1, 8]) {
    const command = [bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."];
    const { stdout } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    expect(stdout.split("\n").filter(line => line.includes("error TS"))).toEqual([
      "a.ts(1,57): error TS7053: Element implicitly has an 'any' type because expression of type 'string' can't be used to index type '{}'.",
      "a.ts(4,12): error TS7053: Element implicitly has an 'any' type because expression of type 'string' can't be used to index type '{}'.",
      "a.ts(8,10): error TS7053: Element implicitly has an 'any' type because expression of type 'string' can't be used to index type '{}'.",
      "a.ts(11,9): error TS2322: Type '{}' is not assignable to type 'string'.",
      "a.ts(13,40): error TS7022: 'options' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
    ]);
  }
});
