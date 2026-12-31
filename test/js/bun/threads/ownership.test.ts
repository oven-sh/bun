import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { endOfCompiledTestRun } from "./compiled-test-run";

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
  "a Thread that goes on after its event loop runs its own listeners",
  "the listener of a Thread that has ended keeps its objects after its event loop",
  "a Thread that goes on after its event loop hears its child process exit",
  "a reaction that comes as its Thread ends keeps that Thread's listeners there",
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

// Windows has no createSocketPair().
describe.concurrent.skipIf(isWindows)("a chain of close handlers at the end of a Thread", () => {
  async function runChain(close: string, first = "") {
    using dir = tempDir("chain", {});
    const code = `
      import { createSocketPair } from "bun:internal-for-testing";
      import { Socket } from "node:net";
      const state = { closes: 0 }, unix = "socket";
      const serve = () => Bun.serve({ unix, routes: { "/": () => new Response() } }).unref();
      function close() { const count = ++state.closes; ${close} }
      function connect() {
        Bun.connect({ fd: createSocketPair()[0], socket: { open: socket => void socket.unref(), data() {}, close } });
      }
      await new Thread(async () => { ${first} connect(); }).asyncJoin();
      state.isJoined = true;
      console.log(state.closes, await new Thread(() => fetch("http://a/", { unix }).catch(error => error.code)).asyncJoin());`;
    const env = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };
    return await run([bunExe(), `--cwd=${dir}`, "--useJSThreads", "-e", code], env);
  }

  test.each([
    ["leaves no server of the 16th", "count < 16 ? connect() : serve();", "", 16],
    ["leaves no server of the 17th", "count < 17 ? connect() : serve();", "", 17],
    ["leaves no server of a microtask of the 17th", "count < 17 ? connect() : queueMicrotask(serve);", "", 17],
    ["is cut off", "connect();", "", 17],
    ["is cut off though it goes on to open servers", "if (!state.isJoined) connect(), count >= 17 && serve();", "", 17],
    ["goes on after a child process", "count < 20 ? connect() : serve();", `await Bun.spawn(["true"]).exited;`, 20],
  ])("%s", async (_, close, first, count) => {
    expect(await runChain(close, first)).toEqual({ stdout: `${count} ENOENT\n`, stderr: "", exitCode: 0 });
  });

  // Elsewhere such a write fails at once.
  describe.skipIf(!isLinux)("with a pending write", () => {
    function runWrite(last: number, event: string, listener: string) {
      const close = `
        if (count < ${last}) return connect();
        const socket = new Socket({ fd: createSocketPair()[0], readable: false, writable: true }).on("error", () => {});
        socket.on("${event}", () => { console.log(state.isJoined ? "late" : "heard"); ${listener}; });
        socket.write(Buffer.alloc(1 << 22));
        socket._handle.unref();`;
      // After a child process, the handlers get twice as many rounds.
      return runChain(close, last > 17 ? `await Bun.spawn(["true"]).exited;` : "");
    }

    test.each([
      [17, "error", "setInterval(() => {}, 5)"],
      [34, "error", "setInterval(() => {}, 5)"],
      [34, "close", "setInterval(() => {}, 5)"],
      [34, "error", "serve()"],
      [34, "close", "serve()"],
      [34, "close", "setImmediate(() => setInterval(() => {}, 5))"],
      [34, "close", "Bun.connect({ fd: createSocketPair()[0], socket: { data() {} } })"],
    ])("of the %dth leaves nothing when its %s listener calls %s", async (last, event, listener) => {
      const result = await runWrite(last, event, listener);
      expect(result).toEqual({ stdout: `heard\n${last} ENOENT\n`, stderr: "", exitCode: 0 });
    });

    test.each([
      ["a rejection", `process.on("unhandledRejection", report), Promise.reject()`],
      [
        "a fetch()",
        `serve(), fetch("http://a/", { unix, method: "POST", body: new ReadableStream() }).then(report, report)`,
      ],
    ])("of the 34th sees to %s of its listener before the Thread ends", async (_, call) => {
      const result = await runWrite(34, "close", `const report = () => console.log(!state.isJoined); ${call}`);
      expect(result).toEqual({ stdout: "heard\ntrue\n34 ENOENT\n", stderr: "", exitCode: 0 });
    });
  });

  test("keeps a server of the 17th for a listener that another thread has set off", async () => {
    const close = `
      if (count < 17) return connect();
      serve();
      const controller = new AbortController();
      controller.signal.onabort = async () => console.log((await fetch("http://a/", { unix })).status);
      new Thread(() => controller.abort()).join();`;
    expect(await runChain(close)).toEqual({ stdout: "200\n17 ENOENT\n", stderr: "", exitCode: 0 });
  });
});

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

// A refused call cancels its receiver, in a task of the receiver's Thread.
describe.concurrent("a Thread that has had no event loop runs a task for its object", () => {
  test.each([
    ["blocks", "Atomics.wait(state, 'isSent', false)"],
    ["joins", "new Thread(() => Atomics.wait(state, 'isSent', false)).join()"],
    ["waits for a notification", "Atomics.waitAsync(state, 'isHeard', false)"],
    ["awaits a promise", "heard.promise.then(() => {})"],
  ])("that came while it %s", async (_, wait) => {
    const code = `
      import { share } from "node:stream/iter";
      const state = { isMade: false, isSent: false, isHeard: false }, heard = Promise.withResolvers();
      const raise = name => (Atomics.store(state, name, true), Atomics.notify(state, name));
      const cancel = () => (raise("isHeard"), heard.resolve(Thread.current.id));
      const make = () => Object.assign(new Bun.ArrayBufferSink(), { cancel });
      const send = object => { try { share([]).cancel.call(object); } catch {} };
      const passed = Promise.withResolvers();
      const ofEnded = await new Thread(() => Object.assign(make(), { cancel: passed.resolve })).asyncJoin();
      const thread = new Thread(() => ((state.object = make()), raise("isMade"), ${wait}));
      await Atomics.waitAsync(state, "isMade", false).value;
      send(state.object);
      send(ofEnded);
      await passed.promise;
      raise("isSent");
      console.log((await heard.promise) === thread.id);`;
    const cmd = [bunExe(), "--useJSThreads", "--experimental-stream-iter", "--no-warnings", "-e", code];
    const result = await run(cmd, { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" });
    expect(result).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
  });
});

test.concurrent.each(["0", "1"])(
  "no other Thread passes for the live maker of a TextDecoder, with useJSThreadMigration=%s",
  async BUN_JSC_useJSThreadMigration => {
    using dir = tempDir("movable-owner", {
      "a.test.js": `
        import { expect, test } from "bun:test";
        import { share } from "node:stream/iter";
        test("a", async () => {
          const state = { isMade: false, isHeard: false, hasSink: false, object: null, sink: null };
          const raise = name => (Atomics.store(state, name, true), Atomics.notify(state, name));
          const until = name => Atomics.waitAsync(state, name, false).value, result = Promise.withResolvers();
          async function cancel() {
            raise("isHeard");
            await until("hasSink");
            result.resolve([Thread.current.id, await Promise.try(() => !!state.sink.write("a")).catch(() => false)]);
          }
          const thread = new Thread(async () => {
            state.object = Object.assign(new TextDecoder(), { cancel });
            raise("isMade");
            await until("isHeard");
            state.sink = new Bun.ArrayBufferSink();
            raise("hasSink");
          });
          await until("isMade");
          expect(() => share([]).cancel.call(state.object)).toThrow();
          const [id, hasWritten] = await result.promise;
          expect(hasWritten).toBe(id === thread.id);
        }, 60_000);`,
    });
    const cmd = [bunExe(), "test", `--cwd=${dir}`, "--aot", "--useJSThreads", "--experimental-stream-iter"];
    expect(await run(cmd, { BUN_JSC_useJSThreadMigration })).toMatchObject(endOfCompiledTestRun(1));
  },
  120_000,
);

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
