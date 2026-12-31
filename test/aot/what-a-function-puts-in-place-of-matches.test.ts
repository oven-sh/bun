import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

for (const name of ["answers.fixture.cjs", "seen.fixture.mjs"]) {
  test(`what a function puts in place of matches: ${name}`, async () => {
    const text = await Bun.file(join(import.meta.dir, "functions-in-place-of-matches", name)).text();
    using dir = tempDir("aot-functions-in-place-of-matches", { [name]: text });
    const cwd = String(dir);
    const plain = await run([bunExe(), name], cwd, bunEnv);
    expect(plain.exitCode).toBe(0);
    const executable = join(cwd, "program");
    expect(
      (await run([bunExe(), "build", "--compile", "--aot", name, "--outfile", executable], cwd, bunEnv)).exitCode,
    ).toBe(0);
    const compiled = await run([executable], cwd, bunEnv);
    expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
  }, 120_000);
}
