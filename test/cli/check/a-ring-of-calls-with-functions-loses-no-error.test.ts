// Functions that call one another through `pick`, at random. TypeScript goes around them many times before it finds that every result leads to itself, and the
// checker ran out of stack on the way. What it unwound then was computed again without knowing that it had been part of a cycle, and errors were gone.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isGlibc, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const size = 700;
// What TypeScript reports.
const expected = 527;
const util = `
export function pick<T>(f: (x: T) => T, x: T): T;
export function pick<T, U>(f: (x: T) => U, x: U): U;
export function pick<A, B, C>(f: (a: number) => A, b: B, g: (p: A, q: B) => C): C;
export function pick(...a: any[]): any { return a; }
`;

// No other platform has been read.
const isRead = isGlibc && process.arch === "x64" && !isDebug && !isASAN;

test.skipIf(!isRead)(`a ring of ${size} functions with two calls each`, async () => {
  let seed = size;
  const next = () => {
    seed = Number((BigInt(seed) * 1103515245n + 12345n) % 2147483648n);
    return Math.floor((seed / 2147483648) * size);
  };
  const link = (i: number) =>
    `export const f${i} = (a: number) => pick(f${next()}, f${next()}(a), (p, q) => [p, q]);\n`;
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve" };
  using dir = tempDir("check-ring-of-calls", {
    "tsconfig.json": JSON.stringify({ compilerOptions }),
    "util.ts": util,
    "main.ts": 'import { pick } from "./util";\n' + Array.from({ length: size }, (_, i) => link(i)).join(""),
  });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const errors = new Set(
    Array.from(
      (stdout + stderr).matchAll(/main\.ts\((\d+),\d+\): error (TS\d+)/g),
      ([, line, code]) => `${line} ${code}`,
    ),
  );
  const isTold = stderr.includes("ran out of stack in main.ts");
  expect({ errors: errors.size, isTold, exitCode }).toEqual({ errors: expected, isTold: false, exitCode: 1 });
});
