import { describe, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { cases, expectToSettle, programOf } from "./import-below-a-refused-require-cases";

// The same programs compiled: test/aot/an-import-call-below-a-refused-require-settles.test.ts
describe.concurrent("an import() below a require() settles", () => {
  for (const name of Object.keys(cases)) {
    for (const isAwaited of [false, true]) {
      test(`${name}${isAwaited ? ", awaited by the entry point" : ""}`, async () => {
        using dir = tempDir("import-below-refused-require", programOf(name, isAwaited));
        await using proc = Bun.spawn({
          cmd: [bunExe(), "main.mjs"],
          cwd: String(dir),
          env: bunEnv,
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expectToSettle(name, isAwaited, { stdout, stderr, exitCode });
      });
    }
  }
});
