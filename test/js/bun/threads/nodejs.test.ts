import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir, tls } from "harness";

// `race(fn)` runs `fn(id)` on three threads and the main one, which start together, and resolves to what each returned.
const prelude = `
  const assert = require("node:assert");
  async function race(fn) {
    const gate = { waiting: 4 };
    const run = id => {
      if (Atomics.sub(gate, "waiting", 1) === 1) Atomics.notify(gate, "waiting");
      for (let waiting; (waiting = Atomics.load(gate, "waiting")) !== 0; ) Atomics.wait(gate, "waiting", waiting);
      return fn(id);
    };
    const threads = [1, 2, 3].map(id => new Thread(run, id));
    return Promise.all([run(0), ...threads.map(thread => thread.asyncJoin())]);
  }
`;

async function run(source: string, stdin = "") {
  using dir = tempDir("threads-nodejs", { "main.js": `${prelude}\n(async () => {${source}})();` });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.js"],
    env: { ...bunEnv, BUN_JSC_useJSThreads: "1" },
    cwd: String(dir),
    stdin: Buffer.from(stdin),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

function passes(name: string, source: string, stdin?: string) {
  test.concurrent(name, async () => {
    expect(await run(`${source}\nconsole.log("done");`, stdin)).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
  });
}

describe("process.nextTick", () => {
  passes(
    "runs on the thread that queued it, in Node's order, before join() returns",
    `const order = [];
     process.nextTick(() => order.push("main"));
     new Thread(() => {
       const thread = Thread.current;
       const log = (...words) => order.push(Thread.current === thread ? words.join("") : "wrong thread");
       Promise.resolve().then(() => {
         process.nextTick(log, "tick of microtask");
         queueMicrotask(() => log("second microtask"));
         log("microtask");
       });
       process.nextTick(() => process.nextTick(log, 1, 2, 3, 4, 5));
       process.nextTick(log, "tick");
       assert.throws(() => process.nextTick(1), { code: "ERR_INVALID_ARG_TYPE" });
     }).join();
     assert.deepStrictEqual(order, ["tick", "12345", "microtask", "second microtask", "tick of microtask"]);
     await new Promise(setImmediate);
     assert.strictEqual(order.at(-1), "main");`,
  );

  passes(
    "loses no tick when every thread is the first to use it",
    `await race(async () => {
       const thread = Thread.current;
       let next = 0;
       for (let round = 0; round < 20; round++) {
         for (let i = 0; i < 200; i++) process.nextTick(n => assert(n === next++ && Thread.current === thread), round * 200 + i);
         await new Promise(process.nextTick);
       }
       assert.strictEqual(next, 4000);
     });`,
  );

  passes(
    "runs between the timers of a thread",
    `const order = [];
     new Thread(() => {
       for (const n of [1, 2]) setImmediate(() => { order.push(n); process.nextTick(() => order.push(-n)); });
     }).join();
     assert.deepStrictEqual(order, [1, -1, 2, -2]);`,
  );

  passes(
    "gives each tick an id of its own",
    `const ids = new Set();
     const callback = () => {};
     const hook = require("node:async_hooks").createHook({ init: (id, type, _, tick) => tick.callback === callback && ids.add(id) }).enable();
     await race(() => { for (let i = 0; i < 500; i++) process.nextTick(callback); });
     hook.disable();
     assert.strictEqual(ids.size, 2000);`,
  );
});

describe("AsyncLocalStorage", () => {
  passes(
    "each thread has its own current store",
    `const storage = new (require("node:async_hooks").AsyncLocalStorage)();
     await race(async id => {
       for (let i = 0; i < 5000; i++) storage.run(id, () => assert.strictEqual(storage.getStore(), id));
       await storage.run(id, async () => {
         for (const later of [queueMicrotask, process.nextTick, setImmediate, setTimeout]) {
           assert.strictEqual(await new Promise(resolve => later(() => resolve(storage.getStore()))), id);
           assert.strictEqual(storage.getStore(), id);
         }
       });
       assert.strictEqual(storage.getStore(), undefined);
     });`,
  );

  passes(
    "a reaction keeps its store on the thread that settles the promise",
    `const storage = new (require("node:async_hooks").AsyncLocalStorage)();
     const { promise, resolve } = Promise.withResolvers();
     const seen = [];
     const look = () => seen.push([storage.getStore(), Thread.current.id]);
     storage.run("then", () => promise.then(look));
     storage.run("await", async () => { await promise; look(); process.nextTick(look); });
     const thread = new Thread(() => storage.run("settler", () => { resolve(); queueMicrotask(look); }));
     thread.join();
     assert.deepStrictEqual(seen, ["then", "await", "settler", "await"].map(store => [store, thread.id]));`,
  );

  passes(
    "a thread starts in the store of its creator and leaves nothing behind",
    `const { AsyncLocalStorage } = require("node:async_hooks");
     const storage = new AsyncLocalStorage();
     const snapshot = storage.run("creator", () => {
       const result = new Thread(() => {
         assert.strictEqual(storage.getStore(), "creator");
         storage.enterWith("thread");
         return AsyncLocalStorage.snapshot();
       }).join();
       assert.strictEqual(storage.getStore(), "creator");
       return result;
     });
     assert.strictEqual(snapshot(() => storage.getStore()), "thread");
     for (let i = 0; i < 4; i++) assert.strictEqual(new Thread(() => storage.getStore()).join(), undefined);`,
  );
});

describe("standard streams", () => {
  test.concurrent.each(["stdout", "stderr"] as const)("no write to %s is lost or torn", async name => {
    const result = await run(`
      await race(async id => {
        const stream = process.${name};
        const console = new (require("node:console").Console)(stream);
        for (let i = 0; i < 4; i++) stream.write(Buffer.alloc(300_000, String(id)) + "\\n");
        for (let i = 0; i < 200; i++) console.log("%d:%d", id, i);
        await new Promise(resolve => stream.write(Buffer.from(id + ":end\\n"), resolve));
      });
      assert.strictEqual(process.${name}.listenerCount("error"), 0);`);
    expect(result[name === "stdout" ? "stderr" : "stdout"]).toBe("");
    const lines = result[name].split("\n");
    for (const id of "0123") {
      const long = Buffer.alloc(300_000, id).toString();
      expect(lines.filter(line => line[0] === id).map(line => (line === long ? "long" : line.slice(0, 20)))).toEqual([
        ...Array(4).fill("long"),
        ...Array.from({ length: 200 }, (_, i) => `${id}:${i}`),
        `${id}:end`,
      ]);
    }
    expect(result.exitCode).toBe(0);
  });

  test.concurrent("stdout outlives the thread that made it", async () => {
    expect(
      await run(`
        new Thread(() => { require("node:stream").Readable.from(["a", "b"]).pipe(process.stdout); }).join();
        process.stdout.write("c");`),
    ).toEqual({ stdout: "abc", stderr: "", exitCode: 0 });
  });

  passes(
    "a thread that only looks at stdin does not take it",
    `new Thread(() => process.stdin.isTTY).join();
     assert.strictEqual(await require("node:stream/consumers").text(process.stdin), "input");`,
    "input",
  );

  passes(
    "a thread reads stdin",
    `process.stdin.isTTY;
     await new Promise(setImmediate);
     assert.strictEqual(await new Thread(() => require("node:stream/consumers").text(process.stdin)).asyncJoin(), "input");`,
    "input",
  );
});

describe("threads that share nothing but a module", () => {
  for (const protocol of ["http", "https"]) {
    passes(
      `node:${protocol} servers and the global agent`,
      `const http = require("node:${protocol}");
       const tls = ${JSON.stringify(protocol === "https" ? tls : {})};
       const ports = [];
       async function serve(id) {
         const server = http.createServer(tls, (req, res) => {
           res.sendDate = id % 2 === 0;
           res.setHeader("X-Server-" + id, req.headers["x-list"]);
           res.setHeader("Set-Cookie", ["a=" + id, "b=" + id]);
           req.pipe(res);
         });
         server.keepAliveTimeout = (id + 1) * 100_000;
         await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
         ports[id] = server.address().port;
         return server;
       }
       async function ask(id, body) {
         const res = await new Promise((resolve, reject) => {
           const options = { host: "127.0.0.1", port: ports[id], ca: tls.cert, method: "POST", headers: { "X-List": ["a", body] } };
           http.request(options, resolve).on("error", reject).end(body);
         });
         const { date, ...headers } = res.headers;
         assert.strictEqual(date !== undefined, id % 2 === 0);
         assert.deepStrictEqual(headers, {
           ["x-server-" + id]: "a, " + body,
           "set-cookie": ["a=" + id, "b=" + id],
           "connection": "keep-alive",
           "keep-alive": "timeout=" + (id + 1) * 100,
           "transfer-encoding": "chunked",
         });
         assert.strictEqual(await require("node:stream/consumers").text(res), body);
         return res.req.reusedSocket;
       }
       const shared = await serve(4);
       await race(async id => {
         const server = await serve(id);
         for (let i = 0; i < 10; i++) {
           for (const target of [id, 4]) assert.strictEqual(await ask(target, id + ":" + i), i > 0);
         }
         server.close();
       });
       shared.close();`,
    );
  }

  passes(
    "node:zlib",
    `const zlib = require("node:zlib");
     const input = Buffer.from(Array.from({ length: 200 }, (_, i) => i * i).join());
     const compress = id => [
       zlib.gzipSync(input, { level: id * 3 }),
       zlib.brotliCompressSync(input, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: id } }),
       zlib.zstdCompressSync(input, { params: { [zlib.constants.ZSTD_c_checksumFlag]: id & 1 } }),
     ];
     const expected = [0, 1, 2, 3].map(compress);
     await race(async id => {
       for (let i = 0; i < 50; i++) assert.deepStrictEqual(compress(id), expected[id]);
       assert.deepStrictEqual(await require("node:util").promisify(zlib.gunzip)(expected[id][0]), input);
     });`,
  );

  passes(
    "node:util, node:path, node:url and node:readline",
    `const util = require("node:util"), path = require("node:path"), url = require("node:url"), readline = require("node:readline");
     const { PassThrough } = require("node:stream");
     await race(async id => {
       const word = Buffer.alloc(id + 1, "x").toString();
       for (let i = 0; i < 100; i++) {
         assert.strictEqual(util.styleText("bgWhiteBright", word, { validateStream: false }), "\\x1b[107m" + word + "\\x1b[49m");
         assert.strictEqual(util.stripVTControlCharacters("\\x1b[107m" + word + "\\x1b[49m"), word);
         assert.strictEqual(util.inspect(new Set([word + "\\n"])), "Set(1) { '" + word + "\\\\n' }");
         assert.strictEqual(url.format({ protocol: "http:", host: "h", auth: "\\u00ff" + id }), "http://%C3%BF" + id + "@h");
         assert(path.matchesGlob("a." + word, "*." + word));
       }
       const input = new PassThrough().end(Buffer.alloc(2000 * (id + 2), word + "\\n"));
       assert.deepStrictEqual(await Array.fromAsync(readline.createInterface({ input })), Array(2000).fill(word));
     });`,
  );

  passes(
    "node:fs streams and file handles",
    `const fs = require("node:fs");
     const { pipeline } = require("node:stream/promises");
     await race(async id => {
       await pipeline([id + "a", id + "b"], fs.createWriteStream(id + ".txt"));
       const handle = await fs.promises.open(id + ".txt");
       assert.strictEqual(await require("node:stream/consumers").text(handle.createReadStream()), id + "a" + id + "b");
     });`,
  );

  passes(
    "node:diagnostics_channel",
    `const dc = require("node:diagnostics_channel");
     const channels = await race(id => {
       const made = Array.from({ length: 200 }, (_, i) => dc.channel("name" + i));
       let heard = 0;
       const listener = message => message === id && heard++;
       for (let i = 0; i < 200; i++) {
         dc.subscribe("shared", listener);
         dc.channel("shared").publish(id);
         assert(dc.unsubscribe("shared", listener));
       }
       assert.strictEqual(heard, 200);
       return made;
     });
     assert.strictEqual(new Set(channels.flat()).size, 200);
     assert(!dc.hasSubscribers("shared"));`,
  );

  passes(
    "node:domain",
    `const domain = require("node:domain");
     await race(() => {
       const own = domain.create();
       for (let i = 0; i < 500; i++) assert(own.run(() => domain.active === own && process.domain === own));
       assert.strictEqual(domain.active, null);
     });`,
  );

  passes(
    "the default resolver of node:dns",
    `const dns = require("node:dns");
     await race(id => {
       for (let i = 0; i < 20; i++) {
         dns.setServers(["127.0.0." + (id + 1)]);
         assert.deepStrictEqual(dns.getServers(), ["127.0.0." + (id + 1)]);
       }
     });`,
  );
});
