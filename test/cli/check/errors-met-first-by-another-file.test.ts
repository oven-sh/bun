// The check of `main.ts` starts with `first.ts`, which prints a type of `main.ts` in a message inside another message. An error that's found there is discarded, and the check
// of `main.ts` itself reports it, on any number of threads.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, target: "esnext", module: "preserve", noEmit: true, lib: ["esnext"], types: [] },
  files: ["main.ts"],
});
const first = `import { list, call } from "./main";
// @ts-expect-error
export function member(p: any) { return ((q: (typeof list)["a"]) => q); }
// @ts-expect-error
export var other: { a: (typeof call)["a"] };
`;

// The errors are those of TypeScript 7.1, which loses them with `--singleThreaded`.
test.concurrent.each([
  ["a parameter", "", `1["a"]`, "4,27 TS2339"],
  ["a missing name", "", "Missing", "4,25 TS2304"],
  ["a variable", `export var v: 1["a"];`, "typeof v", "3,17 TS2339"],
  ["a variable with a missing name", "export var v: Missing;", "typeof v", "3,15 TS2304"],
  ["an alias", `type A = 1["a"];`, "A", "3,12 TS2339"],
  ["a member of an interface", `interface I { x: 1["a"] }`, `I["x"]`, "3,20 TS2339"],
])("%s", async (_, declaration, type, expected) => {
  const main = `import { other } from "./first";
export const list = [other];
${declaration}
export function call(p: ${type}): 1 { return other.a as any; }
`;
  using dir = tempDir("check-errors-met-first-by-another-file", {
    "main.ts": main,
    "first.ts": first,
    "tsconfig.json": tsconfig,
  });
  for (const threads of ["1", "2", "8"]) {
    const { stdout, exitCode } = await run([bunExe(), "check", "--no-pretty", "--threads", threads], String(dir), {
      ...bunEnv,
      NO_COLOR: "1",
    });
    const told = [...stdout.matchAll(/^(\w+)\.ts\((\d+,\d+)\): error (TS\d+)/gm)];
    expect(told.map(([, file, at, code]) => `${file} ${at} ${code}`)).toEqual([`main ${expected}`]);
    expect(exitCode).toBe(1);
  }
});
