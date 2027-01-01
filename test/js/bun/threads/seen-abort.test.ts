import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir, tls } from "harness";
import { join } from "node:path";
import { names } from "./seen-abort-fixture.js";

const fixture = join(import.meta.dir, "seen-abort-fixture.js");

async function run(cmd: string[], env = {}) {
  using dir = tempDir("threads-seen-abort", {});
  await using proc = Bun.spawn({
    cmd,
    cwd: String(dir),
    env: { ...bunEnv, BUN: bunExe(), TLS: JSON.stringify(tls), ...env },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

function testCases(command: () => string[]) {
  describe.each([
    ["one carrier", { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" }],
    ["eight carriers", { BUN_JSC_jsThreadCarriers: "8" }],
  ])("%s", (_, env) => {
    test.concurrent.each(names)("%s", async name => {
      expect(await run([...command(), name], env)).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
    });
  });
}

describe("bun --useJSThreads", () => testCases(() => [bunExe(), "--useJSThreads", fixture]));

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-seen-abort-compiled", {});
    executable = join(String(dir), isWindows ? "abort.exe" : "abort");
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  testCases(() => [executable]);
});

test.concurrent("the stdout of a Worker doesn't finish after another thread's abort", async () => {
  const source = `
    const controller = new AbortController();
    require("node:stream").addAbortSignal(controller.signal, process.stdout).on("error", () => {});
    new Thread(() => controller.abort()).join();
    process.stdout.end(error => require("node:worker_threads").parentPort.postMessage(error?.code));`;
  const main = `new (require("node:worker_threads").Worker)(${JSON.stringify(source)}, { eval: true }).on("message", console.log)`;
  expect(await run([bunExe(), "--useJSThreads", "-e", main])).toEqual({
    stdout: "ABORT_ERR\n",
    stderr: "",
    exitCode: 0,
  });
});
