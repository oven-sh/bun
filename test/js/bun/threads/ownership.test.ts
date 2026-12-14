import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";

const fixture = join(import.meta.dir, "ownership-fixture.js");

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const cases = [
  "any thread may close what is closed",
  "any thread may wait for a WebSocketServer that is closing",
  "any thread may tidy up a closed stream or message",
  "a server has connections of the thread that listened before",
  "a refused call leaves the object as it was",
  "a Thread cannot use the objects of its joiner",
  "a Thread cannot use the objects of one that has ended",
  "objects that take the place of another Thread's garbage are their maker's",
  "a stream calls back on its own Thread",
  "a body is read by its own Thread",
  "a body is read after its Thread has ended",
  "the listener of a Thread that has ended can call its WebAssembly",
  "Threads instantiate WebAssembly asynchronously",
  "a body is read while later Threads serve or compute",
  "a transaction goes on on its own Thread",
  "the listeners of a Thread's signal run where they were added",
  "the listeners of Threads that have ended can use their objects",
  "what a Thread has written is flushed by that Thread",
  "a child process exits after its Thread has ended",
  "a body that a Thread has claimed is not read behind its back",
  "each Thread samples the delay of its own event loop",
  "the Date header advances while the Thread of another server is blocked",
  "a read of a body whose owner joins the reader is rejected",
  "a download is aborted when its Thread ends",
  "the listener of a Thread that has ended waits for a stack",
  "Threads that have used a signal leave nothing behind",
  "VMs are destroyed while their Threads have timers",
];

const envOfCase: Record<string, object> = {
  "a refused call leaves the object as it was": { LIMIT_OF_WAIT: isASAN || isDebug ? "12000" : "4000" },
  "the listener of a Thread that has ended waits for a stack": { BUN_JSC_jsThreadStacksBeforeFailure: "4" },
  "VMs are destroyed while their Threads have timers": { BUN_DESTRUCT_VM_ON_EXIT: "1" },
};

function testCases(command: () => string[]) {
  describe.each([
    ["one carrier", { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" }],
    ["eight carriers", { BUN_JSC_jsThreadCarriers: "8" }],
  ])("%s", (_, env) => {
    test.concurrent.each(cases)("%s", async name => {
      const result = await run([...command(), name], { ...env, ...envOfCase[name] });
      expect(result).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
    });
  });
}

describe("bun --useJSThreads", () => testCases(() => [bunExe(), "--useJSThreads", fixture]));

test("a refused call leaves a QUIC object as it was", async () => {
  const result = await run([bunExe(), "--useJSThreads", join(import.meta.dir, "ownership-quic-fixture.js")]);
  expect(result).toEqual({
    stdout: "ok\n",
    stderr: expect.stringContaining("quic is an experimental feature"),
    exitCode: 0,
  });
});

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  const executable = () => join(String(dir), isWindows ? "ownership.exe" : "ownership");

  beforeAll(async () => {
    dir = tempDir("threads-ownership", {});
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable()])).toMatchObject({ exitCode: 0 });
  }, 300_000);

  afterAll(() => dir[Symbol.dispose]());

  testCases(() => [executable()]);
});
