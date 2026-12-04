import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isGlibc, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "preserve" },
});

// The ring is sized for the frames of a release build, and no debug or ASAN build has been run on it.
test.skipIf(isDebug || isASAN)("a ring of 20,000 generic functions", async () => {
  const size = 20_000;
  const link = (i: number) =>
    `export function g${i}<T>(v: T, left: number) { return left > 0 ? g${(i + 1) % size}(v, left - 1) : v; }\n`;
  const program = Array.from({ length: size }, (_, i) => link(i)).join("") + "export const wrong: string = 1;\n";
  using dir = tempDir("check-ring-deeper-than-stack", { "tsconfig.json": tsconfig, "main.ts": program });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const codes = Array.from((stdout + stderr).matchAll(/error (TS\d+)/g), ([, code]) => code);
  const circular = codes.filter(code => code === "TS7023").length;
  expect({
    others: codes.filter(code => code !== "TS7023"),
    isToldOrWhole: stderr.includes("ran out of stack in main.ts") || circular === size,
    exitCode,
  }).toEqual({ others: ["TS2322"], isToldOrWhole: true, exitCode: 1 });
  // TypeScript answers it whole. Larger frames or a smaller address space elsewhere may only tell.
  if (isGlibc && process.arch === "x64") {
    const isTold = stderr.includes("ran out of stack in main.ts");
    expect({ circular, isTold }).toEqual({ circular: size, isTold: false });
  }
});
