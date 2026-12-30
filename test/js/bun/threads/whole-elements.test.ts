import { describe, expect, test } from "bun:test";
import { compileFixture, isASAN, isLinux, isMusl } from "harness";
import { join } from "node:path";
import { compiled, interpreted, run, withJIT } from "./schedules";

// ASAN has these functions in the executable, where no library can replace them.
const canPreload = isLinux && !isMusl && !isASAN && Bun.which("cc");

describe.skipIf(!canPreload)("libc gets no elements that other threads are using", () => {
  const fixture = "whole-elements-fixture.js";
  test.concurrent.each([
    ["interpreted", interpreted(fixture)],
    ["with the JIT", withJIT(fixture)],
    ["compiled", compiled(fixture, "--aot-testing=ShareEverything")],
  ])("%s", async (_, command) => {
    const library = compileFixture(join(import.meta.dir, "bytewise-libc.c"), { flags: ["-fno-builtin"] });
    const result = await run([...command(), library], { env: { LD_PRELOAD: library } });
    expect(result).toEqual({ stdout: "control\n", stderr: "", exitCode: 0 });
  });
});
