// The check of a tuple type requests the type of each element that has a label. Without a label, it leaves an element that leads back to the tuple unresolved,
// and there's no cycle. The errors below are TypeScript's.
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

const inTuple = (column: number) =>
  `a.ts(1,${column}): error TS4110: Tuple type arguments circularly reference themselves.`;

test.concurrent.each<[string, string[]]>([
  ["export type T = [a: 1, ...b: (keyof T)[]];", [inTuple(17)]],
  ["export type T = [a: keyof T];", [inTuple(17)]],
  ["export type T = [a?: keyof T];", [inTuple(17)]],
  ["export type T = [a: 1, ...b: [...(keyof T)[]]];", [inTuple(17)]],
  ["export type T = readonly [a: 1, ...b: (keyof T)[]];", [inTuple(26)]],
  ["export type T = [a: T extends [] ? 1 : 2];", [inTuple(17)]],
  ["export type T<A> = [a: A, ...b: (keyof T<A>)[]];", [inTuple(20)]],
  ["export type T = [a: 1, ...b: (keyof U)[]]; type U = [a: 1, ...b: (keyof T)[]];", [inTuple(17), inTuple(53)]],
  ["export type T = [1, ...(keyof T)[]];", []],
  ["export type T = [1, ...(T extends [] ? 1 : 2)[]];", []],
  ["export type T = [a: (T extends T[] ? 1 : 2)[]];", []],
  ["export type T = [a: 1, ...b: T[]];", []],
  ["export type T = [a: { x: keyof T }];", []],
])("%s", async (text, errors) => {
  using dir = tempDir("check-labeled-tuple-members", {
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
