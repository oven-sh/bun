// scripts/runner.node.ts gives each test file a temporary folder of its own and removes it when the file is done.
// Apple's python3 does not keep bytecode beside the source: it has one folder for all of it,
// ~/Library/Caches/com.apple.python, with the path of the source below it, and nothing empties that folder. So on
// macOS the runner tells Python to write none.
import { expect, test } from "bun:test";
import { bunEnv, isCI, isMacOS, tempDir } from "harness";
import { existsSync } from "node:fs";
import { join } from "node:path";

// Only where the runner starts the tests: a developer's shell does not have its environment.
test.skipIf(!isMacOS || !isCI)("Python that a test starts on macOS writes no bytecode", () => {
  using dir = tempDir("python-bytecode", { "imported_by_the_test.py": "value = 1\n" });
  /** Imports the module with `python3`, and says where this Python keeps the module's bytecode and whether it is there. */
  const importIt = (env: typeof bunEnv) => {
    const { stdout, stderr, exitCode } = Bun.spawnSync({
      cmd: [
        "python3",
        "-c",
        [
          "import importlib.util, json, sys",
          "sys.path.insert(0, sys.argv[1])",
          "import imported_by_the_test",
          "print(json.dumps({",
          "    'python': sys.executable,",
          "    'prefix': sys.pycache_prefix,",
          "    'dontWriteBytecode': sys.dont_write_bytecode,",
          "    'bytecode': importlib.util.cache_from_source(imported_by_the_test.__file__),",
          "}))",
        ].join("\n"),
        String(dir),
      ],
      env,
    });
    const said = stdout.toString().trim();
    const python = said.startsWith("{") ? JSON.parse(said) : { said };
    return { stderr: stderr.toString(), exitCode, ...python, written: existsSync(python.bytecode ?? "") };
  };

  // This Python does write bytecode where nothing tells it otherwise. The folder for it is inside the test's own.
  const untold = importIt({
    ...bunEnv,
    PYTHONDONTWRITEBYTECODE: undefined,
    PYTHONPYCACHEPREFIX: join(String(dir), "kept"),
  });
  expect(untold).toMatchObject({ stderr: "", exitCode: 0, dontWriteBytecode: false, written: true });

  const asTheRunnerStartedIt = importIt(bunEnv);
  // Which Python this was: Apple's has the prefix, another one keeps bytecode beside the source.
  console.log(`${asTheRunnerStartedIt.python}, prefix ${asTheRunnerStartedIt.prefix}`);
  expect(asTheRunnerStartedIt).toMatchObject({ stderr: "", exitCode: 0, dontWriteBytecode: true, written: false });
});
