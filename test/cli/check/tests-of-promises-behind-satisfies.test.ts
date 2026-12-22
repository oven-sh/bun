// The error of a condition that is a promise is at `satisfies`, as every error of such an expression.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

// The errors are those of TypeScript 7.0.2.
test.concurrent.each([
  ["export async function p() { return 1; }\nexport const z = p() satisfies any ? 1 : 2;", ["2,22 TS2801"]],
  ["declare const p: Promise<1>;\nif (p satisfies any) 1;", ["2,7 TS2801"]],
  ["declare const p: Promise<1>;\nif ((p) satisfies any && 1) 1;", ["2,9 TS2801"]],
  ["declare const p: Promise<1>;\nexport const q = p as Promise<1> ? 1 : 2;", ["2,18 TS2801"]],
  ["declare const p: Promise<1>;\nexport const q = p! ? 1 : 2;", ["2,18 TS2801"]],
  [
    "export function f<T, U>() { const z: never = Promise.resolve() satisfies U ? 1 : f; }",
    ["1,35 TS2322", "1,64 TS1360", "1,64 TS2801"],
  ],
] as const)("%s", async (program, expected) => {
  using dir = tempDir("check-tests-of-promises", {
    "main.ts": `${program}\n`,
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, target: "esnext", module: "preserve", noEmit: true, lib: ["esnext"], types: [] },
      files: ["main.ts"],
    }),
  });
  const { stdout, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect(
    [...stdout.matchAll(/^main\.ts\((\d+,\d+)\): error (TS\d+)/gm)].map(([, at, code]) => `${at} ${code}`),
  ).toEqual([...expected]);
  expect(exitCode).toBe(expected.length ? 1 : 0);
});
