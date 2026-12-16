import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, isWindows } from "harness";

it("shadow realm works", () => {
  const red = new ShadowRealm();
  globalThis.someValue = 1;
  // Affects only the ShadowRealm's global
  const result = red.evaluate("globalThis.someValue = 2;");
  expect(globalThis.someValue).toBe(1);
  expect(result).toBe(2);
});

it("process.nextTick() runs its callback, before the promise jobs", async () => {
  const order = [];
  const schedule = new ShadowRealm().evaluate(`log => {
    Promise.resolve().then(() => log("job"));
    process.nextTick((a, b) => log("tick " + a + b), 1, 2);
  }`);
  schedule(entry => void order.push(entry));
  await new Promise(resolve => setImmediate(resolve));
  expect(order).toEqual(["tick 12", "job"]);
});

it("process.nextTick() throws the realm's own TypeError for a non-function", () => {
  const thrown = new ShadowRealm().evaluate(`
    try {
      process.nextTick(1);
    } catch (error) {
      [error instanceof TypeError, error.code].join();
    }`);
  expect(thrown).toBe("true,ERR_INVALID_ARG_TYPE");
});

async function run(script, env = bunEnv) {
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

it.concurrent("an error thrown by a process.nextTick() callback is uncaught", async () => {
  expect(
    await run(`
      process.on("uncaughtException", error => console.log("uncaughtException:", error.message));
      new ShadowRealm().evaluate('process.nextTick(() => { throw new Error("from the realm"); })');`),
  ).toEqual({ stdout: "uncaughtException: from the realm\n", stderr: "", exitCode: 0 });
});

it.concurrent("an unhandled rejection reaches process.on('unhandledRejection')", async () => {
  expect(
    await run(`
      process.on("unhandledRejection", reason => console.log("unhandledRejection:", reason.message));
      new ShadowRealm().evaluate('Promise.reject(new Error("from the realm")); 0');`),
  ).toEqual({ stdout: "unhandledRejection: from the realm\n", stderr: "", exitCode: 0 });
});

it.concurrent("an unhandled rejection ends the process", async () => {
  const { stdout, stderr, exitCode } = await run(`
    new ShadowRealm().evaluate('Promise.reject(new Error("from the realm")); 0');
    setTimeout(() => console.log("still running"), 0);`);
  expect(stderr).toContain("error: from the realm");
  expect({ stdout, exitCode }).toEqual({ stdout: "", exitCode: 1 });
});

it.concurrent("rejected promises are collected", async () => {
  expect(
    await run(`
      const { heapStats } = require("bun:jsc");
      const promises = () => (Bun.gc(true), heapStats().objectTypeCounts.Promise ?? 0);
      process.on("unhandledRejection", () => {});
      const reject = new ShadowRealm().evaluate("() => { for (let i = 0; i < 1000; i++) Promise.reject(i); }");
      setImmediate(() => {
        const before = promises();
        reject();
        // One or two stay, in the main realm too, however many there were.
        setImmediate(() => console.log(promises() - before < 10));
      });`),
  ).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
});

it("Bun.isMainThread and node:worker_threads' isMainThread reflect the realm's thread", async () => {
  expect(new ShadowRealm().evaluate("Bun.isMainThread")).toBe(true);
  expect(await new ShadowRealm().importValue("node:worker_threads", "isMainThread")).toBe(true);

  const url = URL.createObjectURL(new Blob([`postMessage(new ShadowRealm().evaluate("Bun.isMainThread"));`]));
  const worker = new Worker(url);
  try {
    const { promise, resolve, reject } = Promise.withResolvers();
    worker.onmessage = event => resolve(event.data);
    worker.onerror = reject;
    expect(await promise).toBe(false);
  } finally {
    worker.terminate();
    URL.revokeObjectURL(url);
  }
});

it.concurrent("process.nextTick() callbacks run between the messages of a Worker", async () => {
  const worker = `onmessage = ({ data }) => {
    for (const message of [1, 2, 3]) postMessage(message);
    Atomics.store(data, 0, 1);
    Atomics.notify(data, 0);
  };`;
  const inRealm = `log => {
    const worker = new Worker("data:text/javascript," + encodeURIComponent(${JSON.stringify(worker)}));
    worker.onmessage = ({ data }) => {
      log("message " + data);
      process.nextTick(log, "tick");
      if (data === 3) worker.terminate();
    };
    const posted = new Int32Array(new SharedArrayBuffer(4));
    worker.postMessage(posted);
    Atomics.wait(posted, 0, 0);
  }`;
  expect(await run(`new ShadowRealm().evaluate(${JSON.stringify(inRealm)})(console.log);`)).toEqual({
    stdout: "message 1\ntick\nmessage 2\ntick\nmessage 3\ntick\n",
    stderr: "",
    exitCode: 0,
  });
});

describe.concurrent("objects from a ShadowRealm", () => {
  const prelude = `
    const evaluateInNewRealm = expression =>
      new Promise(resolve => {
        process.once("unhandledRejection", ({ value }) => resolve(value));
        new ShadowRealm().evaluate("Promise.reject({ value: " + expression + " }); 0");
      });
    const gcUntilRealmsCollected = async () => {
      for (let round = 0; round < 100; round++) {
        await new Promise(setImmediate);
        Bun.gc(true);
        if (require("bun:jsc").heapStats().objectTypeCounts.GlobalObject === 1) return new Promise(setImmediate);
      }
      throw new Error("A realm is still alive");
    };
  `;
  // Every collection sweeps at once and overwrites what it frees.
  const runWithPrelude = script => run(prelude + script, { ...bunEnv, BUN_JSC_useZombieMode: "1" });

  it("a pending HTMLRewriter transform is freed", async () => {
    const inRealm = `new HTMLRewriter()
      .on("p", { element: () => new Promise(() => {}) })
      .transform(new Response("<p>text</p>")); 0`;
    expect(
      await runWithPrelude(`
        new ShadowRealm().evaluate(${JSON.stringify(inRealm)});
        await gcUntilRealmsCollected();
        console.log("freed");`),
    ).toEqual({ stdout: "freed\n", stderr: "", exitCode: 0 });
  });

  it("S3 downloads settle", async () => {
    const inRealm = `endpoint => {
      const client = new Bun.S3Client({ endpoint, bucket: "bucket", accessKeyId: "id", secretAccessKey: "key" });
      for (let i = 0; i < 16; i++) client.file("file").stream();
    }`;
    expect(
      await run(
        `const sockets = [];
        const { promise, resolve } = Promise.withResolvers();
        using server = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: {
            data(socket) {
              socket.write("HTTP/1.1 200 OK\\r\\nContent-Length: 10\\r\\n\\r\\npart");
              if (sockets.push(socket) === 16) resolve();
            },
          },
        });
        new ShadowRealm().evaluate(${JSON.stringify(inRealm)})("http://127.0.0.1:" + server.port);
        await promise;
        await new Promise(setImmediate);
        for (const socket of sockets) socket.terminate();
        require("bun:jsc").fullGC();
        process.on("exit", () => console.log("settled"));`,
        { ...bunEnv, BUN_JSC_scribbleFreeCells: "1", HTTP_PROXY: undefined, http_proxy: undefined },
      ),
    ).toEqual({ stdout: "settled\n", stderr: "", exitCode: 0 });
  });

  it("a fetch response body completes", async () => {
    expect(
      await runWithPrelude(`
        let body;
        using server = Bun.serve({
          port: 0,
          fetch: () => new Response(new ReadableStream({ start: controller => (body = controller).enqueue("before ") })),
        });
        const { text } = await evaluateInNewRealm("fetch")
          .then(fetch => fetch(server.url.href))
          .then(response => ({ text: Response.prototype.text.call(response) }));
        await gcUntilRealmsCollected();
        body.enqueue("after");
        body.close();
        console.log(await text);`),
    ).toEqual({ stdout: "before after\n", stderr: "", exitCode: 0 });
  });

  it("RedisClient gets replies", async () => {
    expect(
      await runWithPrelude(`
        using server = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: {
            data: (socket, data) => socket.write(data.includes("HELLO") ? "%1\\r\\n+proto\\r\\n:3\\r\\n" : "+PONG\\r\\n"),
          },
        });
        const url = "redis://127.0.0.1:" + server.port;
        const client = Reflect.construct(await evaluateInNewRealm("Bun.RedisClient"), [url], Bun.RedisClient);
        await gcUntilRealmsCollected();
        await client.connect();
        console.log(await client.ping());
        client.close();`),
    ).toEqual({ stdout: "PONG\n", stderr: "", exitCode: 0 });
  });

  it("Bun.serve gets WebSocket messages", async () => {
    expect(
      await runWithPrelude(`
        const { promise, resolve } = Promise.withResolvers();
        const options = {
          port: 0,
          fetch: (request, server) => void server.upgrade(request),
          websocket: { message: (ws, message) => resolve(message) },
        };
        using server = Bun.serve(options);
        await evaluateInNewRealm("Bun.serve({ port: 0, fetch() {} })").then(other => {
          other.reload.call(server, options);
          other.stop(true);
        });
        await gcUntilRealmsCollected();
        const client = new WebSocket(server.url);
        client.onopen = () => client.send("message");
        console.log(await promise);
        client.close();`),
    ).toEqual({ stdout: "message\n", stderr: "", exitCode: 0 });
  });

  // `localFlags` is termios.
  it.skipIf(isWindows)("Terminal gets data", async () => {
    expect(
      await runWithPrelude(`
        const { promise, resolve } = Promise.withResolvers();
        const options = { data: (terminal, data) => resolve(data) };
        const terminal = Reflect.construct(await evaluateInNewRealm("Bun.Terminal"), [options], Bun.Terminal);
        await gcUntilRealmsCollected();
        terminal.localFlags |= 0x8; // ECHO
        terminal.write("x");
        console.log(new TextDecoder().decode(await promise));
        terminal.close();`),
    ).toEqual({ stdout: "x\n", stderr: "", exitCode: 0 });
  });

  it("node:sqlite calls user-defined functions", async () => {
    expect(
      await runWithPrelude(`
        const db = new (require("node:sqlite").DatabaseSync)(":memory:");
        await evaluateInNewRealm("process.getBuiltinModule('node:sqlite').DatabaseSync.prototype").then(other => {
          other.function.call(db, "size", blob => blob.length);
          other.aggregate.call(db, "total_size", { start: 0, step: (total, blob) => total + blob.length });
        });
        await gcUntilRealmsCollected();
        console.log(db.prepare("SELECT size(x'0102') AS size").get().size);
        console.log(db.prepare("SELECT total_size(x'010203') AS size").get().size);`),
    ).toEqual({ stdout: "2\n3\n", stderr: "", exitCode: 0 });
  });
});
