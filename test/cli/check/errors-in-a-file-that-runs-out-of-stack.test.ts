import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isGlibc, tempDir } from "harness";
import { hasHardenedMalloc } from "../../aot/hardened-malloc";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "preserve" },
});

// No other platform has been read. A sanitizer reserves terabytes of address space, and a debug build has larger frames.
const isRead = isGlibc && process.arch === "x64" && !isDebug && !isASAN;

const ring = (size: number) =>
  Array.from(
    { length: size },
    (_, i) =>
      `export function g${i}<T>(v: T, left: number) { const r = left > 0 ? g${(i + 1) % size}(v, left - 1) : v; return r; }\n`,
  ).join("") + "const a: boolean = g0(3 as number, 5);\n";

/** `addressSpace`: in kilobytes. No thread can have the stack for a ring in 2,250,000 of them. */
async function check(files: Record<string, string>, addressSpace?: number, args: string[] = []) {
  using dir = tempDir("check-ring-out-of-stack", { "tsconfig.json": tsconfig, ...files });
  const limited = ["sh", "-c", `ulimit -v ${addressSpace}; exec "$0" "$@"`];
  const prefix = addressSpace === undefined ? [] : limited;
  const command = [...prefix, bunExe(), "check", "--no-pretty", "--all", ...args];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const counts: Record<string, Record<string, number>> = {};
  for (const [, file, code] of (stdout + stderr).matchAll(/^(\w+\.ts)\(\d+,\d+\): error (TS\d+)/gm)) {
    counts[file] ??= {};
    counts[file][code] = (counts[file][code] ?? 0) + 1;
  }
  const told = Array.from(stderr.matchAll(/ran out of stack in (\w+\.ts)/g), ([, file]) => file);
  return { counts, told, stdout, stderr, exitCode };
}

const codesOtherThanCircular = (counts: Record<string, number>) =>
  Object.keys(counts).filter(code => code !== "TS7022" && code !== "TS7023");

// The ring is sized for the frames of a release build, and no debug or ASAN build has been run on it.
test.skipIf(isDebug || isASAN)("a ring of 80,000 generic functions", async () => {
  const { counts, told, exitCode } = await check({ "main.ts": ring(80_000) });
  expect({ others: codesOtherThanCircular(counts["main.ts"] ?? {}), told, exitCode }).toEqual({
    others: [],
    told: ["main.ts"],
    exitCode: 1,
  });
});

test.skipIf(!isRead)("a ring of 12,000 generic functions has every error", async () => {
  const size = 12_000;
  const { counts, told, exitCode } = await check({ "main.ts": ring(size) });
  expect({ counts, told, exitCode }).toEqual({
    counts: { "main.ts": { TS7022: size, TS7023: size } },
    told: [],
    exitCode: 1,
  });
});

// What is unwound has three errors for each function, and a parameter reports its own.
test.skipIf(!isRead)(
  "a ring of 30,000 functions through the defaults of their parameters has every error",
  async () => {
    const size = 30_000;
    const link = (i: number) => `export function h${i}(v = h${(i + 1) % size}(), w = v) { return w; }\n`;
    const { counts, told, exitCode } = await check({
      "main.ts": Array.from({ length: size }, (_, i) => link(i)).join("") + "const a: boolean = h0();\n",
    });
    expect({ counts, told, exitCode }).toEqual({
      counts: { "main.ts": { TS7022: 2 * size, TS7023: size } },
      told: [],
      exitCode: 1,
    });
  },
);

test.skipIf(!isRead)("a ring of 30,000 generic functions in little address space", async () => {
  // Memory of one domain is of no use to another, so the rest of it takes more of the limit.
  const addressSpace = hasHardenedMalloc ? 2_250_000 : 2_000_000;
  const { counts, told, exitCode } = await check({ "main.ts": ring(30_000) }, addressSpace);
  expect({ others: codesOtherThanCircular(counts["main.ts"] ?? {}), told, exitCode }).toEqual({
    others: [],
    told: ["main.ts"],
    exitCode: 1,
  });
});

// The smaller stack answers it. Each thread more takes address space, so there is only one.
// A ring starts over at three quarters of that stack, 8,000 to 9,400 functions. Whether it is told then goes by the frames.
test.skipIf(!isRead)("a ring of 7,000 generic functions in little address space has every error", async () => {
  const size = 7_000;
  const { counts, told, exitCode } = await check({ "main.ts": ring(size) }, 2_250_000, ["--threads=1"]);
  expect({ counts, told, exitCode }).toEqual({
    counts: { "main.ts": { TS7022: size, TS7023: size } },
    told: [],
    exitCode: 1,
  });
});

// A task that runs out of stack is discarded, and what it knew about the calls in the loops goes with it: the next
// task resolves them itself, and checks the callbacks. With one thread, no larger stack fits in this address space on any
// number of processors. A hardened allocator takes another amount of it, which nothing has measured.
test.skipIf(!isRead || hasHardenedMalloc)(
  "a ring of 280 functions with a callback in a loop in little address space",
  async () => {
    const size = 280;
    const link = (i: number) =>
      `export function f${i}() { let d = null; for (const x of [1, 2]) { d; const t = gen(d); d = [t]; d = gen(cb2(d, y => f${(i + 1) % size}())); } return d; }\n`;
    const declarations = "declare function gen<T>(x: T): T;\ndeclare function cb2<T, U>(x: T, f: (x: T) => U): U;\n";
    const text = declarations + Array.from({ length: size }, (_, i) => link(i)).join("");
    const { counts, told, exitCode } = await check({ "main.ts": text }, 1_700_000, ["--threads=1"]);
    expect({ counts, told, exitCode }).toEqual({
      counts: { "main.ts": { TS7022: size, TS7023: size, TS7024: size } },
      told: ["main.ts"],
      exitCode: 1,
    });
  },
);

test.skipIf(!isRead)("a ring that doesn't fit takes no stack from the next file's", async () => {
  const size = 12_000;
  const { counts, told, exitCode } = await check({
    "a.ts": ring(80_000),
    "b.ts": ring(size),
  });
  expect({ b: counts["b.ts"], told, exitCode }).toEqual({
    b: { TS7022: size, TS7023: size },
    told: ["a.ts"],
    exitCode: 1,
  });
});
