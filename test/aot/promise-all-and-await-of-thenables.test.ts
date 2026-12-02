import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { raiseDefaultTimeout } from "./harness/default-timeout";
import { compileCommand } from "./harness/flags";
import { run } from "./harness/run";
import { test } from "./supported";

raiseDefaultTimeout(120_000);

const modes = [{}, { BUN_JSC_slowPathAllocsBetweenGCs: "53" }];

for (const name of ["promise-all", "thenables"]) {
  test.concurrent(`${name}: the same jobs in the same order as under bun run`, async () => {
    using dir = tempDir("promise-all-and-await-of-thenables", {
      "package.json": `{ "type": "module" }`,
      "main.ts": await Bun.file(
        join(import.meta.dir, "promise-all-and-await-of-thenables", `${name}.fixture.ts`),
      ).text(),
    });
    const program = join(String(dir), isWindows ? "program.exe" : "program");
    const build = await run([bunExe(), ...compileCommand, "./main.ts", "--outfile", program], String(dir), bunEnv);
    expect(build.exitCode).toBe(0);
    const plain = await run([bunExe(), "./main.ts"], String(dir), bunEnv);
    expect(plain.stdout).toEndWith("end\n");
    for (const mode of modes) {
      const compiled = await run([program], String(dir), { ...bunEnv, ...mode });
      expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
    }
  });
}
