// Runs alone: it judges by a clock.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "preserve", jsx: "preserve", types: [] },
});
const pattern = "var [a = b.p, b] = [, () => 1];\n";

// Checking the pattern ran out of stack. The depth of the file is reported then, and parentheses in an expression that
// the tree wraps in another node had themselves as a parent: the walk never ended, and it kept every step.
test.each([
  ["a template", "main.ts", "`a${((1))}`;\n"],
  ["a tagged template", "main.ts", "declare function tag(...x: any[]): string; tag`a${(1)}`;\n"],
  ["a JSX attribute", "main.tsx", "declare namespace JSX { interface IntrinsicElements { e: any } }\n<e f={(1)} />;\n"],
])("parentheses in %s", async (_, name, text) => {
  using dir = tempDir("check-parentheses", { "tsconfig.json": tsconfig, [name]: text + pattern });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 15_000);
  const codes = Array.from((stdout + stderr).matchAll(/error (TS\d+)/g), ([, code]) => code);
  expect({ codes, exitCode }).toEqual({ codes: expect.arrayContaining(["TS2339"]), exitCode: 1 });
});
