import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import path from "path";

// A worker thread resolves its own entry point. These run the parent in a child process so that the
// specifier is looked up from the child's cwd and so that the whole process, worker thread included,
// is what gets checked.
async function runWorkerFixture(files: Record<string, string>, env: Record<string, string | undefined> = bunEnv) {
  using dir = tempDir("worker-entry-point", files);
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.js"],
    cwd: String(dir),
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe.concurrent("package.json imports alias as the entry point", () => {
  test("the worker runs and its thread exits without leaking", async () => {
    // Resolving through an "imports" (or "exports") map allocates the resolver's per thread scratch
    // buffers, which were not freed when the worker thread exited. On an ASAN build LeakSanitizer
    // turns that into a report on stderr and a failed exit. A build without ASAN ignores the options
    // and checks the behaviour only.
    const { stdout, stderr, exitCode } = await runWorkerFixture(
      {
        "package.json": JSON.stringify({ name: "app", imports: { "#worker": "./worker.js" } }),
        "worker.js": `postMessage("hi");`,
        "main.js": `
          const worker = new Worker("#worker");
          worker.addEventListener("error", event => console.log("error:", event.message));
          worker.addEventListener("message", event => { console.log("message:", event.data); worker.terminate(); });
          worker.addEventListener("close", () => console.log("closed"));
        `,
      },
      {
        ...bunEnv,
        BUN_DESTRUCT_VM_ON_EXIT: "1",
        ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=1"].filter(Boolean).join(":"),
        LSAN_OPTIONS:
          bunEnv.LSAN_OPTIONS ??
          `print_suppressions=0:suppressions=${path.join(import.meta.dir, "..", "..", "..", "leaksan.supp")}`,
      },
    );
    expect(stderr).toBe("");
    expect(stdout).toBe("message: hi\nclosed\n");
    expect(exitCode).toBe(0);
  });

  test("an alias of a builtin fires the error event", async () => {
    // `new Worker("node:fs")` fails to resolve. An alias of a builtin resolves to the builtin marked
    // external, and that used to start a worker running node:fs as its entry point.
    const { stdout, stderr, exitCode } = await runWorkerFixture({
      "package.json": JSON.stringify({ name: "app", imports: { "#fs": "node:fs" } }),
      "main.js": `
        const worker = new Worker("#fs");
        worker.addEventListener("error", event => console.log("error:", event.message));
        worker.addEventListener("close", () => console.log("closed"));
      `,
    });
    expect(stderr).toBe("");
    expect(stdout).toBe(
      'error: BuildMessage: Cannot use "#fs" as an entry point: it resolves to a builtin module\nclosed\n',
    );
    expect(exitCode).toBe(0);
  });
});

test("a worker that runs fires no error event for a package.json that is not JSON", async () => {
  // The parent starts outside the folder, so the worker is the first to read the file.
  const { stdout, stderr, exitCode } = await runWorkerFixture({
    "sub/package.json": "not json",
    "main.js": `
      const { Worker } = require("node:worker_threads");
      process.chdir("sub");
      const worker = new Worker(
        'setTimeout(() => require("node:worker_threads").parentPort.postMessage("hi"), 1);',
        { eval: true },
      );
      worker.on("error", error => console.log("error:", error.message));
      worker.on("message", data => console.log("message:", data));
      worker.on("exit", code => console.log("exit:", code));
    `,
  });
  expect(stderr).toBe("");
  expect(stdout).toBe("message: hi\nexit: 0\n");
  expect(exitCode).toBe(0);
});
