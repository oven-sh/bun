// The type of an element of `[]` is a `never` of its own, over which TypeScript allows a for-in loop. `bun check` reported an error.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const source = `export const keys: string[] = [];
[].forEach(element => {
  for (const key in element) keys.push(key);
});
export function nothing(value: never) {
  for (const key in value) keys.push(key);
}
`;

test("for-in over an element of an empty array", async () => {
  using dir = tempDir("check-for-in-over-elements-of-empty-arrays", {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, target: "es2022", lib: ["esnext"], types: [] },
    }),
    "a.ts": source,
  });
  for (const threads of [1, 8]) {
    const command = [bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."];
    const { stdout } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    expect(stdout.split("\n").filter(line => line.includes("error TS"))).toEqual([
      "a.ts(6,21): error TS2407: The right-hand side of a 'for...in' statement must be of type 'any', an object type or a type parameter, but here has type 'never'.",
    ]);
  }
});
