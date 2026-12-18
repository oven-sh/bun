import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { cases, filesOf } from "../js/bun/resolve/module-type-by-extension-cases";
import { compileCommand } from "./harness/flags";
import { run } from "./harness/run";
import { test } from "./supported";

for (const [type, file, output] of cases) {
  test.concurrent(`${file} below a package.json ${type ? `with "type": "${type}"` : "without a type"}`, async () => {
    using dir = tempDir("aot-module-type-by-extension", {
      ...filesOf(type, file),
      "a.test.mjs": `import { test } from "bun:test";\nimport * as it from ${JSON.stringify("./" + file)};\ntest("imports", () => console.log(JSON.stringify(Object.keys(it)), globalThis.seen));\n`,
    });
    const folder = String(dir);
    const executable = join(folder, isWindows ? "program.exe" : "program");
    const built = await run([bunExe(), ...compileCommand, "static.mjs", "--outfile", executable], folder, bunEnv);
    expect(built.exitCode).toBe(0);
    const [compiled, tested] = await Promise.all([
      run([executable], folder, bunEnv),
      run([bunExe(), "test", "--aot", "./a.test.mjs"], folder, bunEnv),
    ]);
    expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: output + "\n", exitCode: 0 });
    expect(tested.stdout.split("\n")).toContain(output);
    expect(tested.exitCode).toBe(0);
  });
}
