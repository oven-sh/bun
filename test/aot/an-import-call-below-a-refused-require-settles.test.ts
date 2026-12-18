import { expect } from "bun:test";
import { bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { cases, expectToSettle, programOf } from "../js/bun/resolve/import-below-a-refused-require-cases";
import { run } from "./harness/run";
import { describe, test } from "./supported";

async function build(cwd: string, entryPoint: string, ...flags: string[]) {
  const executable = join(cwd, isWindows ? "program.exe" : "program");
  const { stderr, exitCode } = await run(
    [bunExe(), "build", "--compile", "--aot", ...flags, entryPoint, "--outfile", executable],
    cwd,
  );
  expect({ stderr: exitCode ? stderr : "", exitCode }).toEqual({ stderr: "", exitCode: 0 });
  return executable;
}

const forms: Record<string, (cwd: string) => Promise<string[]>> = {
  "compiled": async cwd => [await build(cwd, "main.mjs")],
  "loaded from disk": async cwd => [await build(cwd, "load.mjs", "--aot-allow-code-from-disk"), join(cwd, "main.mjs")],
};

// The same programs in plain Bun: test/js/bun/resolve/import-below-a-refused-require.test.ts
describe("an import() below a require() settles", () => {
  for (const name of Object.keys(cases)) {
    for (const isAwaited of [false, true]) {
      for (const [form, prepare] of Object.entries(forms)) {
        test.concurrent(`${name}${isAwaited ? ", awaited by the entry point" : ""}, ${form}`, async () => {
          using dir = tempDir("import-below-refused-require", programOf(name, isAwaited));
          const cwd = String(dir);
          expectToSettle(name, isAwaited, await run(await prepare(cwd), cwd));
        });
      }
    }
  }
});
