import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isGlibc, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "preserve" },
});

async function checkRing(size: number) {
  const link = (i: number) =>
    `export function g${i}<T>(v: T, left: number) { const r = left > 0 ? g${(i + 1) % size}(v, left - 1) : v; return r; }\n`;
  const program = Array.from({ length: size }, (_, i) => link(i)).join("") + "const a: boolean = g0(3 as number, 5);\n";
  using dir = tempDir("check-ring-out-of-stack", { "tsconfig.json": tsconfig, "main.ts": program });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const counts: Record<string, number> = {};
  for (const [, code] of (stdout + stderr).matchAll(/error (TS\d+)/g)) {
    counts[code] = (counts[code] ?? 0) + 1;
  }
  return { counts, isTold: stderr.includes("ran out of stack in main.ts"), exitCode };
}

// The expected counts are TypeScript's.
// The ring is sized for the frames of a release build, and no debug or ASAN build has been run on it.
test.skipIf(isDebug || isASAN)("a ring of 12,000 generic functions: every error, or told", async () => {
  const size = 12_000;
  const { counts, isTold, exitCode } = await checkRing(size);
  const others = Object.keys(counts).filter(code => code !== "TS7022" && code !== "TS7023");
  const isWhole = counts.TS7022 === size && counts.TS7023 === size;
  const isToldOrWhole = isTold || isWhole;
  expect({ others, isToldOrWhole, exitCode }).toEqual({ others: [], isToldOrWhole: true, exitCode: 1 });
  // TypeScript answers it whole. Larger frames or a smaller address space elsewhere may only tell.
  if (isGlibc && process.arch === "x64") {
    expect({ isWhole, isTold }).toEqual({ isWhole: true, isTold: false });
  }
});

// TypeScript's own stack overflows for this one.
test.skipIf(isDebug || isASAN)("a ring of 80,000 generic functions says that errors may be missing", async () => {
  const { counts, isTold, exitCode } = await checkRing(80_000);
  const others = Object.keys(counts).filter(code => code !== "TS7022" && code !== "TS7023");
  expect({ others, isTold, exitCode }).toEqual({ others: [], isTold: true, exitCode: 1 });
});
