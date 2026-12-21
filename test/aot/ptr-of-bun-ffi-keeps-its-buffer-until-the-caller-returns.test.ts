// Compiled code drops a local after its last use. The address that ptr() returns is a number, so it keeps nothing alive.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { built, slot, spawned, unsupported } from "./harness/commands";
import { test } from "./harness/default-timeout";
import { withoutDebugInformation } from "./harness/without-debug-information";

const fixture = join(import.meta.dir, "..", "js", "bun", "ffi", "ptr-keeps-its-buffer.fixture.ts");

test.skipIf(unsupported)("ptr() of bun:ffi keeps its buffer until the caller returns", () =>
  slot(async () => {
    using dir = tempDir("ptr-keeps-its-buffer", {});
    const folder = String(dir);
    const executable = join(folder, "program");
    built(
      await spawned(
        [bunExe(), "build", "--compile", ...withoutDebugInformation, "--aot", fixture, "--outfile", executable],
        folder,
        bunEnv,
      ),
    );
    const { stdout, stderr, exitCode } = await spawned([executable], folder, bunEnv);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: [
        "local ab kept",
        "temporary ab kept",
        "twoInOneCall ab kept",
        "callsOthers ab kept",
        "tailCall ab kept",
        "released in a loop: true",
        "",
      ].join("\n"),
      stderr: "",
      exitCode: 0,
    });
  }),
);
