// If no overload matches a call, its message says why the last one doesn't. An error that an argument has by itself isn't a reason. The
// errors below are TypeScript's.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const declarations = `declare function add(to: string[], value: string): string[];
declare function add(to: number[], value: string): string[];
let list: string[] | "x";
`;
const unassigned = "error TS2454: Variable 'list' is used before being assigned.";
const noOverload = "error TS2769: No overload matches this call.";

test.concurrent.each([
  ["for (const value of 'abc') list = add(list, value);", [`a.ts(4,39): ${unassigned}`, `a.ts(4,39): ${noOverload}`]],
  ["while (Math.random()) { list = add(list, 'x'); }", [`a.ts(4,36): ${unassigned}`, `a.ts(4,36): ${noOverload}`]],
  ["list = add(list, 'x');", [`a.ts(4,12): ${unassigned}`, `a.ts(4,12): ${noOverload}`]],
])("overloads in loops: %s", async (code, errors) => {
  using dir = tempDir("check-overloads-in-loops", {
    "a.ts": `${declarations}${code}\nexport {};\n`,
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, target: "esnext", types: [] } }),
  });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const told = (stdout + stderr).match(/^\S+\(\d+,\d+\): error TS.*$/gm);
  expect({ told: told?.sort(), exitCode }).toEqual({ told: errors, exitCode: 1 });
});
