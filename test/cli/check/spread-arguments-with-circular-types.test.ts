// The type of a spread argument isn't searched for signatures unless type arguments are inferred, so a cycle through its members isn't found there. The errors
// below are TypeScript's.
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

const x = "type T = [keyof T]; declare const x: [T]; ";

test.concurrent.each<[string, string[]]>([
  [x + "declare function f(a: any): void; f(...x);", []],
  [x + "declare function f(...a: any[]): void; f(...x);", []],
  [x + "declare function f(a: T): void; f(...x);", []],
  [x + "declare class C { constructor(a: any) } new C(...x);", []],
  ["type T = [keyof T]; declare const x: T[]; declare function f(...a: any[]): void; f(...x);", []],
  [x + "declare function f<A>(a: A): void; f(...x);", [inTuple]],
  [x + "declare function f<A extends any[]>(...a: A): void; f(...x);", [inTuple]],
])("%s", async (text, errors) => {
  using dir = tempDir("check-spread-arguments", {
    "a.ts": text + "\n",
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  for (const threads of [1, 2, 8, 64]) {
    const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
    const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const told = (stdout + stderr).split("\n").filter(line => line.includes("error TS"));
    expect({ told: told.sort(), exitCode }).toEqual({ told: errors, exitCode: errors.length ? 1 : 0 });
  }
});
