import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "preserve" },
});

// The ring is sized for the frames of a release build, and no debug or ASAN build has been run on it.
test.skipIf(isDebug || isASAN)("a ring of 12,000 generic functions", async () => {
  const size = 12_000;
  const link = (i: number) =>
    `export function g${i}<T>(v: T, left: number) { const r = left > 0 ? g${(i + 1) % size}(v, left - 1) : v; return r; }\n`;
  const program = Array.from({ length: size }, (_, i) => link(i)).join("") + "const a: boolean = g0(3 as number, 5);\n";
  using dir = tempDir("check-ring-out-of-stack", { "tsconfig.json": tsconfig, "main.ts": program });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const codes = new Set(Array.from((stdout + stderr).matchAll(/error (TS\d+)/g), ([, code]) => code));
  codes.delete("TS7022");
  codes.delete("TS7023");
  expect({ codes: [...codes], stderr, exitCode }).toEqual({
    codes: [],
    stderr: expect.stringContaining("ran out of stack in main.ts"),
    exitCode: 1,
  });
});
