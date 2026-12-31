import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

const fixture = join(import.meta.dir, "ownership-fixture.js");

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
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

function testCases(command: () => string[]) {
  describe.each([
    ["one carrier", { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" }],
    ["eight carriers", { BUN_JSC_jsThreadCarriers: "8" }],
  ])("%s", (_, env) => {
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

const oneCarrier = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };

test.concurrent.each([
  "fetch(request).catch(hear)",
  "fetch(request.clone()).catch(hear)",
  "fetch(new Request(request)).catch(hear)",
  "request.signal.onabort = () => hear(request.signal.reason)",
])("an abort reaches %s of an ended Thread, and a later Thread that follows the signal", async use => {
  const code = `
    using server = Bun.serve({ port: 0, fetch: () => new Promise(() => {}) });
    const [{ href }, controller, later, state] = [server.url, new AbortController(), new AbortController(), { go: 0 }];
    const { signal } = controller;
    async function until(key) {
      while (!state[key] && performance.now() < 60_000) await Bun.sleep(1);
      return state[key];
    }
    await new Thread(() => {
      const [request, hear] = [new Request(href, { signal }), reason => (state.first = reason)];
      later.signal.onabort = () => { ${use}; state.isUsed = true; };
    }).asyncJoin();
    new Thread(() => {
      signal.addEventListener("abort", () => (state.second = signal.reason));
      state.follows = true;
      Atomics.wait(state, "go", 0);
    });
    await until("follows");
    later.abort();
    await until("isUsed");
    controller.abort("reason");
    const first = await until("first");
    Atomics.store(state, "go", 1);
    Atomics.notify(state, "go");
    console.log(first, await until("second"));`;
  const result = await run([bunExe(), "--useJSThreads", "-e", code], oneCarrier);
  expect(result).toEqual({ stdout: "reason reason\n", stderr: "", exitCode: 0 });
});

// Windows has no createSocketPair().
test.concurrent.skipIf(isWindows).each([
  [16, "close", "16 refused"],
  [17, "close", "17 refused"],
  [Infinity, "close", "17 undefined"],
  [Infinity, "handshake", "17 undefined"],
])("a chain of %p %s handlers leaves nothing open for the next Thread", async (length, handler, expected) => {
  using dir = tempDir("chain", {});
  const code = `
    import { createSocketPair } from "bun:internal-for-testing";
    const state = { closes: 0 }, unix = "socket";
    process.chdir(${JSON.stringify(String(dir))});
    function close() {
      if (++state.closes < ${length}) return connect();
      Bun.serve({ unix, routes: { "/": () => new Response() } }).unref();
      state.hasServed = true;
    }
    function connect() {
      const socket = { open: socket => void socket.unref(), data() {}, ${handler}: close };
      Bun.connect({ fd: createSocketPair()[0], tls: ${handler === "handshake"}, socket });
    }
    await new Thread(connect).asyncJoin();
    const next = () => (state.hasServed ? fetch("http://a/", { unix }).catch(() => "refused") : Bun.sleep(1));
    const result = await new Thread(next).asyncJoin();
    console.log(state.closes, result);`;
  const result = await run([bunExe(), "--useJSThreads", "-e", code], oneCarrier);
  expect(result).toEqual({ stdout: expected + "\n", stderr: "", exitCode: 0 });
});

// Windows has no createSocketPair().
test.concurrent.skipIf(isWindows).each([
  ["joins", "new Thread(other).join();"],
  ["waits for", `new Thread(other); Atomics.wait(state, "isDone", 0);`],
])("a chain of close handlers that is cut off does not affect a Thread that it %s", async (_, wait) => {
  const code = `
    import { createSocketPair } from "bun:internal-for-testing";
    const state = { closes: 0, isDone: 0, calls: [] };
    const connect = close =>
      Bun.connect({ fd: createSocketPair()[0], socket: { open: socket => void socket.unref(), data() {}, close } });
    async function other() {
      (await connect(() => void state.calls.push("other"))).terminate();
      Atomics.store(state, "isDone", 1);
      Atomics.notify(state, "isDone");
    }
    function close() {
      connect(close);
      if (++state.closes !== 17) return;
      // Its listener still runs after the cut.
      const { port1 } = (state.channel = new MessageChannel());
      port1.addEventListener("close", () => { ${wait} connect(() => void state.calls.push("own")); });
      port1.unref();
    }
    await new Thread(() => void connect(close)).asyncJoin();
    console.log(state.closes, ...state.calls);`;
  const result = await run([bunExe(), "--useJSThreads", "-e", code], oneCarrier);
  expect(result).toEqual({ stdout: "17 other\n", stderr: "", exitCode: 0 });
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
