// A tuple that is spread or destructured is compared with `readonly any[]`. If its elements have one type, the comparison resolves it, so a cycle through it
// is found. The errors below are TypeScript's.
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

const inTuple = "a.ts(1,10): error TS4110: Tuple type arguments circularly reference themselves.";
const inArray = "a.ts(1,10): error TS4109: Type arguments for 'Array' circularly reference themselves.";

test.concurrent.each<[string, string[]]>([
  ["type T = [keyof T]; type U = [...[T]];", [inTuple]],
  ["type T = (keyof T)[]; type U = [...[T]];", [inArray]],
  ["type T = [T extends [...[T]] ? 1 : 2];", [inTuple]],
  ["type T = [T extends [...[T, T]] ? 1 : 2];", [inTuple]],
  ["type T = [T extends [...readonly [T]] ? 1 : 2];", [inTuple]],
  ["type T = [keyof T, { a: [...[T]] }];", [inTuple]],
  ["type T = [keyof T, { a: [1, ...[a: T, ...b: T[]]] }];", [inTuple]],
  ["type T = [keyof T, { a: [...[T, 1]] }];", []],
  ["type T = [keyof T, { a: [...[T?]] }];", []],
  ["type T = [T extends [...[[T]]] ? 1 : 2];", []],
  ["type T = [keyof T]; declare const x: [T]; const y = [...x];", [inTuple]],
  ["type T = [keyof T]; declare const x: [T]; const [y] = x;", [inTuple]],
  ["type T = [keyof T]; function f(...[x]: [T]) {}", [inTuple]],
  ["type T = (keyof T)[]; declare const x: [T]; const y = [...x];", [inArray]],
])("%s", async (text, errors) => {
  using dir = tempDir("check-spread-tuples", {
    "a.ts": text + "\n",
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  for (const threads of [1, 2, 4, 8, 64]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
    const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const told = (stdout + stderr).split("\n").filter(line => line.includes("error TS"));
    expect({ told: told.sort(), exitCode }).toEqual({ told: errors, exitCode: errors.length ? 1 : 0 });
  }
});
