// Runs alone: it judges by the processor seconds of a check.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { measureCommand } from "../../aot/analysis-scaling/measure-check";
import { longLimit } from "../children";

const tsconfig = JSON.stringify({
  compilerOptions: {
    strict: true,
    noEmit: true,
    target: "esnext",
    module: "esnext",
    moduleResolution: "bundler",
    lib: ["esnext"],
    types: [],
    skipLibCheck: true,
  },
});

const depth = 10_000;
const pattern = `${"{ a: ".repeat(depth)}b${" }".repeat(depth)}`;

async function check(source: string, exitCode: number) {
  using dir = tempDir("check-nested-parameter", { "tsconfig.json": tsconfig, "a.ts": source });
  const env = { ...bunEnv, NO_COLOR: "1" };
  const measured = await measureCommand(String(dir), [bunExe(), "check"], longLimit, env, exitCode);
  return { ...measured, errors: measured.stdout.split("\n").filter(line => line.includes("error TS")) };
}

// Each element of a parameter's pattern asked whether it is ambient by going up through all the patterns around it.
// That takes 3 times what the same pattern takes in a variable. Not one of type `any`, whose elements are hardly checked.
test.skipIf(isDebug || isASAN)("a nested pattern costs about as much in a parameter as in a variable", async () => {
  const variable = await check(
    `export {};\ninterface T { a: T }\ndeclare function y(): T; let ${pattern} = y(); let x: T = b;\n`,
    0,
  );
  const parameter = await check(`export {};\nfunction f(${pattern}) {}\n`, 1);
  expect(variable.errors).toEqual([]);
  expect(parameter.errors).toEqual([
    `a.ts(2,${12 + 5 * depth}): error TS7031: Binding element 'b' implicitly has an 'any' type.`,
  ]);
  const unit = variable.instructions && parameter.instructions ? "instructions" : "processorMicroseconds";
  expect(parameter[unit]! / variable[unit]!).toBeLessThan(1.7);
});
