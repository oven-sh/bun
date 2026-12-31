// `nodejs-fixture.cjs <name>` runs one case of nodejs.test.ts. Each requires its own modules, so that threads race to load them.
const assert = require("node:assert");

// Runs `fn(id)` on three threads and the main one, which start together, and resolves to what each returned.
function race(fn) {
  const gate = { waiting: 4 };
  const run = id => {
    if (Atomics.sub(gate, "waiting", 1) === 1) Atomics.notify(gate, "waiting");
    for (let waiting; (waiting = Atomics.load(gate, "waiting")) !== 0;) Atomics.wait(gate, "waiting", waiting);
    return fn(id);
  };
  const threads = [1, 2, 3].map(id => new Thread(run, id));
  return Promise.all([run(0), ...threads.map(thread => thread.asyncJoin())]);
}

async function pollUntil(isTrue) {
  for (const deadline = Date.now() + 20_000; !isTrue(); await Bun.sleep(1))
    assert(Date.now() < deadline, String(isTrue));
}

// Bun.connect() answers these itself. resolve-dns.test.ts has the same cases with names that go to mDNSResponder.
const hostnames = [..."abcd"].map(label => `${label}.localhost`);
const tryConnecting = async (hostname, port) => (await Bun.connect({ hostname, port, socket: { data() {} } })).end();

function collectWarnings() {
  const codes = [];
  process.removeAllListeners("warning").on("warning", ({ code }) => codes.push(code));
  return codes;
}

/** The thread ends without waiting for the promise of `fn`. */
const leftByThread = async fn => (await new Thread(() => [fn()]).asyncJoin())[0];

async function uncaughtErrorOf(start) {
  const errors = [];
  const names = ["uncaughtException", "unhandledRejection"];
  for (const name of names) process.on(name, error => errors.push(error));
  start();
  await pollUntil(() => errors.length > 0).finally(() => names.forEach(name => process.removeAllListeners(name)));
  assert.strictEqual(errors.length, 1);
  return errors[0];
}

// The thread has ended with the pipe stalled. `drain()` lets it go on.
function leaveBehindSlowSink(open) {
  const later = new AbortController();
  const { signal } = later;
  const write = (_, __, done) => (signal.aborted ? done() : signal.addEventListener("abort", () => done()));
  return new Thread(async () => {
    const source = await open();
    const sink = source.pipe(new (require("node:stream").Writable)({ write }));
    const socket = source.socket ?? source;
    await pollUntil(() => sink.writableNeedDrain && socket.readableLength >= socket.readableHighWaterMark);
    return { source, sink, drain: () => later.abort() };
  }).asyncJoin();
}

function refusesOtherThreads(...calls) {
  new Thread(() => {
    for (const call of calls) assert.throws(call, ConcurrentAccessError);
  }).join();
}

const listenerCounts = emitter => emitter.eventNames().map(name => [name, emitter.listenerCount(name)]);

function adaptersThatRead(input) {
  const { Duplex, Readable } = require("node:stream");
  return [
    () => Readable.toWeb(input),
    () => Duplex.from({ readable: input }),
    () => require("node:readline").createInterface({ input }),
    () => require("node:readline").createInterface({ input, terminal: true }),
    () => require("node:readline/promises").createInterface({ input }),
  ];
}

/** The main thread aborts after another has first read `aborted` as false, and before that one goes on. */
function signalThatAbortsBehindCheck() {
  const controller = new AbortController();
  const asked = Promise.withResolvers();
  const gate = { isOpen: false };
  asked.promise.then(() => {
    controller.abort();
    setImmediate(() => (Atomics.store(gate, "isOpen", true), Atomics.notify(gate, "isOpen")));
  });
  return Object.defineProperty(controller.signal, "aborted", {
    get() {
      if (Thread.current.id === 0 || gate.isOpen) return gate.isOpen;
      asked.resolve();
      Atomics.wait(gate, "isOpen", false);
      return false;
    },
  });
}

// Settles once the caller is back in its event loop, and so has awaited it.
const fromThread = (value, how = "resolve") => {
  const settlers = Promise.withResolvers();
  setImmediate(() => new Thread(() => settlers[how](value)));
  return settlers.promise;
};
async function* yieldOnThreads(error) {
  for (const value of "abc") yield await fromThread(value);
  await fromThread(error, error ? "reject" : "resolve");
}

const refusedContext = { name: "ConcurrentAccessError", message: "This SecureContext belongs to another thread" };
const text = stream => require("node:stream/consumers").text(stream);
const listen = server => new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));

async function writeFromEveryThread(getStream, print) {
  await race(async id => {
    const stream = getStream();
    const console = new (require("node:console").Console)(stream);
    const long = Buffer.alloc(300_000, String(id)).toString();
    for (let i = 0; i < 2; i++) {
      stream.write(long + "\n");
      print(long);
    }
    for (let i = 0; i < 200; i++) console.log("%d:%d", id, i);
    await new Promise(resolve => stream.write(Buffer.from(id + ":end\n"), resolve));
  });
  assert.strictEqual(getStream().listenerCount("error"), 0);
}

async function serveAndAskFromEveryThread(http, tls) {
  const ports = [0, 0, 0, 0, 0];
  async function serve(id) {
    const server = http.createServer(tls, (req, res) => {
      res.sendDate = id % 2 === 0;
      res.setHeader("X-Server-" + id, req.headers["x-list"]);
      res.setHeader("Set-Cookie", ["a=" + id, "b=" + id]);
      req.pipe(res);
    });
    server.keepAliveTimeout = (id + 1) * 100_000;
    ports[id] = await listen(server);
    return server;
  }
  async function ask(id, body) {
    const res = await new Promise((resolve, reject) => {
      const headers = { "X-List": ["a", body] };
      const options = { host: "127.0.0.1", port: ports[id], ca: tls.cert, method: "POST", headers };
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
    assert.strictEqual(await text(res), body);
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
  shared.close();
}

// Takes the first chunk, and leaves a read pending.
async function readOn(stream) {
  const keepAlive = setInterval(() => {}, 1e6);
  const chunks = stream[Symbol.asyncIterator]();
  assert.strictEqual(Buffer.from((await chunks.next()).value).toString(), "x");
  chunks.next();
  clearInterval(keepAlive);
}

const cases = {
  async "threads that are the first to read console.Console get one class"() {
    assert.strictEqual(new Set(await race(() => console.Console)).size, 1);
  },

  async "the first read of a stream of console keeps what another thread has done to it meanwhile"() {
    const whileItIsRead = change => ({ get: () => (new Thread(change).join(), "made"), configurable: true });
    Object.defineProperties(process, {
      stdout: whileItIsRead(() => (console._stdout = "stored")),
      stderr: whileItIsRead(() => delete console._stderr),
    });
    assert(console._stdout && console._stderr);
    assert.deepStrictEqual([console._stdout, console._stderr], ["stored", undefined]);
  },

  async "of the threads that call listen() on one server, one listens"() {
    const tls = JSON.parse(process.env.TLS_OPTIONS);
    const modules = [
      require("node:net"),
      require("node:tls"),
      require("node:http"),
      require("node:https"),
      require("node:http2"),
    ];
    const attempt = (server, options) => {
      try {
        server.listen(options);
        return "listens";
      } catch (error) {
        return error.code;
      }
    };
    const close = server => new Promise(resolve => server.close(resolve));
    const address = { host: "127.0.0.1", port: 0 };
    for (const module of modules) {
      const isSecure = module === require("node:tls") || module === require("node:https");
      const server = module.createServer(isSecure ? tls : {});
      // The other thread comes while this one is inside listen(), and has no socket yet.
      let other;
      const options = {
        host: "127.0.0.1",
        get port() {
          other ??= new Thread(() => {
            const outcome = attempt(server, address);
            if (outcome === "listens") server.close();
            return outcome;
          }).join();
          return 0;
        },
      };
      assert.deepStrictEqual([attempt(server, options), other], ["listens", "ERR_SERVER_ALREADY_LISTEN"]);
      await close(server);
      assert.strictEqual(attempt(server, { port: -1 }), "ERR_SOCKET_BAD_PORT");
      // Its SecureContext keeps it to this thread.
      if (isSecure) continue;

      const gate = { waiting: 4 };
      const outcomes = await race(async () => {
        const outcome = attempt(server, address);
        if (Atomics.sub(gate, "waiting", 1) === 1) Atomics.notify(gate, "waiting");
        for (let waiting; (waiting = Atomics.load(gate, "waiting")) !== 0;) Atomics.wait(gate, "waiting", waiting);
        if (outcome === "listens") await close(server);
        return outcome;
      });
      assert.deepStrictEqual(outcomes.sort(), [...Array(3).fill("ERR_SERVER_ALREADY_LISTEN"), "listens"]);
    }
  },

  async "a tick runs on the thread that queued it, in Node's order, before join() returns"() {
    const order = [];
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
    assert.strictEqual(order.at(-1), "main");
  },

  async "no tick is lost when every thread is the first to queue one"() {
    await race(async () => {
      const thread = Thread.current;
      let next = 0;
      const tick = n => assert(n === next++ && Thread.current === thread);
      for (let round = 0; round < 20; round++) {
        for (let i = 0; i < 200; i++) process.nextTick(tick, round * 200 + i);
        await new Promise(process.nextTick);
      }
      assert.strictEqual(next, 4000);
    });
  },

  async "ticks run between the timers of a thread"() {
    const order = [];
    new Thread(() => {
      for (const n of [1, 2]) {
        setImmediate(() => {
          order.push(n);
          process.nextTick(() => order.push(-n));
        });
      }
    }).join();
    assert.deepStrictEqual(order, [1, -1, 2, -2]);
  },

  async "the ticks behind one that throws still run"() {
    const order = [];
    const { promise, resolve } = Promise.withResolvers();
    process.once("uncaughtException", resolve);
    await new Thread(() => {
      process.nextTick(() => {
        throw new Error("of a tick");
      });
      process.nextTick(() => order.push("behind"));
    }).asyncJoin();
    assert.deepStrictEqual([(await promise).message, ...order], ["of a tick", "behind"]);
  },

  async "an init hook sees the ticks of every thread, each with an id of its own"() {
    const { createHook } = require("node:async_hooks");
    const ids = new Set();
    const callback = () => {};
    const hook = createHook({ init: (id, type, trigger, tick) => tick.callback === callback && ids.add(id) }).enable();
    await race(() => {
      const other = createHook({ init() {} });
      for (let i = 0; i < 500; i++) {
        other.enable();
        process.nextTick(callback);
        other.disable();
      }
    });
    hook.disable();
    assert.strictEqual(ids.size, 2000);
  },

  async "each thread has its own current store"() {
    const storage = new (require("node:async_hooks").AsyncLocalStorage)();
    await race(async id => {
      for (let i = 0; i < 5000; i++) storage.run(id, () => assert.strictEqual(storage.getStore(), id));
      await storage.run(id, async () => {
        const stat = callback => require("node:fs").stat(".", callback);
        for (const later of [queueMicrotask, process.nextTick, setImmediate, setTimeout, stat]) {
          assert.strictEqual(await new Promise(resolve => later(() => resolve(storage.getStore()))), id);
          assert.strictEqual(storage.getStore(), id);
        }
      });
      assert.strictEqual(storage.getStore(), undefined);
    });
  },

  async "a reaction keeps its store on the thread that settles the promise"() {
    const storage = new (require("node:async_hooks").AsyncLocalStorage)();
    const { promise, resolve } = Promise.withResolvers();
    const seen = [];
    const look = () => seen.push([storage.getStore(), Thread.current.id]);
    new Thread(() => {
      storage.run("then", () => promise.then(look));
      storage.run("await", async () => {
        assert.strictEqual(storage.getStore(), "await");
        await promise;
        assert.strictEqual(storage.getStore(), "await");
        look();
        process.nextTick(look);
      });
    }).join();
    const thread = new Thread(() =>
      storage.run("settler", () => {
        resolve();
        queueMicrotask(look);
      }),
    );
    thread.join();
    assert.deepStrictEqual(
      seen,
      ["then", "await", "settler", "await"].map(store => [store, thread.id]),
    );
  },

  async "a thread starts in the store of its creator and leaves nothing behind"() {
    const { AsyncLocalStorage } = require("node:async_hooks");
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
    assert.strictEqual(
      snapshot(() => storage.getStore()),
      "thread",
    );
    for (let i = 0; i < 4; i++) assert.strictEqual(new Thread(() => storage.getStore()).join(), undefined);
  },

  async "asyncJoin, asyncHold and waitAsync keep the store of their caller"() {
    const storage = new (require("node:async_hooks").AsyncLocalStorage)();
    const lock = new Lock();
    await race(id =>
      storage.run(id, async () => {
        const flag = { value: 0 };
        const { value: notified } = Atomics.waitAsync(flag, "value", 0);
        const notifier = storage.run("other", () => new Thread(() => Atomics.notify(flag, "value")));
        for (const promise of [notified, notifier.asyncJoin()]) {
          await promise;
          assert.strictEqual(storage.getStore(), id);
        }
        for (let i = 0; i < 20; i++) assert.strictEqual(await lock.asyncHold(() => storage.getStore()), id);
      }),
    );
  },

  async "writes to stdout"() {
    await writeFromEveryThread(
      () => process.stdout,
      line => console.log(line),
    );
  },

  async "writes to stderr"() {
    await writeFromEveryThread(
      () => process.stderr,
      line => console.warn(line),
    );
  },

  async "writes to a full stdout"() {
    const queued = { count: 0 };
    async function write(id) {
      const thread = Thread.current;
      const order = [];
      assert.strictEqual(
        process.stdout.write(Buffer.alloc(2_000_000, String(id)) + "\n", () => order.push(0)),
        false,
      );
      for (let i = 1; i < 100; i++) process.stdout.write(id + "\n", () => order.push(i));
      assert.strictEqual(console.write("\n", "\n"), 2);
      if (Atomics.add(queued, "count", 1) === 2) require("node:fs").writeSync(2, "queued");
      await new Promise(resolve => process.stdout.write("", resolve));
      assert.deepStrictEqual(
        order,
        Array.from({ length: 100 }, (_, i) => i),
      );
      assert.strictEqual(Thread.current, thread);
    }
    // The bytes of the main thread are the first, and its event loop does not turn until the rest have been written.
    await Promise.all([write(0), ...[1, 2].map(id => new Thread(write, id)).map(thread => thread.join())]);
  },

  async "pipes into a full stdout"() {
    const { Duplex, Readable, Stream, promises } = require("node:stream");
    const chunk = Buffer.alloc(500_000, "a");
    const source = Readable.from(Array(8).fill(chunk));
    async function* copy(chunks) {
      yield* chunks;
    }
    ({
      pipe: () => source.pipe(process.stdout),
      generator: () => promises.pipeline(source, copy, process.stdout, { end: false }),
      legacy: () => Stream.prototype.pipe.call(source, process.stdout, { end: false }),
      duplex: () => source.pipe(Duplex.from({ writable: process.stdout }), { end: false }),
      listener() {
        source.on("data", chunk => process.stdout.write(chunk) || source.pause());
        process.stdout.on("drain", () => source.resume());
      },
    })[process.argv[3]]();
    // The first chunk has been written by then, and nobody reads yet.
    await new Promise(setImmediate);
    await new Thread(async () => {
      const write = () => new Promise(resolve => process.stdout.write(chunk, resolve));
      const first = write();
      require("node:fs").writeSync(2, "queued");
      await first;
      for (let i = 1; i < 8; i++) await write();
    }).asyncJoin();
  },

  async "writes to a full stdout while the main thread is blocked"() {
    const { Readable, Writable, promises } = require("node:stream");
    const chunks = Array(8).fill(Buffer.alloc(250_000, "a"));
    const heardOn = [];
    process.stdout.setMaxListeners(0).on("drain", () => heardOn.push(Thread.current.id));
    const write = (chunk, _, done) => (process.stdout.write(chunk) ? done() : process.stdout.once("drain", done));
    const writers = new Set();
    const copy = {
      once: () => promises.pipeline(Readable.from(chunks), new Writable({ write })),
      async fromWritable() {
        const { fromWritable } = process.getBuiltinModule("node:stream/iter");
        const writer = fromWritable(process.stdout, { backpressure: "block" });
        assert(!writers.has(writer));
        writers.add(writer);
        const first = writer.write(chunks[0]);
        const listeners = process.stdout.rawListeners("error");
        process.stdout.emit("drain");
        assert(listeners.length > 0 && listeners.every(it => process.stdout.listenerCount("error", it) === 1));
        await first;
        for (const chunk of chunks.slice(1)) await writer.write(chunk);
      },
    }[process.argv[3]];
    const started = { count: 0 };
    async function start() {
      const copied = copy();
      await new Promise(setImmediate);
      if (Atomics.add(started, "count", 1) === 3) require("node:fs").writeSync(2, "queued");
      await copied;
    }
    await Promise.all([1, 2, 3, 4].map(() => new Thread(start)).map(thread => thread.join()));
    await pollUntil(() => heardOn.length > 0);
    assert.deepStrictEqual([...new Set(heardOn)], [0]);
    assert.strictEqual(process.stdout.listenerCount("drain"), 1);
  },

  async "writes to a stdout that is closed"() {
    const { Writable, finished, PassThrough } = require("node:stream");
    const report = text => require("node:fs").writeSync(2, text);
    const write = () => new Promise(resolve => process.stdout.write("a", resolve));
    async function writeUntilError() {
      while (!(await write())) await Bun.sleep(1);
    }
    await {
      "exits from a blocked main thread's listener"() {
        process.stdout.on("error", ({ code }) => (report(code), process.exit(0)));
        new Thread(() => void setInterval(write, 1)).join();
      },
      async "is handled by once() although a Thread has a pipe"() {
        process.stdout.once("error", ({ code }) => report(code));
        new Thread(() => void new PassThrough().pipe(process.stdout)).join();
        new Thread(() => void require("node:stream").prototype.pipe.call(new PassThrough(), process.stdout)).join();
        await writeUntilError();
      },
      "is not hidden by the pipe of a blocked Thread"() {
        process.on("unhandledRejection", ({ code }) => (report(code), process.exit(0)));
        new Thread(() => {
          new PassThrough().pipe(process.stdout);
          new Thread(() => void setInterval(write, 1)).join();
        });
      },
      "reaches a listener that is removed before its turn"() {
        new Thread(() => {
          const listener = ({ code }) => report(code);
          process.stdout.on("error", listener);
          new Thread(writeUntilError).join();
          process.stdout.off("error", listener);
        });
      },
      async "reaches the listener of a waiting Thread"() {
        await new Thread(async () => {
          const own = new PassThrough();
          process.stdout.on("error", error => own.destroy(error));
          new Thread(writeUntilError);
          report((await require("node:events").once(own, "error"))[0].code);
        }).asyncJoin();
      },
      async "reaches the adapter of an ended Thread"() {
        const [closed] = new Thread(() => [Writable.toWeb(process.stdout).getWriter().closed]).join();
        await Promise.all([closed.catch(({ code }) => report(code)), writeUntilError()]);
      },
      "reaches finished() of the main thread before the process ends"() {
        finished(process.stdout, ({ code }) => report(Thread.current.id === 0 ? code : "on a Thread"));
        new Thread(writeUntilError).join();
      },
    }[process.argv[3]]();
  },

  async "a listener of the standard output runs on the thread that added it"() {
    const streams = [process.stdout, process.stderr, new (require("node:tty").WriteStream)(1)];
    for (const stream of streams) {
      for (const type of ["drain", "finish", "close", "resize"]) {
        for (const add of ["on", "addListener", "prependListener", "once", "prependOnceListener"]) {
          const calls = [];
          function listener(...args) {
            calls.push([Thread.current.id, this === stream, ...args]);
          }
          stream[add](type, assert.fail)[add](type, listener);
          assert(stream.listeners(type).includes(listener));
          new Thread(() => {
            for (let i = 0; i < 100; i++) stream.emit(type, i);
          }).join();
          stream.off(type, assert.fail);
          await pollUntil(() => calls.length > 0);
          assert.deepStrictEqual(calls, [[0, true, 0]]);
          assert.strictEqual(stream.listenerCount(type), /once/i.test(add) ? 0 : 1);
          assert.strictEqual(stream.removeListener(type, listener).listenerCount(type), 0);
        }
      }
    }
  },

  async "a listener of the standard output outlives its thread, and off() takes the caller's own"() {
    const heardOn = [];
    const listener = () => heardOn.push(Thread.current.id);
    process.stdout.on("drain", listener);
    const own = new Thread(() => {
      const own = new (require("node:stream").PassThrough)();
      process.stdout.on("drain", listener).once("drain", () => own.end());
      return own;
    }).join();
    process.stdout.off("drain", listener).emit("drain");
    await pollUntil(() => own.writableFinished);
    assert(heardOn.length === 1 && heardOn[0] !== 0);
    assert.strictEqual(process.stdout.off("drain", listener).listenerCount("drain"), 0);
  },

  async "the standard output can be copied and extended"() {
    const copy = {};
    for (const key in process.stdout) copy[key] = true;
    assert(copy.on && copy.addListener && copy.prependListener && copy.off && copy.removeListener);
    class Terminal extends require("node:tty").WriteStream {
      on(type, listener) {
        return this.addListener(type, listener);
      }
    }
    const terminal = new Terminal(1);
    const heardOn = new Promise(resolve => require("node:stream").finished(terminal, () => resolve(Thread.current.id)));
    new Thread(() => terminal.emit("error", new Error())).join();
    assert.strictEqual(await heardOn, 0);
  },

  async "the right listener of the standard output is removed"() {
    const { stdout } = process;
    const heardOn = [];
    const listener = () => heardOn.push(Thread.current.id);
    stdout.on("error", listener);
    new Thread(() => void stdout.once("error", listener)).join();
    stdout.off("error", listener).emit("error", new Error());
    await pollUntil(() => heardOn.length > 0);
    assert.notStrictEqual(heardOn[0], 0);

    stdout.once("error", listener);
    new Thread(() => stdout.emit("error", new Error())).join();
    const [raw] = stdout.once("drain", listener).rawListeners("drain");
    stdout.removeAllListeners("drain").on("drain", raw).emit("drain");
    assert.deepStrictEqual([heardOn.length, stdout.listenerCount("error"), stdout.listenerCount("drain")], [3, 0, 0]);
  },

  async "what a listener of the standard output throws for another thread's event is uncaught on its own"() {
    process.stdout.once("drain", () => assert.fail("thrown"));
    const uncaught = require("node:events").once(process, "uncaughtException");
    new Thread(() => process.stdout.emit("drain")).join();
    const [{ message }, origin] = await uncaught;
    assert.deepStrictEqual([message, origin], ["thrown", "uncaughtException"]);
  },

  async "process.exit() does not wait for a blocked thread's listener of the standard output"() {
    process.stdout.on("drain", assert.fail);
    new Thread(() => (process.stdout.emit("drain"), process.exit(0))).join();
  },

  async "writes to stdout through a web stream"() {
    const { Writable } = require("node:stream");
    process.stdout.cork();
    Writable.prototype.write.call(process.stdout, Buffer.alloc(100_000, "a"));
    await new Thread(() => Writable.toWeb(process.stdout).getWriter().write("b")).join();
    process.stdout.uncork();
  },

  async "stdout outlives the thread that made it"() {
    new Thread(() => {
      console.write("a");
      require("node:stream").Readable.from(["b", "c"]).pipe(process.stdout);
    }).join();
    process.stdout.cork();
    process.stdout.write("d");
    process.stdout.uncork();
    console.write("e");
  },

  async "an error of the standard output ends the pipelines of every thread"() {
    const error = new Error("of stdout");
    const started = { count: 0 };
    process.stdout.setMaxListeners(0);
    await race(async () => {
      const thread = Thread.current;
      const keepAlive = setInterval(() => {}, 1e6);
      const source = new (require("node:stream").PassThrough)();
      const piped = require("node:stream/promises").pipeline(source, process.stdout);
      if (Atomics.add(started, "count", 1) === 3) process.stdout.emit("error", error);
      await assert.rejects(piped, error);
      assert(source.destroyed && Thread.current === thread);
      clearInterval(keepAlive);
    });
  },

  async "finished() refuses a stream of another thread before it listens"() {
    const { PassThrough, finished, promises } = require("node:stream");
    const { getEventListeners } = require("node:events");
    assert.strictEqual(require("node:util").promisify(finished), promises.finished);
    const isRefused = (stream, message = /share the promise/) =>
      new Thread(async () => {
        const refusal = { name: "ConcurrentAccessError", message };
        const { signal } = new AbortController();
        assert.throws(() => finished(stream, assert.fail), refusal);
        assert.throws(() => finished(stream, { signal }, assert.fail), refusal);
        await assert.rejects(promises.finished(stream, { signal }), refusal);
        assert.deepStrictEqual(getEventListeners(signal, "abort"), []);
      }).asyncJoin();
    await isRefused(require("node:crypto").createHash("sha256"));
    const file = require("node:fs").createReadStream(process.execPath);
    refusesOtherThreads(() => file.close(assert.fail));
    await new Promise(resolve => file.close(resolve));
    await isRefused(process.stdin, /Use pipeline/);
    finished(process.stdin, assert.fail)();
    await race(async () => {
      const message = new (require("node:http").OutgoingMessage)();
      for (const other of [new ReadableStream(), new WritableStream(), message]) await isRefused(other);
      const stream = new PassThrough();
      await isRefused(stream);
      assert.strictEqual(stream.listenerCount("close") + stream.listenerCount("error"), 0);
      const called = new Promise(resolve => finished(stream, resolve));
      const shared = promises.finished(stream.end().resume());
      assert.deepStrictEqual(await Promise.all([called, new Thread(() => shared).asyncJoin()]), [undefined, undefined]);
      await isRefused(stream);
      for (const output of [
        process.stdout,
        process.stderr,
        new Proxy(process.stdout, {}),
        Object.create(process.stdout),
      ])
        finished(output, assert.fail)();
    });
  },

  async "reduce() of the standard input on a thread rejects for its signal"() {
    const reduce = () => process.stdin.reduce(assert.fail, "", { signal: AbortSignal.abort() });
    await assert.rejects(new Thread(reduce).asyncJoin(), { name: "AbortError" });
  },

  async "finished() calls back once when threads emit an error of the standard output together"() {
    const { finished } = require("node:stream");
    const error = new Error("of stdout");
    process.stdout.setMaxListeners(0);
    for (let round = 0; round < 20; round++) {
      const arrived = new Int32Array(new SharedArrayBuffer(4));
      const counts = { calls: 0 };
      const cleanups = [];
      for (let i = 1; i <= 50; i++) {
        // Lines the threads up before each listener.
        process.stdout.on("error", () => {
          Atomics.add(arrived, 0, 1);
          for (let spins = 0; spins < 500 && Atomics.load(arrived, 0) < i * 4; spins++);
        });
        const options = i % 2 ? {} : { signal: new AbortController().signal };
        cleanups.push(finished(process.stdout, options, () => Atomics.add(counts, "calls", 1)));
      }
      await race(() => process.stdout.emit("error", error));
      assert.strictEqual(counts.calls, 50);
      for (const cleanup of cleanups) cleanup();
      process.stdout.removeAllListeners("error");
    }
  },

  async "stdin.forEach() returns to the thread that reads"() {
    const seen = [];
    await process.stdin.forEach(chunk => {
      seen.push([String(chunk), Thread.current.id]);
      if (seen.length === 1) process.stdin.unshift("!");
      return fromThread();
    });
    assert.deepStrictEqual(seen, [
      ["input", 0],
      ["!", 0],
    ]);
  },

  async "stdin.reduce() returns to the thread that reads"() {
    const all = await process.stdin.reduce((all, chunk) => {
      if (!all) process.stdin.unshift("!");
      return fromThread(all + chunk);
    }, "");
    assert.strictEqual(all, "input!");
  },

  async "a thread that only looks at stdin does not take it"() {
    new Thread(() => process.stdin.isTTY).join();
    assert.strictEqual(await text(process.stdin), "input");
  },

  async "a thread that pauses stdin does not take it"() {
    await new Thread(() => void process.stdin.pause()).asyncJoin();
    assert.strictEqual(await text(process.stdin), "input");
  },

  async "a thread that destroys stdin does not take it"() {
    await new Thread(() => void process.stdin.destroy()).asyncJoin();
    assert.strictEqual(await text(Bun.stdin.stream()), "input");
  },

  async "a thread reads stdin in the tick in which another pauses it"() {
    process.stdin.pause();
    assert.strictEqual(await new Thread(text, process.stdin).join(), "input");
  },

  async "open stdin: unref() does not take it, and holds for the thread that reads it"() {
    process.stdin.unref();
    await new Thread(() => readOn(process.stdin)).asyncJoin();
  },

  async "open stdin: unref() holds for a later Bun.stdin.stream()"() {
    await new Thread(() => void process.stdin.unref()).asyncJoin();
    await readOn(Bun.stdin.stream());
    // There a reader forgets what came before its start, also without threads.
    if (process.platform === "win32") process.stdin.unref();
  },

  async "open stdin: unref() reaches a source that Readable.fromWeb() has taken"() {
    const stdin = process.stdin.pause();
    await new Promise(setImmediate);
    await readOn(require("node:stream").Readable.fromWeb(Bun.stdin.stream()));
    stdin.unref();
  },

  async "open stdin: pause() releases a reader that is older than process.stdin"() {
    await readOn(Bun.stdin.stream());
    process.stdin.pause();
  },

  async "open stdin: pause() releases a read() of the same tick"() {
    process.stdin.pause().read();
  },

  async "open stdin: a thread unrefs and reads it in the tick in which another destroys it"() {
    process.stdin.destroy();
    new Thread(() => void process.stdin.unref().read()).join();
  },

  async "open stdin: a thread does not keep it in the tick in which another destroys it"() {
    process.stdin.destroy();
    new Thread(() => void process.stdin.on("readable", () => {})).join();
  },

  async "open stdin: a thread cannot listen to what its reader has destroyed"() {
    await require("node:events").once(process.stdin.ref().destroy(), "close");
    new Thread(() => assert.throws(() => process.stdin.on("readable", assert.fail), ConcurrentAccessError)).join();
  },

  async "open stdin: a thread takes it by ref() in the tick in which another destroys it"() {
    process.stdin.destroy();
    new Thread(() => void process.stdin.ref().unref()).join();
  },

  async "open stdin: a thread destroys it while read() opens it"() {
    const { stdin } = process;
    Bun.stdin.stream = function () {
      new Thread(() => void stdin.destroy()).join();
      return Blob.prototype.stream.call(this);
    };
    stdin.read();
  },

  async "open stdin: another thread's read() does not take it in the tick of destroy()"() {
    process.stdin.destroy();
    new Thread(() => void process.stdin.read()).join();
    assert.strictEqual(process.stdin.read(), null);
  },

  async "open stdin: pause() releases a reader after threads have raced to look at it"() {
    await race(() => process.stdin.isTTY);
    await readOn(Bun.stdin.stream());
    process.stdin.pause();
  },

  async "open stdin: a listener of another thread's exit can pause it"() {
    process.stdin.resume();
    process.on("exit", () => (process.exitCode = process.stdin.pause().isPaused() ? 0 : 2));
    setImmediate(() => new Thread(() => process.exit(3)));
  },

  async "open stdin: a listener of another thread's exit can close its readline interface"() {
    const lines = require("node:readline").createInterface(process.stdin);
    process.on("exit", () => (lines.close(), (process.exitCode = lines.closed ? 0 : 2)));
    setImmediate(() => new Thread(() => process.exit(3)));
  },

  async "open stdin: only its reader can close() it"() {
    const { stdin } = process;
    stdin.resume();
    refusesOtherThreads(() => stdin.close(assert.fail));
    await require("node:events").once(stdin, "data");
    await new Promise(resolve => stdin.close(resolve));
    refusesOtherThreads(() => stdin.close(assert.fail));
  },

  async "the iterator of stdin refuses other threads and stays usable"() {
    const chunks = process.stdin[Symbol.asyncIterator]();
    process.stdin.unshift((await chunks.next()).value);
    await assert.rejects(new Thread(async () => chunks.next()).asyncJoin(), {
      name: "ConcurrentAccessError",
      message:
        "The iterator of a stream can only be used by the thread that created it. Make this call there, and pass only the data between threads",
    });
    assert.strictEqual(await text(chunks), "input");
  },

  async "open stdin: a thread can pause it during its reader's exit"() {
    new Thread(() => {}).join();
    process.stdin.resume();
    process.on("exit", () => (new Thread(() => void process.stdin.pause()).join(), (process.exitCode = 0)));
    setImmediate(() => process.exit(3));
  },

  async "any thread can read stdin once it has ended"() {
    const read = () => new Thread(() => process.stdin.resume().pause().read()).join();
    assert.strictEqual(await new Promise(resolve => process.stdin.on("end", () => resolve(read())).resume()), null);
  },

  async "open stdin: a listener does not keep what a thread has destroyed"() {
    const { stdin } = process;
    await new Promise(setImmediate);
    new Thread(() => void stdin.destroy()).join();
    stdin.on("readable", () => {});
    await assert.rejects(text(stdin), { code: "ERR_STREAM_PREMATURE_CLOSE" });
  },

  async "a thread cannot pause stdin after an exit that has returned"() {
    process.stdin.resume();
    process.reallyExit = () => {};
    new Thread(() => process.exit()).join();
    new Thread(() => assert.throws(() => process.stdin.pause(), ConcurrentAccessError)).join();
  },

  async "a thread reads stdin"() {
    assert.strictEqual(await new Thread(text, process.stdin).join(), "input");
    process.stdin.pause().destroy();
  },

  async "stdin can be tidied up after its reader has destroyed it"() {
    await new Thread(async () => {
      for await (const _ of process.stdin) break;
    }).join();
    process.stdin.pause().destroy();
  },

  async "a thread that is refused stdin does not take it"() {
    Bun.stdin.stream();
    new Thread(() => assert.throws(() => process.stdin.on("data", assert.fail), ConcurrentAccessError)).join();
    assert.strictEqual(await text(process.stdin), "input");
  },

  async "a second thread cannot read stdin or pause its reader"() {
    const { stdin } = process;
    const expectRefusal = use => new Thread(() => assert.throws(use, ConcurrentAccessError)).join();
    await require("node:events").once(stdin, "readable");
    expectRefusal(() => stdin.read());
    expectRefusal(() => stdin.on("data", assert.fail));
    expectRefusal(() => stdin.resume());
    await new Promise(resolve => setImmediate(resolve));
    const data = require("node:events").once(stdin, "data");
    expectRefusal(() => stdin.pause());
    assert.strictEqual(String(await data), "input");
  },

  async "process.stdin keeps its input when Bun.stdin is replaced"() {
    const { stdin } = process;
    Bun.stdin = new Blob(["replaced"]);
    assert.strictEqual(await text(stdin), "input");
  },

  async "an emitter loses no listener"() {
    const emitter = new (require("node:events"))().setMaxListeners(0);
    await race(id => {
      let heard = 0;
      const listener = sender => sender === id && heard++;
      for (let i = 0; i < 1000; i++) {
        for (const type of ["shared", "own" + id]) {
          i % 2 ? emitter.on(type, listener) : emitter.prependListener(type, listener);
          emitter.emit(type, id);
        }
        emitter.off("shared", listener).removeAllListeners("own" + id);
      }
      assert.strictEqual(heard, 2000);
      for (let i = 0; i < 100; i++) emitter.on("kept", listener);
    });
    assert.deepStrictEqual(emitter.eventNames(), ["kept"]);
    assert.strictEqual(emitter.listenerCount("kept"), 400);
  },

  async "events.once() and on() leave no listener if another thread emits before they return"() {
    const events = require("node:events");
    const { signal } = new AbortController();
    // Emits on another thread as soon as there is a listener for `type`.
    class Impatient extends events {
      constructor(type, ...args) {
        super();
        const emitOnce = () => {
          if (this.listenerCount(type) === 0 || this.hasEmitted) return this;
          this.hasEmitted = true;
          new Thread(() => this.emit(type, ...args)).join();
          return this;
        };
        this.once = (...args) => (super.once(...args), emitOnce());
        this.on = (...args) => (super.on(...args), emitOnce());
      }
    }
    for (const options of [undefined, { signal }]) {
      const emitter = new Impatient("event", 1);
      assert.deepStrictEqual(await events.once(emitter, "event", options), [1]);
      assert.deepStrictEqual(emitter.eventNames(), []);

      const bare = { on: assert.fail, once: (type, listener) => void (type === "event" && listener(1)) };
      assert.deepStrictEqual(await events.once(bare, "event", options), [1]);

      const closed = new Impatient("close");
      const iterator = events.on(closed, "event", { close: ["close", "end"], ...options });
      assert.strictEqual((await iterator.next()).done, true);
      assert.deepStrictEqual(closed.eventNames(), []);

      const failed = new Impatient("error", new Error("failed"));
      await assert.rejects(events.on(failed, "event", { close: ["end"], ...options }).next(), /failed/);
      assert.deepStrictEqual(failed.eventNames(), []);
    }
  },

  async "events.once() and on() leave no listener of a signal if another thread emits"() {
    const events = require("node:events");
    const { signal } = new AbortController();
    const countListeners = () => events.getEventListeners(signal, "abort").length;
    const wait = async () => {
      const emitter = new events();
      const emit = (...args) => new Thread(() => void emitter.emit(...args)).join();
      const leaves = async count => {
        for (let i = 0; i < 1000 && countListeners() !== count; i++) await new Promise(setImmediate);
        assert.strictEqual(countListeners(), count);
      };
      const first = events.once(emitter, "event", { signal });
      const second = events.once(emitter, "event", { signal });
      const iterator = events.on(emitter, "event", { close: ["close"], signal });
      assert.strictEqual(countListeners(), 3);
      emit("event", 1);
      assert.deepStrictEqual(await Promise.all([first, second]), [[1], [1]]);
      await leaves(1);
      emit("close");
      assert.deepStrictEqual((await iterator.next()).value, [1]);
      assert.strictEqual((await iterator.next()).done, true);
      await leaves(0);
    };
    await wait();
    await new Thread(wait).asyncJoin();
  },

  async "a once() listener is called once"() {
    const EventEmitter = require("node:events");
    const count = { calls: 0 };
    const emitters = Array.from({ length: 2000 }, () =>
      new EventEmitter().once("event", () => Atomics.add(count, "calls", 1)),
    );
    await race(() => emitters.forEach(emitter => emitter.emit("event")));
    assert.strictEqual(count.calls, 2000);
  },

  async "events.on() loses no event"() {
    const events = require("node:events");
    const emitter = new events.EventEmitter();
    const next = [0, 0, 0, 0];
    const consumed = (async () => {
      for await (const [id, i] of events.on(emitter, "item", { close: ["end"] })) assert.strictEqual(i, next[id]++);
    })();
    await race(async id => {
      for (let i = 0; i < 1000; i++) await emitter.emit("item", id, i);
    });
    emitter.emit("end");
    await consumed;
    assert.deepStrictEqual(next, [1000, 1000, 1000, 1000]);
  },

  async "a stream refuses other threads and stays usable"() {
    const { PassThrough, Writable } = require("node:stream");
    const stream = new PassThrough();
    const written = [];
    const writable = new Writable({ write: (chunk, encoding, callback) => written.push(callback) });
    const finished = new Promise(resolve => writable.end("chunk", resolve));
    stream.write("a");
    refusesOtherThreads(
      () => stream.write("x"),
      () => stream.end(),
      () => stream.cork(),
      () => stream.push("x"),
      () => stream.read(),
      () => stream.resume(),
      () => stream.on("data", () => {}),
      () => stream.pipe(new PassThrough()),
      () => stream.destroy(),
      () => written[0](),
    );
    written[0]();
    await finished;
    assert.strictEqual(await text(stream.end("b")), "ab");
  },

  async "spawn() refuses a stream of another thread as the input"() {
    const stream = new (require("node:stream").PassThrough)().end("abc");
    const echo = [process.env.BUN_EXE, "-e", "Bun.stdin.text().then(console.log)"];
    refusesOtherThreads(
      () => Bun.spawn(echo, { stdin: process.stdin }),
      () => Bun.spawn(echo, { stdin: stream }),
      () => Bun.spawn(echo, { stdio: [stream, "ignore", "ignore"] }),
      () => Bun.spawnSync(echo, { stdin: stream }),
    );
    const outputFor = stdin => Bun.spawn(echo, { stdin }).stdout.text();
    assert.strictEqual(await outputFor(stream), "abc\n");
    const ofOwnStream = () => outputFor(require("node:stream").Readable.from(["own"]));
    assert.strictEqual(await new Thread(ofOwnStream).asyncJoin(), "own\n");
  },

  async "a child whose input is refused is killed, and the error is reported once"() {
    const stream = new Thread(() => new (require("node:stream").PassThrough)()).join();
    const reader = [process.env.BUN_EXE, "-e", "Bun.stdin.text()"];
    const nextTurn = () => new Promise(setImmediate);
    async function* chunks() {
      yield "first";
      await nextTurn();
      yield* stream;
    }
    const pulled = () => new ReadableStream({ pull: controller => controller.enqueue(stream.read()) });
    const rewritten = body => new HTMLRewriter().transform(new Response(body)).body;
    const errors = [];
    const spawn = stdin => Bun.spawn(reader, { stdin });
    async function countKilled() {
      await assert.rejects(Bun.write("output", new Response(chunks())), ConcurrentAccessError);
      await assert.rejects(Bun.$`${reader} < ${new Response(chunks())}`.text(), ConcurrentAccessError);
      const refusedAlready = [pulled(), rewritten(pulled())];
      await nextTurn();
      const inputs = [...refusedAlready, stream.map(chunk => chunk), pulled(), chunks(), rewritten(chunks())];
      const children = inputs.map(spawn);
      await Promise.all(children.map(child => child.exited));
      return children.filter(child => child.signalCode === "SIGKILL").length;
    }
    process.on("unhandledRejection", error => errors.push(error.name));
    try {
      assert.deepStrictEqual(await Promise.all([countKilled(), new Thread(countKilled).asyncJoin()]), [6, 6]);
      await pollUntil(() => errors.length >= 12);
    } finally {
      process.removeAllListeners("unhandledRejection");
    }
    assert.deepStrictEqual(errors, Array(12).fill("ConcurrentAccessError"));
  },

  async "an HTTP exchange refuses other threads and stays usable"() {
    const http = require("node:http");
    const server = http.createServer(async (req, res) => {
      refusesOtherThreads(
        () => req.resume(),
        () => req.socket.write("x"),
        () => res.flushHeaders(),
        () => res.write("x"),
        () => res.end("x"),
        () => res.destroy(),
      );
      res.end(await new Thread(body => body.toUpperCase(), await text(req)).asyncJoin());
    });
    const request = http.request({ host: "127.0.0.1", port: await listen(server), method: "POST" });
    refusesOtherThreads(
      () => request.write("x"),
      () => request.end(),
      () => request.destroy(),
    );
    const [response] = await require("node:events").once(request.end("body"), "response");
    assert.strictEqual(await text(response), "BODY");
    server.close();
  },

  async "what a thread has left of a connection does not end as if it were whole"() {
    const net = require("node:net");
    const tls = require("node:tls");
    const http2 = require("node:http2");
    const { once } = require("node:events");
    const { Readable } = require("node:stream");
    const send = stream => stream.on("error", () => {}).write(Buffer.alloc(4e6, "HTTP/1.1 200 OK\r\n\r\n"));
    const servers = [
      net.createServer(socket => send(socket.resume())),
      tls.createServer(JSON.parse(process.env.TLS_OPTIONS), send),
      http2.createServer((_, response) => send(response)),
    ];
    const ports = await Promise.all(servers.map(listen));
    for (const server of servers) server.unref();
    const [plain, secure] = ports.map(port => ({ port, host: "127.0.0.1", rejectUnauthorized: false }));
    async function requestOfUnrefedSession() {
      const session = http2.connect("http://127.0.0.1:" + ports[2]);
      const request = session.request();
      await once(request, "response");
      session.unref();
      return request;
    }
    for (const [open, code] of [
      [() => net.connect(plain), "ECONNRESET"],
      [() => tls.connect(secure), "ECONNRESET"],
      [() => tls.connect({ ...secure, socket: net.connect(secure) }), "ECONNRESET"],
      [() => new Promise(resolve => require("node:http").get(plain, resolve)), "ECONNRESET"],
      [requestOfUnrefedSession, "ERR_HTTP2_STREAM_ERROR"],
    ]) {
      const ready = Promise.withResolvers();
      const { outcome } = await new Thread(async () => {
        const piped = Readable.toWeb(await open()).pipeTo(new WritableStream({ write: () => ready.promise }));
        return { outcome: piped.catch(error => error.code) };
      }).asyncJoin();
      ready.resolve();
      assert.strictEqual(await outcome, code, String(open));

      // Nobody reads this one, or listens to its errors.
      await new Thread(async () => void (await open()).on("end", assert.fail)).asyncJoin();
    }
  },

  async "a socket whose thread has ended hands out what has arrived, and then fails"() {
    const net = require("node:net");
    const server = net.createServer(socket => socket.on("error", () => {}).write("a"));
    const port = await listen(server);
    server.unref();
    const [events, later, closed] = [[], new AbortController(), Promise.withResolvers()];
    await new Thread(() => {
      const socket = net.connect(port, "127.0.0.1").setEncoding("utf8");
      socket.once("readable", () => socket.unref()).on("close", closed.resolve);
      socket.on("end", () => events.push("end")).on("error", error => events.push(error.code));
      later.signal.addEventListener("abort", () => socket.on("data", chunk => events.push(chunk)));
    }).asyncJoin();
    assert.deepStrictEqual(events, []);
    later.abort();
    await closed.promise;
    assert.deepStrictEqual(events, ["a", "ECONNRESET"]);
  },

  async "an idle unref'd socket emits an error at the end of its thread if that is listened for"() {
    const net = require("node:net");
    const server = net.createServer(socket => socket.resume().on("error", () => {}));
    const port = await listen(server.unref());
    const connect = () => net.connect(port, "127.0.0.1").resume().unref();
    for (const names of [["close"], ["error", "close"]]) {
      const events = [];
      await new Thread(() => {
        const socket = connect();
        for (const name of ["end", ...names]) socket.on(name, arg => events.push(arg ? name : "clean " + name));
      }).asyncJoin();
      assert.deepStrictEqual(events, names);
    }
    for (const wait of [
      () => require("node:events").once(connect(), "end"),
      () =>
        require("node:events").once(require("node:http2").connect("http://a", { createConnection: connect }), "ping"),
      () => Array.fromAsync(require("node:readline").createInterface({ input: connect() })),
    ]) {
      await new Thread(() => void wait()).asyncJoin();
      await assert.rejects(leftByThread(wait), { code: "ECONNRESET" });
    }
  },

  async "the error of an unref'd socket is uncaught on any thread but its own"() {
    const net = require("node:net");
    const server = net.createServer(socket => socket.resume().on("error", () => {}));
    const port = await listen(server.unref());
    const read = () => text(net.connect(port, "127.0.0.1").unref());
    const error = await leftByThread(read).catch(error => error);
    const rethrow = () => assert.fail(error);
    for (const fn of [
      () => leftByThread(read),
      () => new Thread(() => [read()]).join()[0],
      () => void leftByThread(read),
      () => void Promise.reject(error),
      () => void setImmediate(rethrow),
      rethrow,
    ]) {
      assert.strictEqual((await uncaughtErrorOf(() => new Thread(fn))).code, "ECONNRESET", String(fn));
    }
  },

  async "a paused socket that nothing reads closes with its thread and warns"() {
    const net = require("node:net");
    const server = net.createServer(socket => socket.resume().on("error", () => {}));
    const port = await listen(server.unref());
    const warnings = collectWarnings();
    const closed = resolve => net.connect(port, "127.0.0.1").pause().on("close", resolve);
    const hadError = await leftByThread(() => new Promise(closed));
    assert.deepStrictEqual([hadError, warnings], [true, ["ECONNRESET"]]);
  },

  async "what an idle pipe has written arrives after its thread has ended"() {
    const net = require("node:net");
    const { once } = require("node:events");
    const { PassThrough } = require("node:stream");
    const server = net.createServer({ allowHalfOpen: true, pauseOnConnect: true });
    const port = await listen(server);
    const thread = new Thread(() => {
      const source = new PassThrough();
      source.pipe(net.connect(port, "127.0.0.1"));
      source.write("answer");
    });
    const [peer] = await once(server, "connection");
    const seen = [];
    peer.on("error", error => seen.push(error.code)).end("request");
    const closed = new Promise(resolve => peer.on("close", resolve));
    await thread.asyncJoin();
    // A reset would come in one of these turns, and drop what has not been read.
    for (let turn = 0; turn < 3; turn++) await new Promise(setImmediate);
    peer.on("data", chunk => seen.push(String(chunk))).resume();
    await closed;
    assert.deepStrictEqual(seen, ["answer"]);
    server.close();
  },

  async "a pipe into a socket is cut short with its thread, unless that is kept alive"() {
    const net = require("node:net");
    const { once } = require("node:events");
    const { Readable } = require("node:stream");
    const received = {};
    for (const keptBy of ["nothing", "timer", "waitAsync"]) {
      const server = net.createServer({ allowHalfOpen: true }, peer => peer.end());
      const port = await listen(server);
      const more = Promise.withResolvers();
      const state = { hasEnd: false, hasMore: false };
      async function* source() {
        yield "a";
        await (keptBy === "waitAsync" ? Atomics.waitAsync(state, "hasMore", false).value : more.promise);
        yield "b";
      }
      const thread = new Thread(() => {
        const timer = keptBy === "timer" ? setInterval(() => {}, 1000) : undefined;
        const socket = net.connect({ port, host: "127.0.0.1", allowHalfOpen: true }).resume();
        socket.on("close", () => clearInterval(timer));
        socket.on("end", () => (Atomics.store(state, "hasEnd", true), Atomics.notify(state, "hasEnd")));
        Readable.from(source()).pipe(socket);
      });
      const [peer] = await once(server, "connection");
      const chunks = peer.toArray();
      if (keptBy !== "nothing") {
        await Atomics.waitAsync(state, "hasEnd", false).value;
        // Time for the thread to end, which it must not.
        await Promise.race([thread.asyncJoin(), Bun.sleep(50)]);
        Atomics.store(state, "hasMore", true);
        Atomics.notify(state, "hasMore");
        more.resolve();
      }
      received[keptBy] = (await chunks).join("");
      await thread.asyncJoin();
      server.close();
    }
    assert.deepStrictEqual(received, { nothing: "a", timer: "ab", waitAsync: "ab" });
  },

  async "a socket whose handle is unref'd closes quietly with its thread"() {
    const net = require("node:net");
    const tls = require("node:tls");
    const greet = socket => socket.on("error", () => {}).write("a");
    const plain = await listen(net.createServer(greet).unref());
    const secure = await listen(tls.createServer(JSON.parse(process.env.TLS_OPTIONS), greet).unref());
    let closed = 0;
    for (const connect of [
      () => net.connect(plain, "127.0.0.1"),
      () => tls.connect(secure, "127.0.0.1", { rejectUnauthorized: false }),
      () => tls.connect({ socket: net.connect(secure, "127.0.0.1"), rejectUnauthorized: false }),
    ]) {
      await new Thread(() => {
        const socket = connect();
        socket.on("data", () => socket._handle.unref()).on("close", () => closed++);
      }).asyncJoin();
    }
    assert.strictEqual(closed, 3);
  },

  async "a socket whose last bytes are read as its thread ends still fails"() {
    const net = require("node:net");
    const port = await listen(net.createServer(socket => socket.on("error", () => {}).write("a")).unref());
    const events = [];
    await new Thread(() => {
      const socket = net.connect(port, "127.0.0.1").setEncoding("utf8");
      socket.on("error", ({ code }) => events.push(code)).on("close", () => events.push("close"));
      let calls = 0;
      socket.on("readable", () => (calls++ === 0 ? socket.unref() : events.push(socket.read())));
    }).asyncJoin();
    assert.deepStrictEqual(events, ["a", "ECONNRESET", "close"]);
  },

  async "an upgraded socket that its thread cuts off emits an error"() {
    const codes = collectWarnings();
    await leaveBehindSlowSink(async () => {
      const server = require("node:http").createServer();
      const port = await listen(server);
      new Thread(() => {
        const client = require("node:net")
          .connect(port, "127.0.0.1")
          .on("error", () => {});
        client.write("GET / HTTP/1.1\r\nHost: a\r\nConnection: upgrade\r\nUpgrade: a\r\n\r\n");
        client.write(Buffer.alloc(4e6));
      });
      const [, socket] = await require("node:events").once(server, "upgrade");
      server.close();
      return socket.on("error", ({ code }) => codes.push("error " + code));
    });
    assert.deepStrictEqual(codes, ["ECONNRESET", "error ECONNRESET"]);
  },

  async "an HTTP/2 session that is destroyed for the end of its thread does not end its streams"() {
    const http2 = require("node:http2");
    const port = await listen(http2.createServer((_, response) => response.write("a")).unref());
    const events = [];
    await new Thread(() => {
      const session = http2.connect("http://127.0.0.1:" + port);
      session.on("error", ({ code }) => (events.push(code), session.destroy()));
      const request = session.request().on("data", () => session.unref());
      for (const name of ["end", "error"]) request.on(name, () => events.push(name));
    }).asyncJoin();
    assert.deepStrictEqual(events, ["ECONNRESET", "error"]);
  },

  async "a pipe that its thread cuts off is an uncaught error"() {
    const net = require("node:net");
    const tls = require("node:tls");
    const send = socket => socket.on("error", () => {}).write(Buffer.alloc(4e6, "HTTP/1.1 200 OK\r\n\r\n"));
    const servers = [
      net.createServer(it => send(it.resume())),
      tls.createServer(JSON.parse(process.env.TLS_OPTIONS), send),
    ];
    const ports = await Promise.all(servers.map(server => listen(server.unref())));
    const [plain, secure] = ports.map(port => ({ port, host: "127.0.0.1", rejectUnauthorized: false }));
    for (const open of [
      () => net.connect(plain),
      () => new (require("node:stream").PassThrough)().pipe(net.connect(plain)),
      () => tls.connect(secure),
      () => tls.connect({ ...secure, socket: net.connect(secure).unref() }),
      () => tls.connect({ ...secure, socket: net.connect(secure).unref() }).ref(),
      () => new Promise(resolve => require("node:http").get(plain, resolve)),
      () => new Promise(resolve => require("node:https").get(secure, resolve)),
    ]) {
      const { source, sink, drain } = await leaveBehindSlowSink(open);
      const { code } = await uncaughtErrorOf(drain);
      assert.deepStrictEqual([code, sink.writableEnded, !!source.complete], ["ECONNRESET", false, false], String(open));
    }

    const warnings = collectWarnings();
    async function accept({ createServer, connect }, event) {
      const server = createServer(JSON.parse(process.env.TLS_OPTIONS));
      const port = await listen(server);
      new Thread(() => void send(connect({ ...plain, port }).resume()));
      const [socket] = await require("node:events").once(server, event);
      server.close();
      return socket;
    }
    const get = (resolve, reject) => require("node:http").get(plain, resolve).on("error", reject);
    for (const [open, expected] of [
      [() => net.connect(plain).unref(), []],
      [() => accept(net, "connection"), ["ECONNRESET"]],
      [() => accept(tls, "secureConnection"), ["ECONNRESET"]],
      [() => new Promise(get), ["ECONNRESET"]],
    ]) {
      const { source, sink, drain } = await leaveBehindSlowSink(open);
      drain();
      await pollUntil(() => source.closed && warnings.length >= expected.length);
      assert.deepStrictEqual([warnings.splice(0), sink.writableEnded], [expected, false], String(open));
    }
  },

  async "a callback that comes while its thread is ending can start a timer"() {
    const net = require("node:net");
    const port = await listen(net.createServer(socket => socket.resume().on("error", () => {})).unref());
    const controller = new AbortController();
    const events = [];
    await new Thread(() => {
      controller.signal.addEventListener("abort", () => {
        events.push("abort");
        setTimeout(() => events.push("timer"), 1);
      });
      const socket = net.connect(port, "127.0.0.1", () => socket.unref());
      socket.on("error", () => {
        // The event comes from a task, after which the event loop looks for more.
        const { port1 } = new MessageChannel();
        port1.addEventListener("close", () => new Thread(() => controller.abort()).join());
        port1.close();
      });
    }).asyncJoin();
    assert.deepStrictEqual(events, ["abort", "timer"]);
  },

  async "a timer to connect again does not keep the thread of an unref'd socket alive"() {
    const net = require("node:net");
    const server = net.createServer(socket => socket.resume().on("error", () => {}));
    const port = await listen(server);
    let attempts = 0;
    await new Thread(function connect() {
      if (++attempts > 1) return;
      const socket = net.connect(port, "127.0.0.1", () => socket.resume().unref());
      socket.on("close", () => setTimeout(connect, 1));
    }).asyncJoin();
    assert.strictEqual(attempts, 1);
    server.close();
  },

  async "an ending thread reports the unhandled rejection of a close listener"() {
    const net = require("node:net");
    const server = net.createServer(socket => socket.resume().on("error", () => {}));
    const port = await listen(server);
    const reports = [];
    process.on("unhandledRejection", error => reports.push([error.message, Thread.current.id]));
    const thread = new Thread(() => {
      const socket = net.connect(port, "127.0.0.1", () => socket.resume().unref());
      socket.on("close", () => Promise.reject(Object.assign(new Error("own"), { code: "ECONNRESET" })));
    });
    await thread.asyncJoin();
    process.removeAllListeners("unhandledRejection");
    server.close();
    assert.deepStrictEqual(reports, [["own", thread.id]]);
  },

  async "the closing of an unref'd socket is heard, and is not an uncaught error"() {
    const net = require("node:net");
    const http = require("node:http");
    const http2 = require("node:http2");
    const { once } = require("node:events");
    const { Readable, finished } = require("node:stream");
    const stall = (request, response) => request.url === "/never" || response.write("a");
    const servers = [http.createServer(stall), http2.createServer(stall)];
    const [port, portOfHttp2] = await Promise.all(servers.map(listen));
    const connect = () => net.connect(port, "127.0.0.1").resume().unref();
    const get = path => http.get({ port, host: "127.0.0.1", path });
    const unanswered = () => get("/never").on("socket", socket => socket.unref());
    async function httpBody() {
      const [response] = await once(get("/"), "response");
      response.socket.unref();
      await text(response);
    }
    async function http2Body() {
      const request = http2.connect("http://127.0.0.1:" + portOfHttp2).request();
      await once(request, "response");
      request.session.unref();
      await text(request);
    }
    function servedRequest() {
      const { promise, resolve } = Promise.withResolvers();
      const fetch = request => (server.unref(), resolve(request), new Promise(() => {}));
      const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch });
      const client = net.connect(server.port, "127.0.0.1").resume().unref();
      client.write("POST / HTTP/1.1\r\nHost: a\r\nContent-Length: 1\r\n\r\n");
      return promise;
    }
    const abortOf = ({ signal }) => once(signal, "abort").then(() => signal.throwIfAborted());
    for (const [wait, code] of [
      [() => text(connect()), "ECONNRESET"],
      [() => Readable.toWeb(connect()).pipeTo(new WritableStream()), "ECONNRESET"],
      [() => text(connect()).finally(() => require("node:fs").promises.stat(".")), "ECONNRESET"],
      [() => once(unanswered(), "response"), "ECONNRESET"],
      [httpBody, "ECONNRESET"],
      [http2Body, "ERR_HTTP2_STREAM_ERROR"],
      [() => servedRequest().then(request => request.text()), DOMException.ABORT_ERR],
      [() => servedRequest().then(abortOf), DOMException.ABORT_ERR],
    ]) {
      await new Thread(() => void wait()).asyncJoin();
      new Thread(() => [wait()]);
      await assert.rejects(leftByThread(wait), { code }, String(wait));
    }
    const events = [];
    await new Thread(() => {
      unanswered().on("close", () => events.push("close"));
      finished(connect(), error => {
        events.push(error.code);
        throw error;
      });
    }).asyncJoin();
    assert.deepStrictEqual(events.sort(), ["ECONNRESET", "close"]);
    for (const server of servers) server.unref();
  },

  async "node:http servers and the global agent"() {
    await serveAndAskFromEveryThread(require("node:http"), {});
  },

  async "pskCallback runs on the thread of its socket"() {
    const https = require("node:https");
    const suites = { ciphers: "PSK", maxVersion: "TLSv1.2" };
    const keyOf = identity => Buffer.alloc(16, identity);
    await race(async id => {
      const thread = Thread.current;
      const calls = [];
      function keyFor(peerName, identity) {
        calls.push([peerName, Thread.current === thread]);
        // Other threads run, and collect, in the middle of the handshake.
        return new Thread(() => (Bun.gc(false), keyOf(identity))).join();
      }
      const server = https.createServer(
        { ...suites, pskIdentityHint: "hint" + id, pskCallback: (_, identity) => keyFor(identity, identity) },
        (_, res) => res.end("server" + id),
      );
      const options = { ...suites, host: "127.0.0.1", port: await listen(server), checkServerIdentity() {} };
      const ask = pskCallback =>
        new Promise((resolve, reject) => https.get({ ...options, pskCallback }, resolve).on("error", reject));
      for (const identity of ["a" + id, "b" + id]) {
        assert.strictEqual(await text(await ask(hint => ({ identity, psk: keyFor(hint, identity) }))), "server" + id);
        assert.deepStrictEqual(calls.splice(0), [
          ["hint" + id, true],
          [identity, true],
        ]);
      }
      const wrongKey = () => ({ identity: "a", psk: keyOf("b") });
      await assert.rejects(ask(wrongKey), { message: /BAD_RECORD_MAC/ });
      server.close();
    });
  },

  async "a session skips pskCallback only with a sessionIdContext, and for its server name"() {
    const https = require("node:https");
    const suites = { ciphers: "PSK", maxVersion: "TLSv1.2" };
    const psk = Buffer.alloc(16, 1);
    const results = await race(async id => {
      const asked = [];
      const pskCallback = socket => (asked.push(socket.servername), psk);
      const server = https.createServer(
        { ...suites, pskCallback, sessionIdContext: id % 2 ? "name" : undefined },
        (req, res) => res.end(req.socket.isSessionReused() ? "resumed" : "full"),
      );
      const agent = new https.Agent({
        ...suites,
        pskCallback: () => ({ identity: "a", psk }),
        checkServerIdentity() {},
      });
      agent.getName = () => "one cache entry";
      const options = { agent, host: "127.0.0.1", port: await listen(server) };
      const handshakes = [];
      for (const servername of ["a", "a", "b"]) {
        handshakes.push(await text(await new Promise(resolve => https.get({ ...options, servername }, resolve))));
      }
      server.close();
      return `${handshakes} ${asked}`;
    });
    const unnamed = "full,full,full a,a,b";
    const named = "full,resumed,full a,b";
    assert.deepStrictEqual(results, [unnamed, named, unnamed, named]);
  },

  async "no two requests with a pskCallback have the same name in an agent"() {
    const https = require("node:https");
    const pskCallback = () => {};
    const nameOf = options => https.globalAgent.getName(options);
    // Gives the callback its number.
    nameOf({ pskCallback });
    const names = await race(() => {
      const names = [];
      const agent = { protocol: "https:", addRequest: (_, options) => names.push(nameOf(options)) };
      for (let i = 0; i < 500; i++) https.request({ agent, pskCallback });
      return names;
    });
    assert.strictEqual(new Set(names.flat()).size, 2000);
  },

  async "threads that first use a pskCallback together get the same name from an agent"() {
    const agent = new (require("node:https").Agent)();
    const callbacks = Array.from({ length: 2000 }, () => () => {});
    const progress = { next: 0 };
    const names = await race(() => {
      const names = new Map();
      // All of them work on the same callback, and none waits for one that has no core.
      for (let i; (i = Atomics.load(progress, "next")) < callbacks.length;) {
        names.set(callbacks[i], agent.getName({ pskCallback: callbacks[i] }));
        Atomics.compareExchange(progress, "next", i, i + 1);
      }
      return [...names];
    });
    for (const [pskCallback, name] of names.flat()) assert.strictEqual(agent.getName({ pskCallback }), name);
  },

  async "any thread can read _idleStart of a timer, and only its own can set it"() {
    using timer = setTimeout(() => {}, 1e6);
    const start = timer._idleStart;
    assert.strictEqual(new Thread(() => timer._idleStart).join(), start);
    refusesOtherThreads(() => (timer._idleStart = start + 1));
    assert.strictEqual(timer._idleStart, start);
    timer._idleStart = start + 2;
    assert.strictEqual(new Thread(() => timer._idleStart).join(), start + 2);
  },

  async "a PerformanceObserver refuses another thread before it changes what either observes"() {
    const { PerformanceObserver } = require("node:perf_hooks");
    function observeLookups() {
      let hasEntry = false;
      const observer = new PerformanceObserver(() => (hasEntry = true));
      observer.observe({ type: "dns" });
      async function expectEntry() {
        await require("node:dns").promises.lookup("localhost");
        await pollUntil(() => hasEntry);
        observer.disconnect();
      }
      return { observer, expectEntry };
    }
    for (const call of [it => it.observe({ entryTypes: ["net"] }), it => it.disconnect()]) {
      const ofMain = observeLookups();
      await new Thread(async () => {
        const own = observeLookups();
        assert.throws(() => call(ofMain.observer), ConcurrentAccessError);
        await own.expectEntry();
      }).asyncJoin();
      await ofMain.expectEntry();
    }
  },

  async "threads look up names and connect to them one after another"() {
    using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    const { port } = server;
    for (const step of [
      async () => assert.strictEqual((await require("node:dns").promises.lookup("localhost", 4)).address, "127.0.0.1"),
      async () => assert.notStrictEqual((await Bun.dns.lookup("localhost", { backend: "system" })).length, 0),
      async () => {
        const socket = require("node:net").connect({ host: "localhost", family: 4, port });
        await require("node:events").once(socket, "connect");
        socket.destroy();
      },
      name => tryConnecting(name, port),
    ]) {
      for (const name of hostnames) await new Thread(step, name).asyncJoin();
    }
  },

  async "a thread connects to a name that a blocked thread is looking up"() {
    using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    const { port } = server;
    async function connectOnBoth(name) {
      const own = tryConnecting(name, port);
      const state = { isDone: 0 };
      const other = new Thread(() =>
        tryConnecting(name, port).finally(() => {
          Atomics.store(state, "isDone", 1);
          Atomics.notify(state, "isDone");
        }),
      );
      Atomics.wait(state, "isDone", 0);
      await Promise.all([own, other.asyncJoin()]);
    }
    await connectOnBoth(hostnames[0]);
    await new Thread(connectOnBoth, hostnames[1]).asyncJoin();
  },

  async "a PerformanceObserver of an ended thread does not silence one of its later callbacks"() {
    const { PerformanceObserver, performance } = require("node:perf_hooks");
    function observeCalls() {
      const names = [];
      const observer = new PerformanceObserver(list => names.push(...list.getEntries().map(entry => entry.name)));
      observer.observe({ type: "function" });
      return { observer, names };
    }
    for (const [change, expected] of [
      [left => left.disconnect(), { left: [], own: ["work"] }],
      [left => left.observe({ entryTypes: ["net"] }), { left: [], own: ["work"] }],
      [(left, own) => (left.observe({ type: "function" }), own.disconnect()), { left: ["work"], own: [] }],
    ]) {
      const later = new AbortController();
      const { promise, resolve } = Promise.withResolvers();
      await new Thread(() => {
        const left = observeCalls();
        const ended = Thread.current;
        later.signal.addEventListener("abort", () => {
          const own = observeCalls();
          change(left.observer, own.observer);
          performance.timerify(function work() {})();
          setImmediate(resolve, { left: left.names, own: own.names, isHeir: Thread.current !== ended });
        });
      }).asyncJoin();
      later.abort();
      assert.deepStrictEqual(await promise, { ...expected, isHeir: true });
    }
  },

  async "a connection emits an error for the SecureContext of another thread"() {
    const [tls, https, http2] = [require("node:tls"), require("node:https"), require("node:http2")];
    const { once } = require("node:events");
    const options = JSON.parse(process.env.TLS_OPTIONS);
    const secureContext = tls.createSecureContext({ ca: options.cert });
    const agent = new https.Agent({ secureContext });
    const agentWithOptions = new https.Agent({ ca: options.cert });
    await using server = https.createServer(options, (_, res) => res.end("ok"));
    const port = await listen(server);
    const get = async agent => text((await once(https.get({ host: "127.0.0.1", port, agent }), "response"))[0]);
    await new Thread(async () => {
      for (const host of ["127.0.0.1", "localhost"]) {
        await assert.rejects(once(https.get({ host, port, agent }), "response"), refusedContext);
        await assert.rejects(once(tls.connect({ host, port, secureContext }), "connect"), refusedContext);
        const session = http2.connect(`https://${host}:${port}`, { secureContext });
        await assert.rejects(once(session, "connect"), refusedContext);
      }
      await assert.rejects(once(tls.connect({ path: "socket", secureContext }), "connect"), refusedContext);
      const wrapped = new tls.TLSSocket(new (require("node:stream").PassThrough)(), { isServer: true, secureContext });
      await assert.rejects(once(wrapped, "secure"), refusedContext);
      assert.strictEqual(await get(agentWithOptions), "ok");
    }).asyncJoin();
    assert.deepStrictEqual([await get(agent), await get(agentWithOptions)], ["ok", "ok"]);
  },

  async "a refused TLS wrap leaves the stream of another thread as it was"() {
    const [net, tls] = [require("node:net"), require("node:tls")];
    const { EventEmitter, getEventListeners, once } = require("node:events");
    const { signal } = new AbortController();
    await using server = net.createServer(socket => socket.pipe(socket));
    const port = await listen(server);
    const connected = net.connect(port, "127.0.0.1");
    await once(connected, "connect");
    const streams = [connected, net.connect(port, "127.0.0.1"), new (require("node:stream").PassThrough)()];
    const listeners = () => streams.map(stream => stream.eventNames().map(name => stream.listeners(name)));
    const before = listeners();
    const servers = [
      socket => new tls.TLSSocket(socket, { isServer: true, signal }),
      socket => tls.createServer().emit("connection", socket),
    ];
    const clients = [
      socket => tls.connect({ socket }).end("early"),
      socket => new tls.TLSSocket(socket),
      socket => new tls.TLSSocket().connect({ socket }),
      socket => require("node:https").get({ socket }),
      socket => require("node:http2").connect("https://localhost", { socket }),
      () => new net.Socket({ socket: connected }).connect(port),
    ];
    try {
      await new Thread(async () => {
        for (const stream of streams) {
          for (const wrap of servers) assert.throws(() => wrap(stream), ConcurrentAccessError);
          for (const wrap of clients) await assert.rejects(once(wrap(stream), "close"), ConcurrentAccessError);
        }
        assert.deepStrictEqual(getEventListeners(signal, "abort"), []);
      }).join();
      assert.deepStrictEqual(listeners(), before);
      for (const stream of streams) assert.strictEqual((await stream.end("plain").toArray()).join(""), "plain");
    } finally {
      for (const stream of streams) stream.destroy();
    }

    const withoutOwner = new EventEmitter();
    for (const name of ["read", "write", "pipe", "pause", "resume", "end", "destroy"]) withoutOwner[name] = () => {};
    await new Thread(() => void new tls.TLSSocket(withoutOwner, { isServer: true }).destroy()).asyncJoin();
  },

  async "a refused TLS wrap after a FIN, with pauseOnConnect, and on a reused socket"() {
    const [net, tls] = [require("node:net"), require("node:tls")];
    const { once } = require("node:events");
    const { Duplex } = require("node:stream");
    await using plain = net.createServer(socket => socket.end("unread"));
    await using secure = tls.createServer(JSON.parse(process.env.TLS_OPTIONS), it => it.on("error", () => {}).resume());
    const port = await listen(secure);
    const socket = net.connect(await listen(plain), "127.0.0.1");
    await pollUntil(() => socket._readableState.ended);
    await new Thread(async () => {
      const paused = tls.connect({ socket, pauseOnConnect: true });
      paused.write("early");
      await assert.rejects(once(paused, "close"), ConcurrentAccessError);
      assert(paused.errored instanceof ConcurrentAccessError);

      const own = net.connect(port, "127.0.0.1");
      const transport = new Duplex({ read() {}, write: (chunk, _, done) => void own.write(chunk, done) });
      own.on("data", chunk => transport.push(chunk));
      let destroys = 0;
      transport.destroy = () => destroys++;
      try {
        const reused = tls.connect({ socket: transport, rejectUnauthorized: false });
        await once(reused, "secureConnect");
        await once(reused.destroy(), "close");
        const before = destroys;
        await assert.rejects(once(reused.connect({ socket }), "close"), ConcurrentAccessError);
        assert.strictEqual(destroys, before);
      } finally {
        own.destroy();
      }
    })
      .asyncJoin()
      .finally(() => socket.destroy());
    assert.strictEqual(socket.listenerCount("error"), 0);
  },

  async "TLS runs over a thread's own socket, whatever stream of another thread is named"() {
    const [net, tls] = [require("node:net"), require("node:tls")];
    const { text } = require("node:stream/consumers");
    await using server = tls.createServer(JSON.parse(process.env.TLS_OPTIONS), socket => socket.end("ok"));
    const port = await listen(server);
    const [forwarder, unused] = [new (require("node:stream").Duplex)(), new net.Socket()];
    const options = { rejectUnauthorized: false };
    await new Thread(async () => {
      const own = net.connect(port, "127.0.0.1");
      for (const name of ["on", "once", "removeListener", "write", "end", "pause", "resume", "destroy"])
        forwarder[name] = own[name].bind(own);
      assert.strictEqual(await text(tls.connect({ ...options, socket: forwarder })), "ok");
      const client = new tls.TLSSocket(undefined, { socket: unused });
      assert.strictEqual(await text(client.connect({ ...options, socket: net.connect(port, "127.0.0.1") })), "ok");
    }).asyncJoin();
  },

  async "an SNICallback cannot select the SecureContext of another thread"() {
    const tls = require("node:tls");
    const { once } = require("node:events");
    const options = JSON.parse(process.env.TLS_OPTIONS);
    const context = tls.createSecureContext(options);
    await new Thread(async () => {
      for (const { createServer } of [tls, require("node:https")]) {
        for (const SNICallback of [(_, done) => done(null, context), (_, done) => setImmediate(done, null, context)]) {
          await using server = createServer({ ...options, SNICallback });
          const port = await listen(server);
          const client = tls.connect({ host: "127.0.0.1", port, servername: "a", rejectUnauthorized: false });
          const [[{ name, message }]] = await Promise.all([
            once(server, "tlsClientError"),
            assert.rejects(once(client, "secureConnect"), { code: "ECONNRESET" }),
          ]);
          assert.deepStrictEqual({ name, message }, refusedContext);
        }
      }
    }).asyncJoin();

    // It is the thread of the server that counts.
    await using server = tls.createServer({ SNICallback: (_, done) => new Thread(done, null, context).join() });
    const port = await listen(server);
    const client = tls.connect({ host: "127.0.0.1", port, servername: "a", rejectUnauthorized: false });
    await once(client, "secureConnect").finally(() => client.end());
  },

  async "a server does not listen without a SecureContext that was added to it"() {
    const tls = require("node:tls");
    const { once } = require("node:events");
    const options = JSON.parse(process.env.TLS_OPTIONS);
    const context = tls.createSecureContext(options);
    await new Thread(async () => {
      for (const { createServer } of [tls, require("node:https")]) {
        for (const host of ["127.0.0.1", "localhost"]) {
          const server = createServer(options);
          server.addContext("a", context);
          try {
            await assert.rejects(once(server.listen(0, host), "listening"), refusedContext);
            assert.deepStrictEqual([server.listening, server.address()], [false, null]);
            server.addContext("a", options);
            await once(server.listen(0, host), "listening");
            assert.throws(() => server.addContext("a", context), refusedContext);
            refusesOtherThreads(() => server.addContext("a", options));
            server.addContext("b", { ...options, context: options });
            await once(server.close(), "close");
            await once(server.listen(0, host), "listening");
          } finally {
            server.close();
          }
        }
      }
    }).asyncJoin();
  },

  async "node:https servers and the global agent"() {
    await serveAndAskFromEveryThread(require("node:https"), JSON.parse(process.env.TLS_OPTIONS));
  },

  async "node:zlib"() {
    const zlib = require("node:zlib");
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
    });
  },

  async "node:util, node:path, node:url and node:readline"() {
    await race(async id => {
      const util = require("node:util");
      const url = require("node:url");
      const word = Buffer.alloc(id + 1, "x").toString();
      const styled = "\x1b[107m" + word + "\x1b[49m";
      for (let i = 0; i < 200; i++) {
        assert.strictEqual(util.styleText("bgWhiteBright", word, { validateStream: false }), styled);
        assert.strictEqual(util.stripVTControlCharacters(styled), word);
        assert.strictEqual(util.inspect(new Set([word + "\n"])), "Set(1) { '" + word + "\\n' }");
        assert.strictEqual(url.format({ protocol: "http:", host: "h", auth: "\xff" + id }), `http://%C3%BF${id}@h`);
        assert.strictEqual(url.pathToFileURL(`/${word}#?#`, { windows: false }).href, `file:///${word}%23%3F%23`);
        assert(require("node:path").matchesGlob("a." + word, "*." + word));
      }
      const input = new (require("node:stream").PassThrough)().end(Buffer.alloc(2000 * (id + 2), word + "\n"));
      const lines = await Array.fromAsync(require("node:readline").createInterface({ input }));
      assert.deepStrictEqual(lines, Array(2000).fill(word));
    });
  },

  async "another thread cannot listen for the lines of a readline interface"() {
    const { PassThrough } = require("node:stream");
    const adders = ["on", "addListener", "once", "prependListener", "prependOnceListener"];
    const refusesListeners = lines =>
      refusesOtherThreads(
        () => lines[Symbol.asyncIterator](),
        () => require("node:events").on(lines, "line"),
        ...adders.map(name => () => lines[name]("line", () => {})),
      );
    await race(async () => {
      for (const { createInterface } of [require("node:readline"), require("node:readline/promises")]) {
        const lines = createInterface({ input: new PassThrough().end("a\nb\n") });
        refusesListeners(lines);
        assert.strictEqual(lines.listenerCount("line"), 0);
        assert.strictEqual(new Thread(() => lines.on("close", () => {})).join(), lines);
        const heard = [];
        lines.pause();
        refusesListeners(lines);
        lines.on("line", line => heard.push(line)).resume();
        await require("node:events").once(lines, "close");
        assert.deepStrictEqual(heard, ["a", "b"]);
        refusesListeners(lines);
      }
    });
    require("node:fs").writeFileSync("lines", "a\nb\n");
    const lines = (await require("node:fs/promises").open("lines")).readLines();
    refusesListeners(lines);
    const iterator = lines[Symbol.asyncIterator]();
    assert.strictEqual((await iterator.next()).value, "a");
    refusesOtherThreads(
      () => iterator.next(),
      () => iterator.return(),
      () => iterator.throw(new Error()),
    );
    refusesListeners(lines);
    assert.deepStrictEqual(await Array.fromAsync(lines), ["b"]);
  },

  async "a loop over the lines of a readline interface outlives its thread"() {
    for (const last of ["b", undefined]) {
      const job = Promise.withResolvers();
      const heard = [];
      async function read() {
        const input = new (require("node:stream").PassThrough)().end("a\nb\nc\n");
        for await (const line of require("node:readline").createInterface({ input })) {
          await job.promise;
          heard.push(line);
          if (line === last) break;
        }
      }
      const { loop } = await new Thread(() => ({ loop: read() })).asyncJoin();
      job.resolve();
      await loop;
      assert.strictEqual(heard.join(""), last ? "ab" : "abc");
    }
    const rest = Promise.withResolvers();
    const unfinished = await new Thread(() => {
      const input = require("node:stream").Readable.from(["a\n", rest.promise]);
      return require("node:readline").createInterface({ input })[Symbol.asyncIterator]();
    }).asyncJoin();
    assert.strictEqual((await unfinished.next()).value, "a");
    const waiting = unfinished.next();
    rest.resolve("b\n");
    assert.strictEqual((await waiting).value, "b");
  },

  async "no built-in module changes the stack traces of other threads"() {
    // Or each thread would have its own copies.
    for (const writable of [false, true])
      Object.defineProperties(Error, { stackTraceLimit: { writable }, prepareStackTrace: { writable } });
    const { stackTraceLimit, prepareStackTrace } = Error;
    await race(function caller() {
      for (let i = 0; i < 100; i++) {
        assert.throws(() => assert.deepStrictEqual([i], []), assert.AssertionError);
        assert.strictEqual(require("node:util").getCallSites(1)[0].functionName, "caller");
        assert.strictEqual(Error.stackTraceLimit, stackTraceLimit);
        assert.strictEqual(Error.prepareStackTrace, prepareStackTrace);
      }
    });
  },

  async "node:fs streams and file handles"() {
    await race(async id => {
      const fs = require("node:fs");
      await require("node:stream/promises").pipeline([id + "a", id + "b"], fs.createWriteStream(id + ".txt"));
      const handle = await fs.promises.open(id + ".txt");
      assert.strictEqual(await text(handle.createReadStream()), id + "a" + id + "b");
    });
  },

  async "every thread is the first to call a native function"() {
    const predicates = Object.values(require("node:util/types")).filter(value => typeof value === "function");
    const arrived = new Int32Array(new SharedArrayBuffer(4));
    await race(id => {
      predicates.forEach((predicate, i) => {
        Atomics.add(arrived, 0, 1);
        for (let spins = 0; spins < 100_000 && Atomics.load(arrived, 0) < (i + 1) * 4; spins++);
        assert.strictEqual(predicate(id), false);
      });
    });
  },

  async "Readable.from() of events that another thread emits"() {
    const { EventEmitter, on, once } = require("node:events");
    const emitter = new EventEmitter();
    const seen = [];
    const readable = require("node:stream").Readable.from(on(emitter, "x", { close: ["end"] }));
    readable.on("data", ([value]) => seen.push([value, Thread.current.id]));
    await new Promise(setImmediate);
    new Thread(() => (emitter.emit("x", 1), emitter.emit("x", 2), emitter.emit("end")));
    await once(readable, "close");
    assert.strictEqual(seen.join(" "), "1,0 2,0");
  },

  async "Readable.from() of what other threads settle"() {
    const { Readable } = require("node:stream");
    const error = new Error("rejected");
    function* promises(count, error) {
      for (let i = 0; i < count; i++) yield fromThread("abc"[i]);
      if (error) yield fromThread(error, "reject");
    }
    await race(async () => {
      for (const source of [yieldOnThreads(), promises(3)])
        assert.strictEqual(await text(Readable.from(source)), "abc");
      for (const source of [yieldOnThreads(error), promises(0, error), promises(2, error)])
        await assert.rejects(text(Readable.from(source)), error);
      const closesElsewhere = { [Symbol.asyncIterator]: () => ({ return: () => fromThread({}) }) };
      await new Promise(resolve => Readable.from(closesElsewhere).on("close", resolve).destroy());
    });
  },

  async "pipeline() of what other threads settle"() {
    const { Writable, promises } = require("node:stream");
    const error = new Error("rejected");
    await race(async () => {
      let seen = "";
      const node = () => new Writable({ write: (chunk, _, done) => ((seen += chunk), done()) });
      const web = () => new WritableStream({ write: chunk => void (seen += chunk) });
      for (const create of [node, web]) {
        await promises.pipeline(yieldOnThreads(), create());
        await assert.rejects(promises.pipeline(yieldOnThreads(error), create()), error);
      }
      assert.strictEqual(seen, "abcabcabcabc");
      assert.strictEqual(await promises.pipeline(fromThread("promise"), text), "promise");
      assert.strictEqual(await promises.pipeline([], () => fromThread("result")), "result");
      await assert.rejects(
        promises.pipeline([], () => fromThread(error, "reject")),
        error,
      );
    });
    const http2 = require("node:http2");
    const server = http2.createServer((_, response) => promises.pipeline(yieldOnThreads(), response));
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const client = http2.connect("http://127.0.0.1:" + server.address().port);
    assert.strictEqual(await text(client.request()), "abc");
    client.close();
    server.close();
  },

  async "a thread hears of an abort that a module has seen since the thread's own check"() {
    const { EventEmitter, once } = require("node:events");
    const fs = require("node:fs");
    const { PassThrough } = require("node:stream");
    const { aborted, promisify } = require("node:util");
    const ignore = () => {};
    const uses = {
      setTimeout: signal => require("node:timers/promises").setTimeout(1e9, null, { signal }).catch(ignore),
      once: signal => once(new EventEmitter(), "never", { signal }).catch(ignore),
      stream: signal => new PassThrough({ signal }).on("error", ignore),
      socket: signal => new (require("node:net").Socket)({ signal }).on("error", ignore),
      aborted: signal => aborted(signal, uses),
      stat: signal => fs.stat("missing", { signal }, ignore),
      writeFile: signal => fs.promises.writeFile("unwritten", ["a"], { signal }).catch(ignore),
      question(signal) {
        const lines = require("node:readline").createInterface({ input: new PassThrough() });
        promisify(lines.question).call(lines, "", { signal }).catch(ignore);
      },
    };
    const heard = [];
    for (const [name, use] of Object.entries(uses)) {
      const controller = new AbortController();
      await new Thread(signal => {
        signal.throwIfAborted();
        new Thread(() => controller.abort()).join();
        use(signal);
        signal.addEventListener("abort", () => heard.push(name));
      }, controller.signal).asyncJoin();
      // One that has not been told otherwise gets no event.
      await new Thread(signal => {
        use(signal);
        signal.addEventListener("abort", () => heard.push("late " + name));
      }, controller.signal).asyncJoin();
    }
    assert.deepStrictEqual(heard, Object.keys(uses));
  },

  async "readable.map() to what other threads settle"() {
    const { Readable } = require("node:stream");
    const error = new Error("rejected");
    const letters = () => Readable.from([..."abcdefgh"]);
    await race(async () => {
      for (const concurrency of [1, 3])
        assert.strictEqual(await text(letters().map(value => fromThread(value), { concurrency })), "abcdefgh");
      assert.strictEqual(await text(letters().filter(value => fromThread(value < "c"))), "ab");
      assert.strictEqual(
        await text(
          letters()
            .take(2)
            .flatMap(() => yieldOnThreads()),
        ),
        "abcabc",
      );
      assert.strictEqual(
        await text(
          letters()
            .take(1)
            .flatMap(() => fromThread(letters())),
        ),
        "abcdefgh",
      );
      await assert.rejects(text(letters().map(() => fromThread(error, "reject"))), error);
      assert.strictEqual(await letters().find(value => fromThread(value > "c")), "d");
    });
    for (let round = 0; round < 100; round++) {
      const results = [0, 1, 2, 3].map(() => Promise.withResolvers());
      const source = new Readable({ objectMode: true });
      for (const value of [0, 1, 2, 3, null]) source.push(value);
      const mapped = source.map(id => results[id].promise, { concurrency: 4 }).toArray();
      await new Promise(setImmediate);
      await race(id => results[id].resolve(id));
      assert.deepStrictEqual(await mapped, [0, 1, 2, 3]);
    }
    // Even with nothing more to read, it ends on the stream's thread.
    for (const consume of [
      fn => letters().some(fn),
      fn => letters().some(async value => (await fn()) && value === "b", { concurrency: 2 }),
      fn => Readable.from([0]).forEach(fn, { concurrency: 2 }),
    ]) {
      const { promise, resolve } = Promise.withResolvers();
      const finisher = consume(() => promise).then(() => Thread.current.id);
      await new Promise(setImmediate);
      new Thread(resolve, true).join();
      assert.strictEqual(await finisher, 0);
    }
  },

  async "threads that read process.umask() leave it as it is"() {
    const fs = require("node:fs");
    function modeOfNewFile() {
      fs.writeFileSync("file", "");
      const { mode } = fs.statSync("file");
      fs.unlinkSync("file");
      return mode;
    }
    const inherited = process.umask();
    assert.strictEqual(process.umask(0o027), inherited);
    const [mask, mode, state] = [process.umask(), modeOfNewFile(), { isDone: false }];
    await race(id => {
      try {
        if (id === 0) for (let i = 0; i < 200; i++) assert.strictEqual(modeOfNewFile(), mode);
        else for (let i = 0; i < 5000 || !state.isDone; i++) assert.strictEqual(process.umask(), mask);
      } finally {
        state.isDone = true;
      }
    });
  },

  async "threads share a FileHandle"() {
    const handle = await require("node:fs/promises").open("shared.txt", "w+");
    let closes = 0;
    handle.on("close", () => closes++);
    await race(id => Promise.all(Array.from({ length: 500 }, (_, i) => handle.write(String(id), i * 4 + id))));
    // By its name: on Windows, concurrent writes at positions move the handle's own.
    assert.strictEqual(require("node:fs").readFileSync("shared.txt", "utf8"), Buffer.alloc(2000, "0123").toString());
    await race(() => handle.close());
    assert.deepStrictEqual([handle.fd, closes], [-1, 1]);
  },

  async "a FileHandle closes the streams of other threads"() {
    const fs = require("node:fs");
    fs.writeFileSync("lines.txt", "a\nb\n");
    for (const use of [
      handle => text(handle.createReadStream({ autoClose: false })),
      handle => Array.fromAsync(handle.readLines({ autoClose: false })),
      handle => new Promise(resolve => handle.createWriteStream({ autoClose: false }).write("c", resolve)),
    ]) {
      for (const closesOnMain of [true, false]) {
        const handle = await fs.promises.open("lines.txt", "r+");
        await (closesOnMain ? new Thread(use, handle).asyncJoin() : use(handle));
        const closing = closesOnMain && handle.close();
        await new Thread(() => closing || handle.close()).asyncJoin();
        assert.strictEqual(handle.fd, -1);
        await handle.close();
      }
    }
    const handle = await fs.promises.open("lines.txt");
    const reader = handle.readableWebStream().getReader();
    new Thread(() => handle.close()).join();
    assert.strictEqual(handle.fd, -1);
    await reader.closed;
  },

  async "a FileHandle call that loses to another thread's close() fails as a later call does"() {
    const writers = new Map();
    const writerOf = handle => writers.getOrInsertComputed(handle, () => handle.writer());
    const sources = new Map();
    const calls = {
      "write": handle => handle.write("text"),
      "pull": handle => Array.fromAsync(sources.getOrInsertComputed(handle, () => handle.pull())),
      "pullSync": handle => Array.from(handle.pullSync()),
      "writer.write": handle => writerOf(handle).write("text"),
      "writer.writev": handle => writerOf(handle).writev(["text"]),
      "writer.writeSync": handle => writerOf(handle).writeSync("text"),
      "writer.writevSync": handle => writerOf(handle).writevSync(["text"]),
    };
    const methods = `appendFile chmod chown createReadStream createWriteStream datasync read readableWebStream
      readFile readv stat sync truncate utimes writeFile writev`;
    for (const method of methods.split(/\s+/)) calls[method] = handle => handle[method]();
    function failureOf(call, handle) {
      const describe = (how, { name, code, syscall, message }) => `${how} ${name} ${code} ${syscall} ${message}`;
      try {
        return Promise.resolve(call(handle)).then(assert.fail, error => describe("rejects", error));
      } catch (error) {
        return describe("throws", error);
      }
    }
    const [racing, later] = [{}, {}];
    for (const [name, call] of Object.entries(calls)) {
      const handle = await require("node:fs/promises").open("closed.txt", "w+");
      const kRef = Object.getOwnPropertySymbols(Object.getPrototypeOf(handle)).find(key => key.description === "kRef");
      // Closes it after the method has found it open.
      handle[kRef] = (...args) => {
        delete handle[kRef];
        new Thread(() => handle.close()).join();
        handle[kRef](...args);
      };
      racing[name] = await failureOf(call, handle);
      later[name] = await failureOf(call, handle);
      assert.strictEqual(handle.fd, -1);
      // This needs the handle's lock.
      await new Thread(() => handle.close()).asyncJoin();
    }
    assert.deepStrictEqual(racing, later);
  },

  async "close() of a FileHandle goes ahead while its caller is blocked"() {
    const handle = await require("node:fs/promises").open("pending.txt", "w+");
    const state = { step: 0 };
    const reader = new Thread(() => {
      const read = handle.read(Buffer.alloc(1), 0, 1, 0);
      Atomics.store(state, "step", 1);
      Atomics.notify(state, "step");
      Atomics.wait(state, "step", 1);
      return read;
    });
    Atomics.wait(state, "step", 0);
    const closed = handle.close();
    await new Promise(setImmediate);
    Atomics.store(state, "step", 2);
    Atomics.notify(state, "step");
    reader.join();
    assert.strictEqual(handle.fd, -1);
    await closed;
  },

  async "node:diagnostics_channel"() {
    const channels = await race(id => {
      const dc = require("node:diagnostics_channel");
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
    assert(!require("node:diagnostics_channel").hasSubscribers("shared"));
    const { subscribe, unsubscribe, bindStore } = require("node:diagnostics_channel").Channel.prototype;
    assert.deepStrictEqual([subscribe.length, bindStore.length, unsubscribe.call(undefined)], [1, 2, false]);
    const heard = [];
    const proxied = require("node:diagnostics_channel").channel("proxied");
    proxied.subscribe(() => heard.push(1));
    new Proxy(proxied, {}).subscribe(() => heard.push(2));
    proxied.publish();
    assert.deepStrictEqual(heard, [1, 2]);
  },

  async "process.finalization keeps what each thread registers and drops what it unregisters"() {
    const all = await race(id => {
      const own = { kept: [], ran: [] };
      const register = id % 2 ? process.finalization.register : process.finalization.registerBeforeExit;
      for (let i = 0; i < 100; i++) {
        const stays = {},
          goes = {};
        own.kept.push(stays, goes);
        register(stays, () => own.ran.push(i));
        register(goes, () => own.ran.push("unregistered"));
        process.finalization.unregister(goes);
      }
      return own;
    });
    process.on("exit", () => {
      for (const { ran } of all) assert.deepStrictEqual(ran, [...Array(100).keys()]);
    });
  },

  async "a destroyed ZIP archive closes its sources while another thread makes entries"() {
    process.removeAllListeners("warning");
    const { ZipEntry, createZipArchive } = require("node:zlib");
    const { Readable } = require("node:stream");
    const make = () => ZipEntry.createSymlink("link", "target");
    const destroy = entries => new Promise(resolve => createZipArchive(entries()).on("close", resolve).destroy());

    const sources = Array.from({ length: 24 }, () => new Readable({ read() {} }));
    await destroy(function* () {
      for (const entry of sources.map((source, i) => ZipEntry.createStream("file" + i, source))) {
        new Thread(make).join();
        yield entry;
      }
    });
    assert.strictEqual(sources.filter(source => !source.destroyed).length, 0);

    // It gives up on an iterator without an end, whichever thread makes the entries.
    for (const next of [make, () => new Thread(make).join()]) {
      let taken = 0;
      await destroy(function* () {
        while (taken++ < 100) yield next();
      });
      assert.strictEqual(taken, 16);
    }

    let left = 24;
    await destroy(function* () {
      for (const entry of new Thread(() => Array.from({ length: 24 }, make)).join()) {
        left--;
        yield entry;
      }
    });
    assert.strictEqual(left, 0);
  },

  async "a trace category is enabled for as long as any thread has enabled it"() {
    const { createTracing, getEnabledCategories } = require("node:trace_events");
    const toggle = times => {
      const tracing = createTracing({ categories: Array(20).fill("app") });
      for (let i = 0; i < times; i++) {
        tracing.enable();
        assert.strictEqual(getEnabledCategories(), "app");
        tracing.disable();
      }
    };
    toggle(1);
    await race(() => toggle(200));
    assert.strictEqual(getEnabledCategories(), undefined);
  },

  async "vm modules get distinct default identifiers"() {
    const { SyntheticModule } = require("node:vm");
    const all = await race(() => Array.from({ length: 1500 }, () => new SyntheticModule([], () => {}).identifier));
    assert.strictEqual(new Set(all.flat()).size, 6000);
  },

  async "vm modules of one context get distinct default identifiers"() {
    const { createContext, SyntheticModule } = require("node:vm");
    const identifierIn = context => new SyntheticModule([], () => {}, { context }).identifier;
    const upTo = length => Array.from({ length }, (_, id) => `vm:module(${id})`).sort();

    const context = createContext({});
    const all = await race(() => Array.from({ length: 1500 }, () => identifierIn(context)));
    assert.deepStrictEqual(all.flat().sort(), upTo(6000));

    // No thread goes on until all have found that the context has no counter yet.
    const gate = { waiting: 4 };
    function defineProperty(...args) {
      if (Atomics.sub(gate, "waiting", 1) === 1) Atomics.notify(gate, "waiting");
      for (let waiting; (waiting = Atomics.load(gate, "waiting")) > 0;) Atomics.wait(gate, "waiting", waiting);
      return Reflect.defineProperty(...args);
    }
    const fresh = createContext(new Proxy({}, { defineProperty }));
    const first = await race(() => identifierIn(fresh));
    assert.deepStrictEqual([...first.sort(), identifierIn(fresh)], upTo(5));

    // As without threads, the counter can be inherited, or not be a number.
    const parent = createContext({});
    assert.deepStrictEqual([parent, createContext({ __proto__: parent })].map(identifierIn), upTo(2));
    const answersText = createContext(new Proxy({}, { get: () => "7" }));
    assert.deepStrictEqual([answersText, answersText].map(identifierIn), ["vm:module(7)", "vm:module(7)"]);
  },

  async "url.parse() warns once"() {
    const { parse } = require("node:url");
    const counts = { DEP0169: 0, ready: 0 };
    process.emitWarning = (_, __, code) => Atomics.add(counts, code, 1);
    await race(() => {
      Atomics.add(counts, "ready", 1);
      while (Atomics.load(counts, "ready") < 4);
      parse("http://a/");
    });
    assert.strictEqual(counts.DEP0169, 1);
  },

  async "a warning is not repeated while another thread emits it"() {
    const url = require("node:url");
    const response = require("node:http2").Http2ServerResponse.prototype;
    process.emitWarning = () => {};
    url.parse("http://a/");
    for (const warn of [
      () => url.parse("http://a:b/"),
      () => response.statusMessage,
      () => require("node:net")._setSimultaneousAccepts(),
      () => require("node:tty").WriteStream.prototype.getColorDepth({ FORCE_COLOR: "1", NO_COLOR: "1" }),
    ]) {
      let count = 0;
      process.emitWarning = () => ++count === 1 && new Thread(warn).join();
      warn();
      assert.strictEqual(count, 1, String(warn));
    }
  },

  async "a deprecation code warns once"() {
    const { deprecate } = require("node:util");
    const warnings = [];
    process.emitWarning = message => {
      if (warnings.push(message) > 1) return;
      new Thread(() => {
        deprecate(() => {}, "same code", "A")();
        deprecate(() => {}, "other code", "B")();
        deprecate(() => {}, "no code")();
      }).join();
    };
    deprecate(() => {}, "first", "A")();
    assert.deepStrictEqual(warnings, ["first", "other code", "no code"]);
  },

  async "os.tmpdir converts to the path while other threads call it"() {
    const os = require("node:os");
    const { tmpdir } = os;
    await race(() => {
      for (let i = 0; i < 1000; i++) assert.strictEqual(`${os.tmpdir}`, tmpdir());
    });
  },

  async "v8.cachedDataVersionTag() covers the flags that every thread has set"() {
    const v8 = require("node:v8");
    await race(() => {
      for (let i = 0; i < 300; i++) {
        const before = v8.cachedDataVersionTag();
        v8.setFlagsFromString("--x");
        assert.notStrictEqual(v8.cachedDataVersionTag(), before);
      }
    });
  },

  async "the first undici.getGlobalDispatcher() does not undo what another thread sets"() {
    const { Dispatcher, getGlobalDispatcher, setGlobalDispatcher } = require("undici");
    const own = new Dispatcher();
    let setter;
    const setOnce = () => void (setter ??= new Thread(setGlobalDispatcher, own)).join();
    // The constructor assigns this, in case the call makes a default one.
    Object.defineProperty(Dispatcher.prototype, "_maxListeners", { set: setOnce });
    getGlobalDispatcher();
    setOnce();
    assert(getGlobalDispatcher() === own);
  },

  async "the first fs.glob() of a thread does not disturb one that is under way"() {
    const fs = require("node:fs");
    fs.mkdirSync("a/b", { recursive: true });
    fs.writeFileSync("a/b/c.txt", "");
    const state = { step: 0 };
    const advance = () => (Atomics.add(state, "step", 1), Atomics.notify(state, "step"));
    process.env = {
      ...process.env,
      // minimatch reads it while it is evaluated.
      get __MINIMATCH_TESTING_PLATFORM__() {
        if (Thread.current.id !== 0) (advance(), Atomics.wait(state, "step", 1));
        return undefined;
      },
    };
    const slow = new Thread(() => fs.globSync("**/*.txt"));
    await pollUntil(() => Atomics.load(state, "step") === 1);
    const found = fs.globSync("**/*.txt", { exclude: () => (advance(), slow.join(), false) });
    assert.deepStrictEqual([found, slow.join()], Array(2).fill([require("node:path").normalize("a/b/c.txt")]));
  },

  async "a Console whose stream refuses a thread warns on stderr"() {
    const fs = require("node:fs");
    const output = fs.createWriteStream("log");
    const log = new (require("node:console").Console)(output);
    process.on("warning", warning => output.write(warning.message));
    if (process.argv[3] === "exit") {
      process.on("exit", () => log.log("refused"));
      await new Thread(() => process.exit(0)).asyncJoin();
    } else if (process.argv[3] === "uncaughtException") {
      process.on("uncaughtException", error => log.error(error));
      await new Thread(() => void setTimeout(assert.fail)).asyncJoin();
    } else {
      await race(id => id !== 0 && (log.log("refused"), log.error("refused")));
    }
    log.log("own");
    await require("node:events").once(output.end(), "close");
    assert.strictEqual(fs.readFileSync("log", "utf8"), "own\n");
  },

  async "a Console does not warn of other errors, or when warnings are off"() {
    const { Console } = require("node:console");
    const { PassThrough, Writable } = require("node:stream");
    for (const ignored of [new Error(), null]) {
      const write = () => {
        throw ignored;
      };
      new Thread(() => new Console(new Writable({ write })).log("")).join();
    }
    const stdout = new PassThrough();
    refusesOtherThreads(() => new Console({ stdout, ignoreErrors: false }).log(""));
    process.removeAllListeners("warning");
    new Thread(() => new Console(stdout).log("")).join();
    assert.deepStrictEqual([stdout.read(), stdout.listenerCount("error")], [null, 0]);
  },

  async "util.aborted() removes the listener of an ended thread once its resource is collected"() {
    const { aborted } = require("node:util");
    const controller = new AbortController();
    let collected = 0;
    const registry = new FinalizationRegistry(() => collected++);
    for (let i = 0; i < 40; i++) new Thread(() => registry.register(aborted(controller.signal, {}), i)).join();
    const [kept] = new Thread(() => [aborted(controller.signal, controller)]).join();
    // Not in pollUntil(), which would collect in a microtask: the stack frame that it enters script from can hold what an
    // earlier microtask has left there, such as the callback of the last cleanup. A timer has no such frame.
    const timer = setInterval(() => Bun.gc(true), 1);
    await pollUntil(() => collected === 40).finally(() => clearInterval(timer));
    registry.unregister(controller);
    controller.abort();
    await kept;
  },

  async "pipe() and pipeline() refuse the stream of another thread before they connect anything"() {
    const { PassThrough, Readable, Stream, compose, pipeline, promises } = require("node:stream");
    const [ofMain, webSink, webTransform] = [new PassThrough(), new WritableStream(), new TransformStream()];
    const listenedTo = ofMain.eventNames();
    const written = [];
    const legacy = Object.assign(new Stream(), { writable: true, write: chunk => written.push(chunk) });
    async function* copy(chunks) {
      yield* chunks;
    }
    await new Thread(async () => {
      const [source, sink] = [Readable.from(["a"]), new PassThrough()];
      assert.throws(() => source.pipe(ofMain), ConcurrentAccessError);
      assert.throws(() => compose(source, ofMain), ConcurrentAccessError);
      for (const streams of [
        [source, ofMain],
        [source, copy, ofMain],
        [source, ofMain, sink],
        [ofMain, copy, sink],
        [source, webSink],
        [source, webTransform, sink],
      ]) {
        assert.throws(() => pipeline(...streams, assert.fail), ConcurrentAccessError);
        for (const end of [true, false])
          await assert.rejects(promises.pipeline(streams, { end }), ConcurrentAccessError);
      }
      await promises.pipeline(source, new TransformStream(), legacy, { end: false });
    }).asyncJoin();
    assert.deepStrictEqual([written, ofMain.eventNames()], [["a"], listenedTo]);
    assert.strictEqual(await text(ofMain.end("b")), "b");
  },

  async "pipes to stdout through streams of the main thread"() {
    const { PassThrough, Readable, Writable, promises } = require("node:stream");
    class Log extends Writable {
      write(chunk) {
        require("node:fs").writeSync(1, chunk);
        return true;
      }
    }
    const log = new Log();
    const withOwnEnd = Object.assign(new Log({ autoDestroy: false }), { end: () => withOwnEnd.emit("finish") });
    const withOwnIterator = Object.assign(new Readable(), {
      [Symbol.asyncIterator]: () => Readable.from(["f"]).iterator(),
      destroy() {},
    });
    const terminal = new (require("node:tty").WriteStream)(1);
    for (const use of [
      () => void Readable.from(["a", "b"]).pipe(log, { end: false }),
      () => promises.pipeline(Readable.from(["c"]), log, { end: false }),
      () => promises.pipeline(Readable.from(["d"]), withOwnEnd),
      () => {
        const endless = new PassThrough();
        promises.pipeline(endless, log);
        endless.write("e");
      },
      () => promises.pipeline(withOwnIterator, async chunks => log.write(await text(chunks))),
      () => void Readable.from(["g"]).pipe(terminal, { end: false }),
    ])
      await new Thread(use).asyncJoin();
  },

  async "pipe() refuses each built-in write() of another thread"() {
    const { once } = require("node:events");
    const { Readable } = require("node:stream");
    const [http, http2] = [require("node:http"), require("node:http2")];
    const [server, server2] = [http.createServer(), http2.createServer()];
    const request = http.get({ host: "127.0.0.1", port: await listen(server), agent: false });
    const [, response] = await once(server, "request");
    const session = http2.connect("http://127.0.0.1:" + (await listen(server2)));
    const stream = session.request().resume();
    const [, response2] = await once(server2, "request");
    const child = require("node:child_process").spawn(process.execPath, ["--version"], {
      env: { ...process.env, BUN_BE_BUN: "1" },
    });
    const destinations = [request, request.socket, response, stream, response2, child.stdin];
    refusesOtherThreads(...destinations.map(destination => () => Readable.from(["a"]).pipe(destination)));
    response.end();
    response2.end();
    await Promise.all([request, stream, child].map(emitter => once(emitter, "close")));
    for (const open of [session, server, server2]) open.close();
  },

  async "node:domain"() {
    await race(() => {
      const domain = require("node:domain");
      const own = domain.create();
      for (let i = 0; i < 500; i++) assert(own.run(() => domain.active === own && process.domain === own));
      assert.strictEqual(domain.active, null);
    });
  },

  async "a transaction whose callback waits for another thread is committed"() {
    const sql = new Bun.SQL(":memory:");
    const { promise, resolve } = Promise.withResolvers();
    const id = await sql.begin(async transaction => {
      await transaction`CREATE TABLE made AS SELECT 1 AS one`;
      setImmediate(() => new Thread(resolve));
      await promise;
      await transaction`UPDATE made SET one = 2`;
      return Thread.current.id;
    });
    assert.strictEqual(id, 0);
    assert.deepStrictEqual([...(await sql`SELECT one FROM made`)], [{ one: 2 }]);
  },

  async "a Thread returns a shell command that has not started"() {
    const fs = require("node:fs");
    await race(async id => {
      let command;
      const thread = new Thread(() => (command = Bun.$`echo once >> ${"out" + id}`));
      const [first, second] = await Promise.all([thread.asyncJoin(), thread.asyncJoin()]);
      assert.deepStrictEqual([first.exitCode, second === first, thread.join() === command], [0, true, true]);
      assert.strictEqual(fs.readFileSync("out" + id, "utf8"), "once\n");
      await assert.rejects(new Thread(() => Bun.$`exit 3`).asyncJoin(), { exitCode: 3 });
    });
    // `then()` reads this before it adds its handlers.
    const failing = new Thread(() => Bun.$`exit 3`).join();
    Object.defineProperty(failing, "constructor", { get: () => (Bun.sleepSync(100), Promise) });
    const handled = failing.catch(error => error.exitCode);
    assert.strictEqual(await new Thread(() => handled).asyncJoin(), 3);
    const ofMain = Bun.$`exit 0`;
    await assert.rejects(new Thread(async () => ofMain).join(), {
      name: "ConcurrentAccessError",
      message: "This shell command belongs to another thread. Start it there, as with text(), and share that promise",
    });
    // A query is not sent to its thread, which has closed its connections.
    assert.deepStrictEqual([...(await new Thread(async () => Bun.sql`SELECT 1 AS one`).asyncJoin())], [{ one: 1 }]);
  },

  async "a shell command that has refused to start on another thread still runs on its own"() {
    await race(async () => {
      const command = Bun.$`echo ran`.quiet();
      refusesOtherThreads(() => command.run());
      assert((await new Thread(() => command.catch(error => error)).asyncJoin()) instanceof ConcurrentAccessError);
      assert.strictEqual(await command.text(), "ran\n");
      assert.strictEqual(await new Thread(async () => (await command).text()).asyncJoin(), "ran\n");
    });
  },

  async "an adapter that is refused leaves no listener for when the client disconnects"() {
    const http = require("node:http");
    const { Duplex, PassThrough, Readable, Writable } = require("node:stream");
    await using server = http.createServer();
    const client = http.request({ host: "127.0.0.1", port: await listen(server), method: "POST" });
    client.on("error", () => {}).write("a");
    const [req, res] = await require("node:events").once(server, "request");
    const closed = new Promise(resolve => req.on("close", resolve));
    try {
      const duplex = new PassThrough();
      const destroyed = new PassThrough().destroy();
      const before = [req, res, duplex].map(listenerCounts);
      req.size = 1;
      refusesOtherThreads(...adaptersThatRead(req), ...adaptersThatRead(new Proxy(req, {})));
      assert.strictEqual(req.size, 1);
      assert.deepStrictEqual([req, res, duplex].map(listenerCounts), before);
      refusesOtherThreads(
        () => Writable.toWeb(res),
        () => Duplex.from(res),
        () => Duplex.from({ writable: res }),
        () => Duplex.toWeb(duplex),
        () => Duplex.toWeb(destroyed),
        () => Readable.toWeb(destroyed),
        () => require("node:readline").createInterface({ input: new PassThrough(), output: res, terminal: true }),
      );
      assert.deepStrictEqual([req, res, duplex].map(listenerCounts), before);
      for (const wrap of [() => Readable.toWeb(req), () => Writable.toWeb(res)]) {
        assert.throws(() => new Thread(wrap).join(), {
          message: "This stream belongs to another thread. Wrap it there, and pass the data between the threads",
        });
      }
    } finally {
      client.destroy();
    }
    await closed;
  },

  async "an adapter that is refused leaves no listener on the stdin that another thread reads"() {
    const read = text(process.stdin);
    const before = listenerCounts(process.stdin);
    process.stdin.size = 1;
    refusesOtherThreads(...adaptersThatRead(process.stdin));
    assert.strictEqual(process.stdin.size, 1);
    assert.deepStrictEqual(listenerCounts(process.stdin), before);
    assert.strictEqual(await read, "input");
  },

  async "an adapter that throws for its other arguments does not take stdin"() {
    const { PassThrough, Readable } = require("node:stream");
    const { createInterface } = require("node:readline");
    const [input, output] = [process.stdin, new PassThrough()];
    new Thread(() => {
      assert.throws(() => createInterface({ input, completer: 1 }), { code: "ERR_INVALID_ARG_VALUE" });
      assert.throws(() => createInterface({ input, output, terminal: true }), ConcurrentAccessError);
      assert.throws(() => Readable.toWeb(input, { strategy: { highWaterMark: -1 } }), RangeError);
    }).join();
    assert.strictEqual(await text(input), "input");
  },

  async "an adapter gets the error of a destination that any thread can write to"() {
    const { Duplex, Writable, promises } = require("node:stream");
    for (const stream of [process.stdout, Object.assign(new Writable(), { write: () => true })]) {
      for (const wrap of [() => Writable.toWeb(stream).getWriter().closed, () => promises.finished(Duplex.from({ writable: stream }))]) {
        const error = new Error("closed by the peer");
        const wrapped = Promise.withResolvers();
        const failed = new Thread(() => {
          const closed = wrap();
          wrapped.resolve();
          return closed.catch(error => error);
        }).asyncJoin();
        await Promise.race([wrapped.promise, failed]);
        stream.emit("error", error);
        assert.strictEqual(await failed, error);
      }
    }
  },

  async "an adapter finishes with a destination that another thread ends for it"() {
    const { Duplex, PassThrough, Writable, compose } = require("node:stream");
    for (const end of [
      stream => Writable.toWeb(stream).close(),
      stream => new Promise(resolve => Duplex.from(stream).end(resolve)),
      stream => new Promise(resolve => compose(new PassThrough(), stream).end(resolve)),
    ]) {
      const ended = Promise.withResolvers();
      const stream = Object.assign(new Writable(), { write: () => true, end: ended.resolve });
      ended.promise.then(() => Writable.prototype.end.call(stream));
      assert.ifError(await new Thread(end, stream).asyncJoin());
    }
  },

  async "Duplex.from() destroys another thread's destination that does not close by itself"() {
    const { Duplex, PassThrough, Writable } = require("node:stream");
    for (const [stream, method] of [
      [new PassThrough(), "end"],
      [new PassThrough().end(), "destroy"],
      [new Writable({ final() {} }).end(), "destroy"],
    ]) {
      const ended = Promise.withResolvers();
      let wasDestroyed = false;
      Object.assign(stream, { write: () => true, end: ended.resolve, destroy: () => (wasDestroyed = true) });
      ended.promise.then(() => Writable.prototype.end.call(stream));
      await new Thread(() => {
        Duplex.from({ writable: stream })[method]();
        return pollUntil(() => wasDestroyed);
      }).asyncJoin();
    }
  },

  async "an adapter that is refused leaves no listener on the main thread's hash"() {
    const hash = require("node:crypto").createHash("md5");
    refusesOtherThreads(...adaptersThatRead(hash));
    assert.deepStrictEqual([hash.listenerCount("error"), hash.listenerCount("end")], [0, 0]);
    assert.strictEqual(await text(hash.setEncoding("hex").end()), "d41d8cd98f00b204e9800998ecf8427e");
  },

  async "readline reads an ended Thread's hash that is not a stream yet"() {
    function read(hash) {
      const lines = Array.fromAsync(require("node:readline").createInterface({ input: hash }));
      hash.setEncoding("hex").end();
      return lines;
    }
    await race(async () => {
      for (let i = 0; i < 10; i++) {
        const hash = await new Thread(() => require("node:crypto").createHash("md5")).asyncJoin();
        assert.deepStrictEqual(await new Thread(read, hash).asyncJoin(), ["d41d8cd98f00b204e9800998ecf8427e"]);
      }
    });
  },

  async "a thread gets the ticks of another thread's interval"() {
    const counts = Array(8).fill(0);
    async function count(ticks, i) {
      for await (const _ of ticks) if (++counts[i] === 500) break;
    }
    // Waking a thread that sleeps takes long enough for it to ask for the next tick while the timer is still running.
    const { setInterval } = require("node:timers/promises");
    await Promise.all(counts.map((_, i) => new Thread(count, setInterval(1), i).asyncJoin()));
    assert.deepStrictEqual(counts, Array(8).fill(500));
  },

  async "a thread that is about to wait for another thread's interval gets its abort"() {
    const ticks = require("node:timers/promises").setInterval(1e9, null, { signal: signalThatAbortsBehindCheck() });
    await assert.rejects(new Thread(() => ticks.next()).asyncJoin(), { name: "AbortError" });
  },

  async "a thread that is about to take the event of another thread's watcher gets an AbortError"() {
    const changes = require("node:fs").promises.watch(".", { signal: signalThatAbortsBehindCheck() });
    await assert.rejects(new Thread(() => changes[Symbol.asyncIterator]().next()).asyncJoin(), { code: "ABORT_ERR" });
  },

  async "a thread that leaves the loop over another thread's interval removes its abort listener"() {
    const { signal } = new AbortController();
    const ticks = require("node:timers/promises").setInterval(1, null, { signal });
    await new Thread(async () => {
      for await (const _ of ticks) break;
    }).asyncJoin();
    await pollUntil(() => require("node:events").getEventListeners(signal, "abort").length === 0);
  },

  async "a thread that leaves the loop over another thread's watcher closes it"() {
    const fs = require("node:fs");
    const { signal } = new AbortController();
    const changes = fs.promises.watch(".", { signal });
    using writes = setInterval(() => fs.appendFileSync("file", "a"), 1);
    await new Thread(async () => {
      for await (const _ of changes) break;
    }).asyncJoin();
    await pollUntil(() => require("node:events").getEventListeners(signal, "abort").length === 0);
  },

  async "an SQL client refuses other threads, and each has its own Bun.sql"() {
    const sql = new Bun.SQL(":memory:");
    refusesOtherThreads(
      () => sql`SELECT 1`.execute(),
      () => sql.begin(() => {}),
    );
    assert.deepStrictEqual([...(await sql`SELECT 1 AS one`)], [{ one: 1 }]);
    await race(async id => {
      await Bun.sql`CREATE TABLE own AS SELECT ${id} AS id`;
      assert.deepStrictEqual([...(await Bun.sql`SELECT id FROM own`)], [{ id }]);
    });
  },
};

// A case that never ends fails too.
process.exitCode = 1;
cases[process.argv[2]]().then(() => (process.exitCode = 0));
