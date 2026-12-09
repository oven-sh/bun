import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isGlibc, tempDir } from "harness";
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

test.skipIf(!isRead)("a ring of 12,000 generic functions in little address space", async () => {
  const { counts, told, exitCode } = await check({ "main.ts": ring(12_000) }, 2_000_000);
  expect({ others: codesOtherThanCircular(counts["main.ts"] ?? {}), told, exitCode }).toEqual({
    others: [],
    told: ["main.ts"],
    exitCode: 1,
  });
});

// The smaller stack answers it. Each thread more takes address space, so there is only one.
test.skipIf(!isRead)("a ring of 9,000 generic functions in little address space has every error", async () => {
  // TODO: `starts_over_from_lower` warns with no error missing for 2 or 3 sizes in a row out of every 20. Which ones differs between builds.
  const sizes = [9_000, 9_005, 9_010, 9_015];
  const results = await Promise.all(sizes.map(size => check({ "main.ts": ring(size) }, 2_250_000, ["--threads=1"])));
  const told = sizes.filter((_, i) => results[i].told.length > 0);
  const errors = results.map(({ counts, exitCode }) => ({ counts, exitCode }));
  expect(errors, `ran out of stack: [${told}]`).toEqual(
    sizes.map(size => ({ counts: { "main.ts": { TS7022: size, TS7023: size } }, exitCode: 1 })),
  );
  expect(told.length, `ran out of stack: [${told}]`).toBeLessThanOrEqual(1);
});

test.skipIf(!isRead)("a ring that doesn't fit takes no stack from the next file's", async () => {
  const size = 12_000;
  const { counts, told, exitCode } = await check({
    "a.ts": ring(40_000),
    "b.ts": ring(size),
  });
  expect({ b: counts["b.ts"], told, exitCode }).toEqual({
    b: { TS7022: size, TS7023: size },
    told: ["a.ts"],
    exitCode: 1,
  });
});
