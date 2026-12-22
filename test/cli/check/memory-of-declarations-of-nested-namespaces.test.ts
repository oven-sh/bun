// Runs alone: it judges by the memory that a check holds.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";

// The statements of every level kept the declarations of all levels in it, also where only errors are requested: 3 GB for
// 1,000 levels.
test.skipIf(isDebug || isASAN)("declaration: true with 1,000 nested namespaces", async () => {
  const depth = 1_000;
  const open = Array.from({ length: depth }, (_, i) => (i === 0 ? "" : "export ") + "namespace N { ").join("");
  using dir = tempDir("check-nested-namespaces", {
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        declaration: true,
        target: "esnext",
        module: "preserve",
        types: [],
      },
    }),
    "main.ts": open + "export const wrong: string = 1;" + " }".repeat(depth) + "\n",
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "check", "--no-pretty", "--all"],
    cwd: String(dir),
    env: { ...bunEnv, NO_COLOR: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const codes = Array.from((stdout + stderr).matchAll(/error (TS\d+)/g), ([, code]) => code);
  const isSmall = proc.resourceUsage()!.maxRSS < 1024 ** 3;
  expect({ codes, isSmall, exitCode }).toEqual({ codes: ["TS2322"], isSmall: true, exitCode: 1 });
});
