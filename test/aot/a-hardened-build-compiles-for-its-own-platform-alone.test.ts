import { expect } from "bun:test";
import { bunExe, isArm64, tempDir } from "harness";
import { join } from "node:path";
import "./hardened";
import { without } from "./harness/capabilities";
import { run } from "./harness/run";
import { test } from "./supported";

test.skipIf(!!without("hardened build"))("a hardened build compiles for its own platform alone", async () => {
  using directory = tempDir("aot-hardened-other-platform", { "program.ts": `console.log(1);\n` });
  const target = `--target=bun-linux-${isArm64 ? "x64" : "arm64"}`;
  const { stderr, exitCode } = await run([bunExe(), "compile", target, join(String(directory), "program.ts")]);
  expect(stderr).toBe(
    "error: bun compile can't cross-compile in this build of Bun. It only builds for the platform it runs on\n" +
      "note: run this on the target platform, or pass --no-aot to bundle your code with the Bun runtime instead, like bun build --compile\n",
  );
  expect(exitCode).toBe(1);
});
