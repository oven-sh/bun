import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { isHardened } from "./hardened";
import { run } from "./harness/run";
import { test } from "./supported";

// `--debug-aot` compiles the program into a file without a name and runs it from there in a second process.
test.skipIf(!isHardened)(
  "a hardened build runs no compiled code out of another file",
  async () => {
    using directory = tempDir("aot-hardened-other-file", { "program.ts": `console.log("answer", 1 + 1);\n` });
    expect(await run([bunExe(), "--debug-aot", join(String(directory), "program.ts")])).toEqual({
      stdout: "",
      stderr:
        "error: can't run this executable's compiled code: this build of Bun only runs compiled code that is part of the executable itself\n",
      exitCode: 1,
    });
  },
  120_000,
);

test.skipIf(!isHardened)("a hardened build neither writes nor runs a program file", async () => {
  using directory = tempDir("aot-hardened-program-file", { "program.ts": `console.log("answer", 1 + 1);\n` });
  expect(await run([bunExe(), "compile", "--no-compile-runtime", "program.ts"], String(directory))).toEqual({
    stdout: "",
    stderr:
      "error: --no-compile-runtime is not available in this build of Bun. Its executables only run code that was compiled into them\n",
    exitCode: 1,
  });
  expect(await run([bunExe(), "--aot-program-file", "program.aot"], String(directory))).toEqual({
    stdout: "",
    stderr:
      "error: --aot-program-file is not available in this build of Bun. It only runs compiled code that is part of an executable\n",
    exitCode: 1,
  });
});

test.skipIf(!isHardened)("a hardened build refuses --aot-allow-executable-memory", async () => {
  using directory = tempDir("aot-hardened-executable-memory", {
    "program.ts": `console.log("answer", 1 + 1);\n`,
    "build.ts": `try {
  await Bun.build({ entrypoints: ["./program.ts"], compile: { aot: true, aotAllowExecutableMemory: true, outfile: "./program" } });
} catch (error) {
  console.log((error as Error).message);
}
`,
  });
  const refused = " is not available in this build of Bun. Its executables only run code that was compiled into them\n";
  const flag = [bunExe(), "compile", "--aot-allow-executable-memory", "program.ts", "--outfile", "program"];
  expect(await run(flag, String(directory), { ...bunEnv, NO_COLOR: "1" })).toEqual({
    stdout: "",
    stderr: "error: --aot-allow-executable-memory" + refused,
    exitCode: 1,
  });
  expect(await run([bunExe(), "build.ts"], String(directory), { ...bunEnv, NO_COLOR: "1" })).toMatchObject({
    stdout: "compile.aotAllowExecutableMemory" + refused,
    exitCode: 0,
  });
});
