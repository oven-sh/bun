// Functions that call one another through `pick`, at random. TypeScript goes around them many times before it finds that every result leads to itself, and the
// checker ran out of stack on the way. What it unwound then was computed again without knowing that it had been part of a cycle, and errors were gone.
// In a larger ring it also gave up when it had gone around too many times, and said that it ran out of stack.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isGlibc, tempDir } from "harness";
import { hasHardenedMalloc } from "../../aot/hardened-malloc";
import { run } from "../../aot/harness/run";

const util = `
export function pick<T>(f: (x: T) => T, x: T): T;
export function pick<T, U>(f: (x: T) => U, x: U): U;
export function pick<A, B, C>(f: (a: number) => A, b: B, g: (p: A, q: B) => C): C;
export function pick(...a: any[]): any { return a; }
export declare function wrap<T>(f: () => T): T;
`;

// No other platform has been read.
const isRead = isGlibc && process.arch === "x64" && !isDebug && !isASAN;

/** `addressSpace`: in kilobytes. No thread can have the stack for a ring in 2,250,000 of them. */
async function check(main: string, threads: number, addressSpace?: number) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve" };
  const tsconfig = JSON.stringify({ compilerOptions });
  using dir = tempDir("check-ring-of-calls", { "tsconfig.json": tsconfig, "util.ts": util, "main.ts": main });
  const limited = ["sh", "-c", `ulimit -v ${addressSpace}; exec "$0" "$@"`];
  const prefix = addressSpace === undefined ? [] : limited;
  const command = [...prefix, bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const errors = new Set(
    Array.from(
      (stdout + stderr).matchAll(/main\.ts\((\d+),\d+\): error (TS\d+)/g),
      ([, line, code]) => `${line} ${code}`,
    ),
  );
  const isTold = stderr.includes("ran out of stack in main.ts");
  return { errors: errors.size, isTold, exitCode };
}

function ringOfCalls(size: number) {
  let seed = size;
  const next = () => {
    seed = Number((BigInt(seed) * 1103515245n + 12345n) % 2147483648n);
    return Math.floor((seed / 2147483648) * size);
  };
  const link = (i: number) =>
    `export const f${i} = (a: number) => pick(f${next()}, f${next()}(a), (p, q) => [p, q]);\n`;
  return 'import { pick } from "./util";\n' + Array.from({ length: size }, (_, i) => link(i)).join("");
}

// The last column is what TypeScript reports.
const rings: [size: number, threads: number, expected: number][] = [
  [700, 1, 527],
  [1000, 8, 758],
];

test.skipIf(!isRead).each(rings)("%d functions with two calls each, %d threads", async (size, threads, expected) => {
  expect(await check(ringOfCalls(size), threads)).toEqual({ errors: expected, isTold: false, exitCode: 1 });
});

// The smaller stack doesn't answer it, and nothing said so.
test.skipIf(!isRead)("1,400 functions with two calls each in little address space", async () => {
  // SafeStack doubles the stack of 512 MB, and the hardened allocator leaves a part of the limit unused.
  const addressSpace = hasHardenedMalloc ? 2_250_000 : 2_000_000;
  const { isTold, exitCode } = await check(ringOfCalls(1400), 1, addressSpace);
  expect({ isTold, exitCode }).toEqual({ isTold: true, exitCode: 1 });
});

// Every function is declared in the argument of a call that's being checked, so none of them can start over where there is
// more stack. For each, the checker looked at everything in progress to find that out.
test.skipIf(!isRead)("12,000 functions in the argument of a call", async () => {
  const size = 12_000;
  const link = (i: number) =>
    `const f${i} = (left: number) => wrap(() => (left > 0 ? f${(i + 1) % size}(left - 1) : left));\n`;
  const body = Array.from({ length: size }, (_, i) => link(i)).join("");
  const main = `import { wrap } from "./util";\nexport const result = wrap(() => {\n${body}return f0(5);\n});\n`;
  expect(await check(main, 1)).toEqual({ errors: 2 * size, isTold: false, exitCode: 1 });
});
