// scripts/runner.node.ts gives each test file a temporary folder of its own and removes it when the file is done.
// Apple's python3 does not keep bytecode beside the source: it has one folder for all of it,
// ~/Library/Caches/com.apple.python, with the path of the source below it, and nothing empties that folder. So on
// macOS the runner tells Python to write none.
import { expect, test } from "bun:test";
import { bunEnv, isCI, isMacOS, tempDir } from "harness";
import { existsSync } from "node:fs";

// Only where the runner starts the tests: a developer's shell does not have its environment.
test.skipIf(!isMacOS || !isCI)("Python that a test starts on macOS writes no bytecode", () => {
  using dir = tempDir("python-bytecode", { "imported_by_the_test.py": "value = 1\n" });
  const { stdout, stderr, exitCode } = Bun.spawnSync({
    cmd: [
      "python3",
      "-c",
      [
        "import importlib.util, sys",
        "sys.path.insert(0, sys.argv[1])",
        "import imported_by_the_test",
        "print(importlib.util.cache_from_source(imported_by_the_test.__file__))",
      ].join("\n"),
      String(dir),
    ],
    env: bunEnv,
  });
  // Where this Python keeps the bytecode of the module it has just imported.
  const bytecode = stdout.toString().trim();
  expect({ stderr: stderr.toString(), isBytecode: bytecode.endsWith(".pyc"), written: existsSync(bytecode) }).toEqual({
    stderr: "",
    isBytecode: true,
    written: false,
  });
  expect(exitCode).toBe(0);
});
