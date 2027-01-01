import { describe, expect, test } from "bun:test";
import { compileFixture, isASAN, isLinux, isMusl } from "harness";
import { join } from "node:path";
import { compiled, interpreted, run, withJIT } from "./schedules";

// ASAN has these functions in the executable, where no library can replace them.
const canPreload = isLinux && !isMusl && !isASAN && Bun.which("cc");

describe.skipIf(!canPreload)("libc gets no elements that other threads are using", () => {
  const fixture = "whole-elements-fixture.js";
  const compileLibrary = () => compileFixture(join(import.meta.dir, "bytewise-libc.c"), { flags: ["-fno-builtin"] });

  test.concurrent.each([
    ["interpreted", interpreted(fixture)],
    ["compiled", compiled(fixture, "--aot-testing=ShareEverything")],
  ])("%s", async (_, command) => {
    const library = compileLibrary();
    const result = await run([...command(), library], { env: { LD_PRELOAD: library } });
    expect(result).toEqual({ stdout: "control\n", stderr: "", exitCode: 0 });
  });

  test.concurrent("with the JIT", async () => {
    const library = compileLibrary();
    const env = {
      LD_PRELOAD: library,
      BUN_JSC_forceEagerCompilation: "1",
      BUN_JSC_maximumInliningDepth: "1",
      BUN_JSC_reportFTLCompileTimes: "1",
    };
    const { stdout, stderr, exitCode } = await run([...withJIT(fixture)(), library, "50"], { env });
    expect(stdout).toBe("control\n");
    expect(stderr.match(/(?<=^Optimized )\w+(?=#.* with FTL into)/gm)).toEqual(
      expect.arrayContaining(["shift", "spliceOut", "slice", "spread", "concat", "loopCopies", "spreadObject"]),
    );
    expect(exitCode).toBe(0);
  });
});
