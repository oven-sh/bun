import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compiled, interpreted } from "./schedules";

const fixture = join(import.meta.dir, "ownership-fixture.js");

async function run(cmd: string[], env = {}, options = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe", ...options });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const cases = [
  "a Thread cannot use the objects of its joiner",
  "a Thread cannot use the objects of one that has ended",
  "objects that take the place of another Thread's garbage are their maker's",
  "a stream calls back on its own Thread",
  "a body is read by its own Thread",
  "a body is read after its Thread has ended",
  "the listener of a Thread that has ended can call its WebAssembly",
  "Threads instantiate WebAssembly asynchronously",
  "a body is read while later Threads serve or compute",
  "SQLite tells each thread its own changes and rowid",
  "a transaction goes on on its own Thread",
  "the listeners of a Thread's signal run where they were added",
  "the listeners of Threads that have ended can use their objects",
  "what a Thread has written is flushed by that Thread",
  "a child process exits after its Thread has ended",
  "a body that a Thread has claimed is not read behind its back",
  "each Thread samples the delay of its own event loop",
  "the Date header advances while the Thread of another server is blocked",
  "an HTTP server refuses connections that it could not time out",
  "an HTTP server takes the connections of any thread while it does not listen",
  "a closed server is not freed while its Thread blocks in its callback",
  "a read of a body whose owner joins the reader is rejected",
  "a rewrite goes on as its Thread after that has ended",
  "an abandoned rewrite fails as its Thread after that has ended",
  "an abandoned rewrite fails on its own Thread",
  "a server hears of an abandoned rewrite on its own Thread",
  "an abandoned rewrite does not interrupt the end of its Thread",
  "an abandoned rewrite wakes its Thread while that ends",
  "a Thread ends when its abandoned S3 writer is collected",
  "a Thread does not close the server of one that starts while it ends",
  "a download is aborted when its Thread ends",
  "an upload is cancelled before its Thread ends, though the response is dropped meanwhile",
  "an S3 download fails before its Thread ends",
  "the listener of a Thread that has ended waits for a stack",
  "a resolver keeps its settings after its Thread has ended",
  "Threads that have used a signal leave nothing behind",
  "a collected channel keeps its own Thread alive, and no other",
  "a Thread ends though a channel of its close handler is collected",
  "VMs are destroyed while their Threads have timers",
];

const casesThatNeedSIGSTOP = ["a child process gets the rest of its input after its Thread has ended"];

const envOfCase: Record<string, object> = {
  "SQLite tells each thread its own changes and rowid": { BUN_JSC_jsThreadsPreemptAtPolls: "37" },
  "the listener of a Thread that has ended waits for a stack": { BUN_JSC_jsThreadStacksBeforeFailure: "4" },
  "VMs are destroyed while their Threads have timers": { BUN_DESTRUCT_VM_ON_EXIT: "1" },
};

const carriers: [string, object][] = [
  ["one carrier", { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" }],
  ["eight carriers", { BUN_JSC_jsThreadCarriers: "8" }],
];

function testCases(command: () => string[]) {
  describe.each(carriers)("%s", (_, env) => {
    async function check(name: string) {
      const result = await run([...command(), name], { ...env, ...envOfCase[name] });
      expect(result).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
    }
    test.concurrent.each(cases)("%s", check);
    test.concurrent.skipIf(isWindows).each(casesThatNeedSIGSTOP)("%s", check);
    // It expects ports to stay closed, which a concurrent case could take.
    test.serial.each(["what a close handler opens and unrefs is closed with its Thread"])("%s", check);
  });
}

describe("bun --useJSThreads", () => testCases(() => [bunExe(), "--useJSThreads", fixture]));

test.concurrent("fetch() sees another thread's abort no earlier and no later than signal.aborted does", async () => {
  const code = `
    // Looking up signal.aborted can wait for the lock that abort() holds, which would hide the race.
    const { get } = Object.getOwnPropertyDescriptor(AbortSignal.prototype, "aborted");
    using server = Bun.serve({ port: 0, fetch: () => new Response() });
    const { href } = server.url, outcomes = new Set();
    for (let i = 0; i < 10; i++) {
      const controller = new AbortController(), { signal } = controller, state = { calls: 0 };
      const thread = new Thread(() => {
        using _ = { [Symbol.dispose]: () => Atomics.store(state, "calls", 20) };
        const request = new Request(href, { signal });
        function isRejected() {
          const response = fetch(request);
          response.catch(() => {});
          return Bun.peek(response) === "reason";
        }
        while (Atomics.add(state, "calls", 1) < 20) if (isRejected() && !get.call(signal)) return "early";
        while (!signal.aborted);
        return isRejected() ? "ok" : "late";
      });
      while (Atomics.load(state, "calls") < 3);
      controller.abort("reason");
      outcomes.add(await thread.asyncJoin());
    }
    console.log(...outcomes);`;
  expect(await run([bunExe(), "--useJSThreads", "-e", code])).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
});

test.concurrent("a Thread ends though the ShadowRealm of its download is collected", async () => {
  const code = `
    const start = controller => controller.enqueue("a");
    using server = Bun.serve({ port: 0, fetch: () => new Response(new ReadableStream({ start })) });
    const download = "(url, done) => void fetch(url).then(() => done())";
    for (let i = 0; i < 10; i++) {
      await new Thread(async () => {
        await new Promise(done => new ShadowRealm().evaluate(download)(server.url.href, done));
        await Bun.sleep(1);
        Bun.gc(true);
      }).asyncJoin();
    }
    console.log("ok");`;
  expect(await run([bunExe(), "--useJSThreads", "-e", code])).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
});

test.concurrent("a Thread ends though the ShadowRealm of its S3 download is collected and not yet swept", async () => {
  const code = `
    import { fullGC } from "bun:jsc";
    const start = controller => controller.enqueue(new Uint8Array(4 << 20));
    const fetch = () => new Response(new ReadableStream({ start }));
    using server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch });
    function download(endpoint, done) {
      const client = new Bun.S3Client({ endpoint, bucket: "b", accessKeyId: "a", secretAccessKey: "s" });
      client.file("file").stream().getReader().read().then(() => done());
    }
    for (let i = 0; i < 20; i++) {
      await new Thread(async () => {
        await new Promise(done => new ShadowRealm().evaluate("(" + download + ")")(server.url.href, done));
        const socket = { data() {}, close: () => fullGC() };
        (await Bun.connect({ hostname: "127.0.0.1", port: server.port, socket })).unref();
      }).asyncJoin();
    }
    console.log("ok");`;
  expect(await run([bunExe(), "--useJSThreads", "-e", code])).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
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

describe.each([
  ["interpreted", interpreted],
  ["compiled", compiled],
])("another thread is refused before anything changes, %s", (_, build) => {
  const file = "ownership-refusals-fixture.js";
  const command = build(file);
  const source = readFileSync(join(import.meta.dir, file), "utf8");
  const names = Array.from(source.matchAll(/^  async "(.+)"\(\) \{/gm), ([, name]) => name);

  test.concurrent("code that outlives its Thread fails the process, and a Console warns", async () => {
    const advice =
      "That thread has ended. To keep it alive, return or await the promise of its work in the Thread's function";
    const { stderr, exitCode } = await run([...command(), "outlive"]);
    expect(stderr.match(/^(Warning|ConcurrentAccessError): .*/gm)).toEqual([
      `Warning: A Console dropped a message because its stream belongs to another thread. ${advice}`,
      `ConcurrentAccessError: A stream can only be used by the thread that created it. ${advice}`,
    ]);
    expect(exitCode).toBe(1);
  });

  test.concurrent("no case is left out", async () => {
    expect(await run([...command(), "list"])).toEqual({ stdout: names.join("\n") + "\n", stderr: "", exitCode: 0 });
  });

  describe.each(carriers)("%s", (_, env) => {
    test.concurrent.each(names)("%s", async name => {
      using dir = tempDir("threads-refusals", { dir: { a: "", b: "", c: "" } });
      const result = await run(
        [...command(), name],
        { ...env, COMMAND: JSON.stringify(command()) },
        { cwd: String(dir), stdin: Buffer.from("a\nb\nc") },
      );
      expect(result).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
    });
  });
});
