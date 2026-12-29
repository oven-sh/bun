import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, tempDir } from "harness";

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

describe.concurrent("native APIs called across ShadowRealms", () => {
  const prelude = `
    const evaluateInNewRealm = expression =>
      new Promise(resolve => {
        process.once("unhandledRejection", ({ value }) => resolve(value));
        // From a microtask, the rejection would wait until something else wakes the event loop.
        setImmediate(() => new ShadowRealm().evaluate("Promise.reject({ value: " + expression + " }); 0"));
      });
    const gcUntilRealmCountIsAtMost = async count => {
      for (let round = 0; round < 100; round++) {
        await new Promise(setImmediate);
        Bun.gc(true);
        if (require("bun:jsc").heapStats().objectTypeCounts.GlobalObject <= count) return new Promise(setImmediate);
      }
      throw new Error("Too many realms are still alive");
    };
  `;
  const env = { ...bunEnv, BUN_JSC_useZombieMode: "1", HTTP_PROXY: undefined, http_proxy: undefined };
  const runWithPrelude = script => run(prelude + script, env);
  const repeatLine = (line, count) => Buffer.alloc((line.length + 1) * count, line + "\n").toString();
  const otherRealmCount = 5;
  // The tolerance of the leak tests in isolation.test.ts. The script runs once per realm: two are always collected.
  const laggingRealmCount = 3;
  // `instanceof` in the script is false for a value of the main realm and for one of the realm of `otherRealm.value`.
  const runInThirdRealm = (expression, script) =>
    runWithPrelude(`
      const otherRealms = [];
      for (let i = 0; i < ${otherRealmCount}; i++)
        otherRealms.push({ value: await evaluateInNewRealm(${JSON.stringify(expression)}) });
      const script = await evaluateInNewRealm(${JSON.stringify(`async (otherRealm, collectOtherRealm) => {${script}}`)});
      const { promise, resolve } = Promise.withResolvers();
      const collect = otherRealm => {
        delete otherRealm.value;
        if (otherRealms.every(({ value }) => !value)) resolve(gcUntilRealmCountIsAtMost(${2 + laggingRealmCount}));
        return promise;
      };
      await Promise.all(otherRealms.map(otherRealm => script(otherRealm, () => collect(otherRealm))));`);
  const printedBeforeAndAfter = line => ({
    stdout: repeatLine(line, 2 * otherRealmCount),
    stderr: "",
    exitCode: 0,
  });

  it("realms with a pending HTMLRewriter handler are garbage collected", async () => {
    const inRealm = `new HTMLRewriter()
      .on("p", { element: () => new Promise(() => {}) })
      .transform(new Response("<p>text</p>")); 0`;
    expect(
      await runWithPrelude(`
        for (let i = 0; i < ${otherRealmCount}; i++) new ShadowRealm().evaluate(${JSON.stringify(inRealm)});
        await gcUntilRealmCountIsAtMost(${1 + laggingRealmCount});
        console.log("freed");`),
    ).toEqual({ stdout: "freed\n", stderr: "", exitCode: 0 });
  });

  it("unread S3 streams let the process exit", async () => {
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
        process.on("exit", () => console.log("exit"));`,
        { ...bunEnv, BUN_JSC_scribbleFreeCells: "1", HTTP_PROXY: undefined, http_proxy: undefined },
      ),
    ).toEqual({ stdout: "exit\n", stderr: "", exitCode: 0 });
  });

  it.each([
    ["resolves", `socket.end("1\\r\\nb\\r\\n0\\r\\n\\r\\n")`, "Uint8Array"],
    ["rejects", `socket.terminate()`, "Error"],
  ])(
    "Response.prototype.bytes %s with a value from its own realm on another realm's Response",
    async (_, finishRequest, type) => {
      expect(
        await runInThirdRealm(
          "fetch",
          `const sockets = [];
        const server = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: {
            data(socket) {
              sockets.push(socket);
              socket.write("HTTP/1.1 200 OK\\r\\nTransfer-Encoding: chunked\\r\\n\\r\\n1\\r\\na\\r\\n");
            },
          },
        });
        const read = () =>
          otherRealm
            .value("http://127.0.0.1:" + server.port)
            .then(response => ({ result: Response.prototype.bytes.call(response).catch(error => error) }));
        const reads = [await read(), await read()];
        const finishRequest = async () => {
          const socket = sockets.shift();
          ${finishRequest};
          console.log((await reads.shift().result) instanceof ${type});
        };
        await finishRequest();
        await collectOtherRealm();
        await finishRequest();
        server.stop(true);`,
        ),
      ).toEqual(printedBeforeAndAfter("true"));
    },
  );

  it("Response.prototype.bytes rejects with an error from its own realm when the request body fails", async () => {
    expect(
      await runInThirdRealm(
        "fetch",
        `const upstream = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: { open: socket => socket.write("HTTP/1.1 200 OK\\r\\nContent-Length: 1\\r\\n\\r\\n"), data() {} },
        });
        let onRead;
        const proxy = Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch(request) {
            otherRealm
              .value("http://127.0.0.1:" + upstream.port, { method: "POST", body: request.body })
              .then(response => onRead(Response.prototype.bytes.call(response).catch(error => error)));
            return new Promise(() => {});
          },
        });
        const read = async () => {
          const client = await Bun.connect({ hostname: "127.0.0.1", port: proxy.port, socket: { data() {} } });
          client.write("POST / HTTP/1.1\\r\\nHost: localhost\\r\\nContent-Length: 2\\r\\n\\r\\na");
          return new Promise(resolve => (onRead = result => resolve({ client, result })));
        };
        const reads = [await read(), await read()];
        const finishRequest = async () => {
          const { client, result } = reads.shift();
          client.terminate();
          console.log((await result) instanceof DOMException);
        };
        await finishRequest();
        await collectOtherRealm();
        await finishRequest();
        proxy.stop(true);
        upstream.stop(true);`,
      ),
    ).toEqual(printedBeforeAndAfter("true"));
  });

  it("fetch reads a request body stream in the realm of the stream", async () => {
    expect(
      await runInThirdRealm(
        "fetch",
        `const server = Bun.serve({ port: 0, fetch: async request => new Response(await request.text()) });
        const body = new ReadableStream({
          type: "direct",
          pull(controller) {
            controller.write(String(controller instanceof Object));
            controller.end();
          },
        });
        console.log(await (await otherRealm.value(server.url.href, { method: "POST", body })).text());
        server.stop(true);`,
      ),
    ).toEqual({ stdout: repeatLine("true", otherRealmCount), stderr: "", exitCode: 0 });
  });

  it("an S3 writer's end function rejects with an error from its own realm", async () => {
    expect(
      await runInThirdRealm(
        "Bun.S3Client",
        `const requests = [];
        let onRequest;
        const server = Bun.serve({
          port: 0,
          fetch: request =>
            request.url.endsWith("/own")
              ? new Response()
              : new Promise(resolve => onRequest(requests.push(resolve))),
        });
        const options = { endpoint: server.url.href, bucket: "bucket", accessKeyId: "id", secretAccessKey: "key" };
        const ownObject = new Bun.S3Client(options).file("own").writer();
        await ownObject.end();
        const upload = () =>
          new Promise(resolve => {
            const writer = new otherRealm.value(options).file("file").writer({ retry: 0 });
            ownObject.write.call(writer, "data");
            const result = ownObject.end.call(writer).catch(error => error);
            onRequest = () => resolve({ result });
          });
        const uploads = [await upload(), await upload()];
        const finishRequest = async () => {
          requests.shift()(new Response("", { status: 403 }));
          console.log((await uploads.shift().result) instanceof Error);
        };
        await finishRequest();
        await collectOtherRealm();
        await finishRequest();
        server.stop(true);`,
      ),
    ).toEqual(printedBeforeAndAfter("true"));
  });

  it("a failed S3 upload of a stream rejects with an error from the realm of its promise", async () => {
    const inRealm = `(endpoint, log) => {
      const partSize = 5 * 1024 * 1024;
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(partSize));
          controller.close();
        },
      });
      new Bun.S3Client({ endpoint, bucket: "bucket", accessKeyId: "id", secretAccessKey: "key" })
        .file("file")
        .write(new Response(stream), { partSize, queueSize: 1, retry: 0 })
        .catch(error => log(error instanceof Error));
    }`;
    expect(
      await runWithPrelude(`
        using server = Bun.serve({
          port: 0,
          async fetch(request) {
            await request.arrayBuffer();
            const { searchParams } = new URL(request.url);
            if (searchParams.has("uploads"))
              return new Response(
                "<InitiateMultipartUploadResult><UploadId>id</UploadId></InitiateMultipartUploadResult>",
              );
            if (searchParams.has("partNumber")) return new Response("", { headers: { ETag: '"tag"' } });
            return new Response("", { status: 403 });
          },
        });
        const upload = new ShadowRealm().evaluate(${JSON.stringify(inRealm)});
        console.log(await new Promise(resolve => upload(server.url.href, resolve)));`),
    ).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
  });

  it("Bun.Archive rejects with an error from the realm of its promise when reading an S3 file fails", async () => {
    const inRealm = `(endpoint, log) => {
      const s3 = new Bun.S3Client({ endpoint, bucket: "bucket", accessKeyId: "id", secretAccessKey: "key" });
      new Bun.Archive(s3.file("file")).files().catch(error => log(error instanceof Error));
    }`;
    expect(
      await runWithPrelude(`
        using server = Bun.serve({ port: 0, fetch: () => new Response("", { status: 403 }) });
        const read = new ShadowRealm().evaluate(${JSON.stringify(inRealm)});
        console.log(await new Promise(resolve => read(server.url.href, resolve)));`),
    ).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
  });

  it("RedisClient creates replies in the realm of its class", async () => {
    expect(
      await runInThirdRealm(
        "Bun.RedisClient",
        `const server = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: {
            data: (socket, data) => socket.write(data.includes("HELLO") ? "%1\\r\\n+proto\\r\\n:3\\r\\n" : "*0\\r\\n"),
          },
        });
        const client = Reflect.construct(otherRealm.value, ["redis://127.0.0.1:" + server.port], Bun.RedisClient);
        await client.connect();
        console.log((await client.keys("*")) instanceof Array);
        await collectOtherRealm();
        console.log((await client.keys("*")) instanceof Array);
        client.close();
        server.stop(true);`,
      ),
    ).toEqual(printedBeforeAndAfter("true"));
  });

  it("Bun.serve creates messages in the realm of the ServerWebSocket", async () => {
    expect(
      await runInThirdRealm(
        "Bun.serve({ port: 0, fetch() {} })",
        `let onMessage;
        const options = {
          port: 0,
          fetch: (request, server) => void server.upgrade(request),
          websocket: { message: (ws, message) => onMessage(message) },
        };
        const server = Bun.serve(options);
        otherRealm.value.reload.call(server, options);
        otherRealm.value.stop(true);
        const receive = () =>
          new Promise(resolve => {
            const client = new WebSocket(server.url);
            client.onopen = () => client.send(new Uint8Array(1));
            onMessage = resolve;
          });
        console.log((await receive()) instanceof Uint8Array);
        await collectOtherRealm();
        console.log((await receive()) instanceof Uint8Array);
        server.stop(true);`,
      ),
    ).toEqual(printedBeforeAndAfter("true"));
  });

  // Windows has no termios, which `localFlags` sets.
  it.skipIf(isWindows)("Terminal creates data in the realm of its class", async () => {
    expect(
      await runInThirdRealm(
        "Bun.Terminal",
        `let onData;
        const terminal = Reflect.construct(otherRealm.value, [{ data: (terminal, data) => onData(data) }], Bun.Terminal);
        terminal.localFlags |= 0x8; // ECHO
        const echo = () =>
          new Promise(resolve => {
            onData = resolve;
            terminal.write("x");
          });
        console.log((await echo()) instanceof Uint8Array);
        await collectOtherRealm();
        console.log((await echo()) instanceof Uint8Array);
        terminal.close();`,
      ),
    ).toEqual(printedBeforeAndAfter("true"));
  });

  it("node:sqlite creates the arguments of user-defined functions in the realm of the database", async () => {
    expect(
      await runInThirdRealm(
        "process.getBuiltinModule('node:sqlite').DatabaseSync.prototype",
        `const db = new (process.getBuiltinModule("node:sqlite").DatabaseSync)(":memory:");
        otherRealm.value.function.call(db, "scalar", blob => String(blob instanceof Uint8Array));
        otherRealm.value.aggregate.call(db, "aggregate", {
          start: "",
          step: (result, blob) => String(blob instanceof Uint8Array),
        });
        const query = db.prepare("SELECT scalar(x'01') || ' ' || aggregate(x'01') AS result");
        console.log(query.get().result);
        await collectOtherRealm();
        console.log(query.get().result);`,
      ),
    ).toEqual(printedBeforeAndAfter("true true"));
  });

  it("a fetch handler on another realm's server sees the AsyncLocalStorage store active at reload()", async () => {
    expect(
      await runInThirdRealm(
        "Bun.serve({ port: 0, fetch() {} })",
        `const storage = new (process.getBuiltinModule("node:async_hooks").AsyncLocalStorage)();
        const ownObject = Bun.serve({ port: 0, fetch() {} });
        storage.run("store", () => ownObject.reload.call(otherRealm.value, { fetch: () => new Response(storage.getStore()) }));
        console.log(await (await fetch(otherRealm.value.url)).text());
        ownObject.stop(true);
        otherRealm.value.stop(true);`,
      ),
    ).toEqual({ stdout: repeatLine("store", otherRealmCount), stderr: "", exitCode: 0 });
  });

  it.each([
    ["node:fs", `stat(".", callback)`],
    ["node:crypto", `generatePrime(16, callback)`],
  ])(
    "a %s callback inside a ShadowRealm sees the AsyncLocalStorage store active at the call",
    async (specifier, call) => {
      const inRealm = `log => {
      const storage = new (process.getBuiltinModule("node:async_hooks").AsyncLocalStorage)();
      const callback = () => log(storage.getStore());
      storage.run("store", () => process.getBuiltinModule("${specifier}").${call});
    }`;
      expect(await run(`new ShadowRealm().evaluate(${JSON.stringify(inRealm)})(console.log);`)).toEqual({
        stdout: "store\n",
        stderr: "",
        exitCode: 0,
      });
    },
  );

  it.skipIf(isWindows)(
    "data() of a Terminal subclass declared in a ShadowRealm sees the AsyncLocalStorage store",
    async () => {
      expect(
        await runWithPrelude(`
        const subclass = await evaluateInNewRealm("Base => class extends Base {}");
        const storage = new (require("node:async_hooks").AsyncLocalStorage)();
        const { promise, resolve } = Promise.withResolvers();
        const options = { data: () => resolve(storage.getStore()) };
        const terminal = storage.run("store", () => new (subclass(Bun.Terminal))(options));
        terminal.localFlags |= 0x8; // ECHO
        terminal.write("x");
        console.log(await promise);
        terminal.close();`),
      ).toEqual({ stdout: "store\n", stderr: "", exitCode: 0 });
    },
  );

  it.each([
    [
      "RedisClient",
      `new (subclass(Bun.RedisClient))("redis://" + closed, { autoReconnect: false }).connect().catch(report);`,
    ],
    [
      "DatabaseSync",
      `const database = new (subclass(process.getBuiltinModule("node:sqlite").DatabaseSync))(":memory:");
      database.function("report", bytes => report(bytes) ?? null);
      database.prepare("select report(x'00')").get();`,
    ],
  ])("a %s subclass declared in a node:vm context creates values in the realm of its base class", async (_, body) => {
    const inRealm = `(closed, log) => {
      const subclass = process.getBuiltinModule("node:vm").runInNewContext("Base => class extends Base {}");
      const report = value => log(value instanceof Object);
      ${body}
    }`;
    expect(
      await runWithPrelude(`
        const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
        const closed = "127.0.0.1:" + server.port;
        server.stop(true);
        new ShadowRealm().evaluate(${JSON.stringify(inRealm)})(closed, console.log);`),
    ).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
  });

  // It relies on Linux taking a small message whole or not at all.
  it.skipIf(!isLinux)(
    "a process.send callback sees its AsyncLocalStorage store when another realm's process.send flushes the queue",
    async () => {
      const inChild = `
      const fs = require("node:fs");
      const storage = new (require("node:async_hooks").AsyncLocalStorage)();
      const sendFromShadowRealm = new ShadowRealm().evaluate("() => void process.send(0)");
      for (let i = 0; i < 1000; i++) process.send(0);
      storage.run("store", () => process.send(0, () => process.exit(console.log(storage.getStore()))));
      fs.writeSync(1, "full\\n");
      fs.readSync(0, Buffer.alloc(1));
      sendFromShadowRealm();`;
      expect(
        await runWithPrelude(`
        const child = Bun.spawn({
          cmd: [process.execPath, "-e", ${JSON.stringify(inChild)}],
          stdio: ["pipe", "pipe", "inherit", "pipe"],
          env: { ...process.env, NODE_CHANNEL_FD: "3", NODE_CHANNEL_SERIALIZATION_MODE: "json" },
        });
        let isDrained = false;
        for await (const chunk of child.stdout) {
          process.stdout.write(chunk);
          if (isDrained) continue;
          isDrained = true;
          require("node:fs").readSync(child.stdio[3], Buffer.alloc(1024 * 1024));
          child.stdin.write("x");
          child.stdin.end();
        }`),
      ).toEqual({ stdout: "full\nstore\n", stderr: "", exitCode: 0 });
    },
  );

  it("handlers of a RedisClient subclass declared in a ShadowRealm run in the graph that set them", async () => {
    expect(
      await runWithPrelude(`
        const subclass = await evaluateInNewRealm("Base => class extends Base {}");
        using server = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: { data: socket => socket.write("%1\\r\\n+proto\\r\\n:3\\r\\n") },
        });
        const client = new (subclass(Bun.RedisClient))("redis://127.0.0.1:" + server.port);
        const graph = new Bun.ModuleGraph();
        graph.run(() => {
          client.onclose = () => console.log("onclose", Bun.ModuleGraph.current === graph);
          client.onconnect = () => {
            console.log("onconnect", Bun.ModuleGraph.current === graph);
            client.close();
          };
        });
        await client.connect();`),
    ).toEqual({ stdout: "onconnect true\nonclose true\n", stderr: "", exitCode: 0 });
  });

  it("a ShadowRealm's APIs called from the main realm create their results in the ShadowRealm", async () => {
    using dir = tempDir("shadow-realm-results", { "module.mjs": "export default [];" });
    const table = {
      "SQL (postgres)": ["Error", `new realm.Bun.SQL("postgres://user@" + closed).unsafe("").catch(resolve)`],
      "SQL (mysql)": ["Error", `new realm.Bun.SQL("mysql://user@" + closed).unsafe("").catch(resolve)`],
      "fs.watch": [
        "Uint8Array",
        // macOS starts watching after `fs.watch()` returns, and can miss a write before that.
        `const writes = setInterval(() => fs.writeFileSync(dir + "/file", "data"), 20);
        fs.watch(dir, { encoding: "buffer" }, (event, name) => {
          clearInterval(writes);
          resolve(name);
        }).unref();`,
      ],
      "fs.watchFile": ["Object", `fs.watchFile(dir + "/missing", { interval: 1 }, resolve).unref()`],
      "Bun.cron": [
        "Object",
        `const { jest } = require("bun:test");
        jest.useFakeTimers();
        realm.Bun.cron("* * * * *", function () {
          resolve(this.stop());
        });
        jest.advanceTimersByTime(60_000);
        jest.useRealTimers();`,
      ],
      "crypto.randomBytes": ["Uint8Array", `builtin("node:crypto").randomBytes(1, (error, bytes) => resolve(bytes))`],
      "Bun.dns.lookup": ["Array", `resolve(realm.Bun.dns.lookup("localhost", { backend: "libc" }))`],
      "dns.lookup": ["Array", `builtin("node:dns").lookup("localhost", { all: true }, (error, all) => resolve(all))`],
      "Bun.$": ["Uint8Array", "realm.Bun.$`echo`.quiet().then(output => resolve(output.stdout))"],
      "Bun.spawn": ["Object", `realm.Bun.spawn([process.execPath, "-e", "process.send({})"], { ipc: resolve })`],
      "Bun.udpSocket": [
        "Uint8Array",
        `realm.Bun.udpSocket({ hostname: "127.0.0.1", socket: { data: (socket, data) => resolve(data) } }).then(socket => {
          socket.unref();
          socket.send("data", socket.port, "127.0.0.1");
        })`,
      ],
      "Bun.build": ["Object", `resolve(realm.Bun.build({ entrypoints: [dir + "/module.mjs"] }))`],
      "import()": [
        "Array",
        `realm.eval("path => import(path)")(dir + "/module.mjs").then(module => resolve(module.default))`,
      ],
    };
    const rows = Object.entries(table).map(
      ([name, [type, start]]) =>
        `console.log(${JSON.stringify(name)}, (await new Promise(resolve => { ${start} })) instanceof realm.${type});`,
    );
    expect(
      await runWithPrelude(`
        const realm = await evaluateInNewRealm("globalThis");
        const builtin = realm.process.getBuiltinModule;
        const fs = builtin("node:fs");
        const dir = ${JSON.stringify(String(dir))};
        const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
        const closed = "127.0.0.1:" + listener.port;
        listener.stop(true);
        const keepAlive = setInterval(() => {}, 1000);
        ${rows.join("\n")}
        clearInterval(keepAlive);`),
    ).toEqual({
      stdout: Object.keys(table)
        .map(name => name + " true\n")
        .join(""),
      stderr: "",
      exitCode: 0,
    });
  });
});
