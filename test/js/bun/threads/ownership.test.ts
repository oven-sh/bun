import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { endOfCompiledTestRun } from "./compiled-test-run";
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
  "a destroyed stream takes late callbacks on its own thread",
  "a pipeline whose peer is gone does not fail after its Thread has ended",
  "a late callback reaches a stream that is in use again",
  "late errors do not reach a stream that is in use again",
  "a late callback waits for a busy Thread without an event loop",
  "a late callback finds the Thread of a stream with a state of another kind",
  "a late callback reaches a stream that was destroyed in place of its ended Thread",
  "a finished request of another Thread takes a late destroy() and push()",
  "a stream that cannot take late callbacks refuses them",
  "a stream that is not destroyed refuses the callbacks of others",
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

const oneCarrier = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };

describe.each([
  ["before", "new Promise(() => (state.isReady = true))"],
  ["after", "new Response(new ReadableStream({ start: it => it.enqueue('a') }))"],
])("an abort %s the response, while a later Thread follows the signal,", (_, response) => {
  test.concurrent.each([
    ["an idle stream", "stream()"],
    ["a stream that goes on", "stream(pull)"],
    ["a direct stream that writes and closes", "new ReadableStream({ type: 'direct', pull: writeAndClose })"],
    ["an HTMLRewriter", "new HTMLRewriter().transform(new Response(stream())).body"],
    ["an HTMLRewriter that goes on", "new HTMLRewriter().transform(new Response(stream(pull))).body"],
  ])("ends an ended Thread's upload of %s", async (_, body) => {
    const code = `
      using server = Bun.serve({ port: 0, fetch: request => request.body.getReader().read().then(() => ${response}) });
      const [{ href }, controller, later, state] = [server.url, new AbortController(), new AbortController(), {}];
      const [{ signal }, heard] = [controller, Promise.withResolvers()];
      async function until(key) {
        for (; !state[key]; await Bun.sleep(1)) if (performance.now() > 60_000) throw new Error(key + " was not set");
        return state[key];
      }
      await new Thread(() => {
        const cancel = () => void (state.isCancelled = true);
        const stream = pull => new ReadableStream({ start: it => it.enqueue("a"), pull, cancel });
        const pull = it => heard.promise.then(() => state.isCancelled || it.enqueue("a"));
        async function writeAndClose(sink) {
          await sink.write("a");
          await heard.promise;
          await Promise.allSettled([Promise.try(() => sink.write("b")), Promise.try(() => sink.close())]);
          cancel();
        }
        const request = new Request(href, { signal, method: "POST" });
        const read = response => ((state.isReady = true), response.text());
        later.signal.onabort = () => fetch(request, { body: ${body} }).then(read).catch(it => (state.reason = it));
      }).asyncJoin();
      await new Thread(() => signal.addEventListener("abort", () => heard.resolve(signal.reason))).asyncJoin();
      later.abort();
      await until("isReady");
      controller.abort("reason");
      console.log(await until("reason"), await heard.promise, await until("isCancelled"));`;
    const result = await run([bunExe(), "--useJSThreads", "-e", code], oneCarrier);
    expect(result).toEqual({ stdout: "reason reason true\n", stderr: "", exitCode: 0 });
  });
});

test.concurrent.each(["close", "end"])(
  "an upload's write settles if it and %s() come between another thread's abort and its task",
  async close => {
    const code = `
    const [controller, ready, state] = [new AbortController(), Promise.withResolvers(), {}], { signal } = controller;
    using server = Bun.serve({ port: 0, fetch: () => new Promise(() => ready.resolve()) });
    async function pull(sink) {
      await sink.write("a");
      await ready.promise;
      new Thread(() => controller.abort("reason")).join();
      state.write = sink.write("b");
      sink.${close}();
      console.log(Bun.peek.status(state.write));
      await state.write;
    }
    const body = new ReadableStream({ type: "direct", pull });
    const reason = await fetch(server.url, { signal, method: "POST", body }).catch(it => it);
    console.log(reason, Bun.peek(state.write));`;
    const result = await run([bunExe(), "--useJSThreads", "-e", code]);
    expect(result).toEqual({ stdout: "pending\nreason false\n", stderr: "", exitCode: 0 });
  },
);

test.concurrent.each([
  ["follows", "AbortSignal.any([signal]).onabort = () => console.log(signal.reason); controller.abort('reason');"],
  ["aborts", "controller.abort('reason'); console.log(signal.reason);"],
])("a FinalizationRegistry callback %s a signal that a later Thread has used", async (_, use) => {
  const code = `
    const controller = new AbortController(), { signal } = controller;
    const followBriefly = () => void ((signal.onabort = () => {}), (signal.onabort = null));
    await new Thread(() => {
      followBriefly();
      globalThis.registry = new FinalizationRegistry(() => {
        if (signal.aborted) return;
        new Thread(followBriefly).join();
        ${use}
      });
      for (let i = 0; i < 100; i++) registry.register({}, i);
      Bun.gc(true);
    }).asyncJoin();`;
  const result = await run([bunExe(), "--useJSThreads", "-e", code], oneCarrier);
  expect(result).toEqual({ stdout: "reason\n", stderr: "", exitCode: 0 });
});

test.concurrent.each([
  "fetch(href, { signal: AbortSignal.any(sources(signal)), method, body })",
  "fetch(href, { signal: AbortSignal.any(sources(request.signal)), method, body })",
  "fetch(request, { method, get body() { return useElsewhere(), body; } })",
])("a FinalizationRegistry callback follows a signal that a later Thread uses during %s", async call => {
  const code = `
    using server = Bun.serve({ port: 0, fetch: () => new Promise(() => controller.abort("reason")) });
    const [{ href }, controller, state] = [server.url, new AbortController(), {}], { signal } = controller;
    const useElsewhere = () => new Thread(() => ((signal.onabort = () => {}), (signal.onabort = null))).join();
    function* sources(source) {
      yield source;
      useElsewhere();
    }
    await new Thread(() => {
      const request = new Request(href, { signal });
      const [method, body] = ["POST", new ReadableStream({ start: it => it.enqueue("a") })];
      globalThis.registry = new FinalizationRegistry(() => {
        if (state.isCalled) return;
        state.isCalled = true;
        ${call}.catch(console.log);
      });
      for (let i = 0; i < 100; i++) registry.register({}, i);
      Bun.gc(true);
    }).asyncJoin();`;
  const result = await run([bunExe(), "--useJSThreads", "-e", code], oneCarrier);
  expect(result).toEqual({ stdout: "reason\n", stderr: "", exitCode: 0 });
});

test.concurrent(
  "a FinalizationRegistry callback follows a signal that an ended Thread's listener has used",
  async () => {
    const code = `
    const [controller, later, state] = [new AbortController(), new AbortController(), {}], { signal } = controller;
    await new Thread(() => {
      later.signal.onabort = () => {
        signal.onabort = () => {};
        globalThis.registry = new FinalizationRegistry(() => {
          if (signal.aborted) return;
          AbortSignal.any([signal]).onabort = () => (state.heard = true);
          controller.abort();
        });
        for (let i = 0; i < 100; i++) registry.register({}, i);
        Bun.gc(true);
      };
    }).asyncJoin();
    later.abort();
    while (!state.heard && performance.now() < 60_000) await Bun.sleep(1);
    console.log(state.heard);`;
    const result = await run([bunExe(), "--useJSThreads", "-e", code], oneCarrier);
    expect(result).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
  },
);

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

describe.each([
  ["interpreted", interpreted],
  ["compiled", compiled],
])("another thread is refused before anything changes, %s", (_, build) => {
  const file = "ownership-refusals-fixture.js";
  const command = build(file);
  const source = readFileSync(join(import.meta.dir, file), "utf8");
  const names = Array.from(source.matchAll(/^  async "(.+)"\(\) \{/gm), ([, name]) => name);

  test.concurrent("code that outlives its Thread fails the process, and a Console warns", async () => {
    const advice = "If that thread has ended, return or await the promise of its work in the Thread's function";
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
