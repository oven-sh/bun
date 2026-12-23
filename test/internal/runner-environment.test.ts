// scripts/runner.node.ts gives each test file a temporary folder of its own and removes it when the file is done.
// Apple's python3 does not keep bytecode beside the source: it has one folder for all of it,
// ~/Library/Caches/com.apple.python, with the path of the source below it, and nothing empties that folder. So on
// macOS the runner tells Python to write none.
import { expect, test } from "bun:test";
import { bunEnv, isMacOS, tempDir } from "harness";
import { existsSync } from "node:fs";
import { join } from "node:path";

/** Whether `python3` runs here. On a Mac without the Command Line Tools, /usr/bin/python3 only asks for them. */
function python3Runs(): boolean {
  try {
    const probe = Bun.spawnSync({ cmd: ["python3", "-c", "pass"], env: bunEnv, stdout: "ignore", stderr: "ignore" });
    return probe.exitCode === 0;
  } catch {
    return false;
  }
}

// The runner sets this variable for every process that it starts. A developer's shell does not have the runner's
// environment, with `CI` set or not.
const startedByTheRunner = process.env.TEST_TMPDIR !== undefined;

// Only where the runner starts the tests, and only where there is a Python to tell: without one, nothing writes
// bytecode.
const nothingToCheck = !isMacOS || !startedByTheRunner || !python3Runs();

test.skipIf(nothingToCheck)("Python that a test starts on macOS writes no bytecode", async () => {
  using dir = tempDir("python-bytecode", { "imported_by_the_test.py": "value = 1\n" });
  /** Imports the module with `python3`, and says where this Python keeps the module's bytecode and whether it is there. */
  const importIt = async (env: typeof bunEnv) => {
    await using proc = Bun.spawn({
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
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const said = stdout.trim();
    const python = said.startsWith("{") ? JSON.parse(said) : { said };
    return { stderr, exitCode, ...python, written: existsSync(python.bytecode ?? "") };
  };

  // This Python does write bytecode where nothing tells it otherwise. The folder for it is inside the test's own.
  const untold = await importIt({
    ...bunEnv,
    PYTHONDONTWRITEBYTECODE: undefined,
    PYTHONPYCACHEPREFIX: join(String(dir), "kept"),
  });
  expect(untold).toMatchObject({ stderr: "", exitCode: 0, dontWriteBytecode: false, written: true });

  const asTheRunnerStartedIt = await importIt(bunEnv);
  // Which Python this was: Apple's has the prefix, another one keeps bytecode beside the source.
  console.log(`${asTheRunnerStartedIt.python}, prefix ${asTheRunnerStartedIt.prefix}`);
  expect(asTheRunnerStartedIt).toMatchObject({ stderr: "", exitCode: 0, dontWriteBytecode: true, written: false });
});
