// A literal in an array gets the members that only the others have: in `[{ id: 1 }, { name: "x" }]` the first has `name?: undefined`. Where that's printed
// depended on which files the same thread had checked before.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

test("the members of object literals are printed in the same order at every thread count", async () => {
  using dir = tempDir("check-literals-with-different-members", {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, target: "es2022", lib: ["esnext"], types: [] },
      files: ["a.ts", "b.ts"],
    }),
    "a.ts": `export const users = [{ name: "x", age: 1 }, { email: "x", age: 2 }];\n`,
    "b.ts": `const accounts = [{ email: "x", age: 1 }, { name: "x", age: 2 }];\nexport const count: number = accounts[0];\n`,
  });
  for (const threads of [1, 2, 8]) {
    const command = [bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."];
    const { stdout } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    expect(stdout.split("\n").filter(line => line.includes("error TS"))).toEqual([
      "b.ts(2,14): error TS2322: Type '{ email: string; age: number; name?: undefined; } | { email?: undefined; name: string; age: number; }' is not assignable to type 'number'.",
    ]);
  }
});
