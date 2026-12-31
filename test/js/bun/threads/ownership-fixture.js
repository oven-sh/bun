import { SQL } from "bun";
import { heapStats } from "bun:jsc";
import { Database } from "bun:sqlite";
import assert from "node:assert";
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import dgram from "node:dgram";
import dns from "node:dns";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import https from "node:https";
import net from "node:net";
import { devNull } from "node:os";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";
import { Duplex, PassThrough, Readable, Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";
import { WebSocket as WS } from "ws";

function barrier(count) {
  const gate = { left: count };
  return () => {
    if (Atomics.sub(gate, "left", 1) === 1) Atomics.notify(gate, "left");
    for (let left; (left = Atomics.load(gate, "left"));) Atomics.wait(gate, "left", left);
  };
}

const onThread = run => new Thread(run).asyncJoin();
const isWindows = process.platform === "win32";
const spawnShortChild = () => Bun.spawn(isWindows ? ["cmd", "/c", "exit"] : ["true"]);
const ignore = () => {};
const quiet = emitter => emitter.on("error", ignore);

// Their event loops take whatever is addressed to no Thread in particular.
async function besideBusyThreads(run) {
  const [haveStarted, state] = [barrier(4), { isDone: false }];
  const turn = async () => {
    using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: ignore } });
    for (haveStarted(); !state.isDone;) await new Promise(setImmediate);
  };
  const threads = [turn, turn, turn].map(onThread);
  haveStarted();
  await run();
  state.isDone = true;
  await Promise.all(threads);
}

const raise = (state, name) => (Atomics.store(state, name, true), Atomics.notify(state, name));

// The registry's callback is still queued when the event loop finds nothing left to do, and closes the database.
function afterEventLoop(run, database = new Database(), attempts = 10) {
  assert(attempts, "the event loop has not ended");
  let isCalled = false;
  globalThis.registry = new FinalizationRegistry(() => {
    if (isCalled) return;
    isCalled = true;
    try {
      database.run("select 1");
    } catch (error) {
      assert.match(error.message, /closed/);
      return run();
    }
    // A loop that has a child process polls once more.
    process.nextTick(afterEventLoop, run, database, attempts - 1);
  });
  for (let i = 0; i < 100; i++) globalThis.registry.register({}, i);
  Bun.gc(true);
}

const waysToWait = {
  blocks: state => Atomics.wait(state, "isSent", false),
  joins: state => new Thread(() => Atomics.wait(state, "isSent", false)).join(),
  computes(state) {
    while (!Atomics.load(state, "isSent"));
  },
  awaits: state => Atomics.waitAsync(state, "isHeard", false),
};

async function abortAfterEventLoop(start) {
  for (const [name, wait] of Object.entries(waysToWait)) {
    const [controller, heard] = [new AbortController(), Promise.withResolvers()];
    const state = { isCalled: false, isSent: false, isHeard: false };
    await start(() => {
      const [id, sink] = [Thread.current.id, new Bun.ArrayBufferSink()];
      controller.signal.onabort = () => (raise(state, "isHeard"), heard.resolve(Thread.current.id === id));
      afterEventLoop(() => (sink.write("a"), raise(state, "isCalled"), wait(state)));
    });
    await Atomics.waitAsync(state, "isCalled", false).value;
    controller.abort();
    raise(state, "isSent");
    assert(await heard.promise, name);
  }
}

async function besideBlockedThread(run) {
  const [hasStarted, isDone] = [barrier(2), barrier(2)];
  const thread = new Thread(() => (hasStarted(), isDone()));
  hasStarted();
  await run();
  isDone();
  thread.join();
}

async function besideAnyThreads(run) {
  await run();
  await besideBusyThreads(run);
  await besideBlockedThread(run);
}

// `run` gets a function whose promise the main thread settles, while the Thread has no timer and no I/O.
async function withPromisesOfMainThread(run) {
  const resolvers = [];
  const timer = setInterval(() => resolvers.shift()?.(), 2);
  await onThread(async () => {
    const [self, state] = [Thread.current, { isDone: 0 }];
    Atomics.waitAsync(state, "isDone", 0);
    const later = () => new Promise(resolve => process.nextTick(() => queueMicrotask(() => resolvers.push(resolve))));
    try {
      await run(later, () => assert.strictEqual(Thread.current.id, self.id));
    } finally {
      Atomics.notify(state, "isDone");
    }
  });
  clearInterval(timer);
}

async function listening(server) {
  await once(server.listen(0, "127.0.0.1").unref(), "listening");
  return server;
}

async function exchange() {
  const server = await listening(http.createServer());
  quiet(net.connect(server.address().port, "127.0.0.1")).write("GET / HTTP/1.1\r\nHost: a\r\n\r\n");
  const [request, response] = await once(server, "request");
  return { request, response };
}

const createImpatientServer = () =>
  http.createServer({ headersTimeout: 1, connectionsCheckingInterval: 1 }, (request, response) => response.end());

async function statusOf(server, request) {
  const { promise, resolve, reject } = Promise.withResolvers();
  const socket = new Duplex({ read: ignore, write: (chunk, encoding, done) => (resolve(String(chunk)), done()) });
  server.emit("connection", socket.on("close", reject));
  socket.push(request);
  const response = await promise;
  socket.destroy();
  return response.split(" ")[1];
}

// (func (export "answer") (result i32) i32.const 42)
const wasmBytes = Uint8Array.fromHex("0061736d010000000105016000017f03020100070a0106616e7377657200000a06010400412a0b");
const instantiate = () => new WebAssembly.Instance(new WebAssembly.Module(wasmBytes)).exports;

function warm(exported) {
  const call = () => exported() | 0;
  for (let i = 0; i < 1000; i++) call();
  return call;
}

// How to make one, how to use it, and how to let its Thread end.
const keptToOneThread = {
  "Database": [() => new Database(":memory:"), it => it.run("select 1")],
  "Statement": [() => new Database(":memory:").prepare("select 1"), it => it.get()],
  "DatabaseSync": [() => new DatabaseSync(":memory:"), it => it.exec("select 1")],
  "EventTarget": [() => new EventTarget(), it => it.dispatchEvent(new Event("event"))],
  "MessagePort": [() => new MessageChannel().port1, it => it.postMessage(0)],
  "HTMLRewriter": [() => new HTMLRewriter(), it => it.on("a", {})],
  "Server": [() => Bun.serve({ port: 0, fetch: ignore }), it => it.unref()],
  "Subprocess": [spawnShortChild, it => it.kill()],
  "ReadableStream": [() => new ReadableStream(), it => it.getReader()],
  "ReadableStreamDefaultReader": [() => new ReadableStream().getReader(), it => it.releaseLock()],
  "WritableStream": [() => new WritableStream(), it => it.getWriter()],
  "Response": [() => new Response(new ReadableStream()), it => it.clone()],
  "Readable": [() => new Readable({ read: ignore }), it => it.push("text")],
  "Writable": [() => new Writable({ write: ignore }), it => it.write("text")],
  "PassThrough": [() => new PassThrough(), it => it.end()],
  "Gzip": [() => zlib.createGzip(), it => it.read(), it => it.destroy()],
  "ReadStream": [() => fs.createReadStream(devNull), it => it.read(), it => it.destroy()],
  "Utf8Stream": [() => new fs.Utf8Stream({ dest: devNull, sync: true }), it => it.end()],
  "net.Socket": [() => new net.Socket(), it => it.read(), it => it.destroy()],
  "net.Server": [() => listening(net.createServer()), it => it.close(), ignore],
  "http.Server": [() => listening(http.createServer()), it => it.close(), ignore],
  "dgram.Socket": [() => dgram.createSocket("udp4"), it => it.close()],
  "OutgoingMessage": [() => new http.OutgoingMessage(), it => it.destroy()],
  "IncomingMessage": [exchange, it => it.request.unshift(""), it => it.response.destroy()],
  "ServerResponse": [exchange, it => it.response.destroy()],
  "Http2Session": [() => quiet(http2.connect("http://127.0.0.1:1")), it => quiet(it.request()), it => it.destroy()],
  "ws": [() => quiet(new WS("ws://127.0.0.1:1")), it => it.terminate()],
  "SQL": [() => new SQL("sqlite://:memory:"), it => it.close()],
  "WebAssembly.Instance": [() => warm(instantiate().answer), it => it()],
  "WebAssembly.Memory": [() => new WebAssembly.Memory({ initial: 0 }), it => it.grow(1)],
  "WebAssembly.Table": [() => new WebAssembly.Table({ element: "anyfunc", initial: 0 }), it => it.grow(1)],
};

async function isRefused(use, object) {
  try {
    await use(object);
  } catch (error) {
    return error instanceof ConcurrentAccessError;
  }
  return false;
}

async function expectAllRefused(attempt) {
  const allowed = [];
  for (const [name, kind] of Object.entries(keptToOneThread)) if (!(await attempt(...kind))) allowed.push(name);
  assert.deepStrictEqual(allowed, []);
}

// Finalizers run on the Thread that collects, which either has an event loop or only blocks.
async function onThreadBesideCollectors(run) {
  for (const blocks of [false, true]) {
    const state = { isDone: false };
    const collector = onThread(async () => {
      while (!Atomics.load(state, "isDone")) {
        Bun.gc(true);
        if (blocks) Atomics.wait(state, "isDone", false, 10);
        else await Bun.sleep(10);
      }
    });
    await onThread(run);
    Atomics.store(state, "isDone", true);
    await collector;
  }
}

const neverSettles = () => new Promise(ignore);
const abandonRewrite = input => new HTMLRewriter().on("a", { element: neverSettles }).transform(input);

// Only this Thread and its heirs can cancel it.
function unfinishedPage(didCancel) {
  const target = new EventTarget();
  const cancel = () => (target.dispatchEvent(new Event("a")), didCancel());
  return new Response(new ReadableStream({ start: it => it.enqueue(Buffer.from("<a></a>")), cancel }));
}

// The end of the current Thread closes the connection.
async function whileEnding(port, close) {
  (await Bun.connect({ hostname: "127.0.0.1", port, socket: { data: ignore, close } })).unref();
}

const s3File = server =>
  new Bun.S3Client({ endpoint: server.url.href, bucket: "b", accessKeyId: "a", secretAccessKey: "s" }).file("file");

// Each stream gives `later` a callback that it waits for, and is destroyed meanwhile.
const streamsThatWait = {
  write: (later, seen) => {
    const it = new Writable({ write: (chunk, encoding, done) => later(done) });
    it.write("a", error => seen.push(`write ${error?.code}`));
    return it.end(error => seen.push(`end ${error?.code}`));
  },
  writeFails: later => new Writable({ write: (chunk, encoding, done) => later(() => done(new Error("b"))) }).end("a"),
  writev: (later, seen) => {
    const it = new Writable({ writev: (chunks, done) => later(done) });
    it.cork();
    for (const chunk of ["a", "b"]) it.write(chunk, error => seen.push(`${chunk} ${error?.code}`));
    it.uncork();
    return it;
  },
  final: (later, seen) =>
    new Writable({ write: (chunk, encoding, done) => done(), final: later }).end("a", error =>
      seen.push(`end ${error?.code}`),
    ),
  transformIsParked: (later, seen) => {
    const transform = (chunk, encoding, done) => later(() => done());
    const it = new Transform({ readableHighWaterMark: 1, transform });
    it.push("ab");
    it.write("a", error => seen.push(`write ${error?.code}`));
    it.push("c");
    return it;
  },
  destroy: later => new Writable({ destroy: (error, done) => later(() => done(error)) }),
  construct: (later, seen) =>
    new Writable({ construct: later, destroy: (error, done) => (seen.push("_destroy"), done(error)) }),
  transform: (later, seen) => {
    const it = new Transform({ transform: (chunk, encoding, done) => later(() => done(null, "b")) });
    it.write("a", error => seen.push(`write ${error?.code}`));
    return it;
  },
  flush: (later, seen) =>
    new Transform({ transform: (chunk, encoding, done) => done(), flush: done => later(() => done(null, "b")) }).end(
      "a",
      error => seen.push(`end ${error?.code}`),
    ),
  push: later => {
    const it = new Readable({ read: ignore });
    later(() => [it.push("a"), it.push(null)].forEach(wantsMore => assert.ok(!wantsMore)));
    return it;
  },
  destroyAgain: later => {
    const it = new Writable({ write: ignore });
    later(() => assert.strictEqual(it.destroy(new Error("b")), it));
    return it;
  },
};

// What each stream tells, when the main thread calls those callbacks once `run` is done.
async function eventsOfDestroyedStreams(run, names = Object.keys(streamsThatWait)) {
  const [events, resolvers] = [{}, []];
  const store = new AsyncLocalStorage();
  await run(async () => {
    const self = Thread.current;
    for (const name of names) {
      const gate = Promise.withResolvers();
      resolvers.push([name, gate.resolve]);
      const seen = (events[name] = []);
      const it = streamsThatWait[name](callback => void gate.promise.then(() => store.run(name, callback)), seen);
      for (const event of ["data", "end", "finish", "error", "close"])
        it.on(event, value => {
          assert.notStrictEqual(Thread.current, main === self ? null : main);
          seen.push(`${event} ${value?.message} in ${store.getStore()}`);
        });
      // A stream constructs itself, and flushes, in a tick.
      await new Promise(setImmediate);
      it.destroy(new Error("gone"));
    }
    await new Promise(setImmediate);
  });
  for (const [, resolve] of resolvers) resolve();
  for (let i = 0; i < 5; i++) await new Promise(setImmediate);
  return events;
}
const main = Thread.current;

const cases = {
  "a destroyed stream takes late callbacks on its own thread": async () => {
    const expected = await eventsOfDestroyedStreams(run => run());
    const ofWrite = ["error gone in undefined", "close undefined in undefined", "write undefined", "end undefined"];
    assert.deepStrictEqual(expected.write, ofWrite);
    assert.ok(expected.destroy.includes("close undefined in destroy"));
    const isSame = async () => {
      const actual = await eventsOfDestroyedStreams(onThread);
      for (const end = Date.now() + 10_000; Date.now() < end; await Bun.sleep(1))
        if (JSON.stringify(actual) === JSON.stringify(expected)) break;
      assert.deepStrictEqual(actual, expected);
    };
    await besideAnyThreads(isSame);
  },

  async "a pipeline whose peer is gone does not fail after its Thread has ended"() {
    const [hasWritten, gate] = [Promise.withResolvers(), Promise.withResolvers()];
    const server = net.createServer(socket => {
      quiet(socket).write("a");
      hasWritten.promise.then(() => socket.resetAndDestroy());
    });
    await listening(server);
    const { port } = server.address();
    const code = await onThread(async () => {
      const write = (chunk, encoding, done) => (hasWritten.resolve(), void gate.promise.then(() => done()));
      return pipeline(net.connect(port, "127.0.0.1"), new Writable({ write })).catch(error => error.code);
    });
    assert.strictEqual(code, "ECONNRESET");
    gate.resolve();
    await onThread(() => Bun.sleep(1));
  },

  async "a late callback reaches a stream that is in use again"() {
    const [made, state, seen] = [Promise.withResolvers(), { isCalled: 0 }, []];
    const owner = onThread(async () => {
      const calls = [];
      const it = new Duplex({ read: ignore, write: (chunk, encoding, done) => void calls.push(done) });
      quiet(it).write("a", () => seen.push("a"));
      it.destroy();
      await new Promise(setImmediate);
      made.resolve([() => (calls[0](), it.push(null))]);
      await new Promise(setImmediate);
      Atomics.wait(state, "isCalled", 0);
      it._undestroy();
      const isWritten = new Promise(resolve => it.write("b", () => (seen.push("b"), resolve())));
      while (calls.length < 2) await new Promise(setImmediate);
      calls[1]();
      await isWritten;
      assert.ok(!it._readableState.ended);
    });
    const [call] = await made.promise;
    call();
    Atomics.store(state, "isCalled", 1);
    Atomics.notify(state, "isCalled");
    await owner;
    assert.deepStrictEqual(seen, ["a", "b"]);
  },

  async "late errors do not reach a stream that is in use again"() {
    const [made, state, seen] = [Promise.withResolvers(), { isCalled: 0 }, []];
    const owner = onThread(async () => {
      const calls = [];
      const writes = new Duplex({ read: ignore, write: (chunk, encoding, done) => void calls.push(done) });
      const transforms = new Transform({ transform: (chunk, encoding, done) => void calls.push(done) });
      const ends = new Duplex({ read: ignore, final: done => void calls.push(done) });
      const all = [writes, transforms, ends];
      for (const it of all) it.on("error", error => seen.push(`error ${error.message}`));
      for (const it of [writes, transforms]) it.write("a", error => seen.push(`a ${error?.message}`));
      ends.end();
      await new Promise(setImmediate);
      for (const it of all) it.destroy();
      await new Promise(setImmediate);
      made.resolve([() => calls.forEach(done => done(new Error("late")))]);
      await new Promise(setImmediate);
      Atomics.wait(state, "isCalled", 0);
      for (const it of all) it._undestroy();
      for (let i = 0; i < 5; i++) await new Promise(setImmediate);
      assert.deepStrictEqual([calls.length, ...all.map(it => it.destroyed)], [3, false, false, false]);
      const isWritten = new Promise(resolve => writes.write("b", resolve));
      calls[3]();
      assert.ok(!(await isWritten));
    });
    const [call] = await made.promise;
    call();
    Atomics.store(state, "isCalled", 1);
    Atomics.notify(state, "isCalled");
    await owner;
    assert.deepStrictEqual(seen, ["a late", "a late"]);
  },

  async "a late callback waits for a busy Thread without an event loop"() {
    for (const [busyFor, prepare] of [
      [20, ignore],
      [0, ignore],
      [0, Object.seal],
    ]) {
      const state = { done: null, isDestroyed: false, isCalled: false, isBusy: true };
      const seen = [];
      const thread = new Thread(() => {
        const it = new Writable({ write: (chunk, encoding, done) => void (state.done = done) });
        it.write("a", () => seen.push([Thread.current.id, state.isBusy]));
        prepare(it);
        it.destroy();
        Atomics.store(state, "isDestroyed", true);
        while (!Atomics.load(state, "isCalled"));
        for (const end = performance.now() + busyFor; performance.now() < end;);
        state.isBusy = false;
      });
      while (!Atomics.load(state, "isDestroyed")) await Bun.sleep(1);
      state.done();
      Atomics.store(state, "isCalled", true);
      await thread.asyncJoin();
      assert.deepStrictEqual(seen, [[thread.id, false]]);
    }
  },

  async "a late callback finds the Thread of a stream with a state of another kind"() {
    const make = () => {
      const made = [];
      for (const kind of ["replaced", "proxied", "made elsewhere"]) {
        const it = new Writable({ write: (chunk, encoding, done) => void made.push([kind, done, seen]) });
        const seen = [];
        it.write("a", () => seen.push(Thread.current !== main));
        const state = it._writableState;
        if (kind === "proxied") it._writableState = new Proxy(state, {});
        if (kind === "replaced") it._writableState = Object.create(state);
        if (kind === "made elsewhere") it._writableState = new Thread(() => Object.create(state)).join();
        it.destroy();
      }
      return made;
    };
    for (const [kind, done, seen] of await onThread(make)) {
      done();
      for (const end = Date.now() + 10_000; !seen.length && Date.now() < end;) await Bun.sleep(1);
      assert.deepStrictEqual([kind, ...seen], [kind, true]);
    }
  },

  async "a late callback reaches a stream that was destroyed in place of its ended Thread"() {
    const controller = new AbortController();
    const [done, seen] = await onThread(() => {
      const seen = [];
      let done;
      const write = (chunk, encoding, callback) => void (done = callback);
      const it = new Writable({ signal: controller.signal, write });
      it.on("error", error => seen.push(error.name)).on("close", () => seen.push("close"));
      it.write("a", () => seen.push(`a ${Thread.current !== main}`));
      return [done, seen];
    });
    const waitFor = async length => {
      for (const end = Date.now() + 10_000; seen.length < length && Date.now() < end;) await Bun.sleep(1);
    };
    controller.abort();
    await waitFor(2);
    done();
    await waitFor(3);
    assert.deepStrictEqual(seen, ["AbortError", "close", "a true"]);
  },

  async "a finished request of another Thread takes a late destroy() and push()"() {
    const isDone = Promise.withResolvers();
    const isReady = Promise.withResolvers();
    const owner = onThread(async () => {
      const server = await listening(http.createServer());
      const response = fetch(`http://127.0.0.1:${server.address().port}/`);
      const [request, answer] = await once(server, "request");
      const isClosed = once(request, "close");
      request.resume();
      answer.end("a");
      await (await response).text();
      await isClosed;
      isReady.resolve([request]);
      await isDone.promise;
      server.close();
    });
    const [request] = await isReady.promise;
    assert.ok(request.destroyed);
    assert.strictEqual(request.destroy(), request);
    assert.deepStrictEqual([request.push("a"), request.push(null)], [false, false]);
    isDone.resolve();
    await owner;
  },

  "a stream that cannot take late callbacks refuses them": async () => {
    const isDone = Promise.withResolvers();
    const isReady = Promise.withResolvers();
    const make = () => {
      const calls = [];
      const frozen = new Writable({ write: (chunk, encoding, done) => void calls.push(done) });
      frozen.write("a");
      Object.freeze(frozen).destroy();
      assert.ok(frozen.destroyed);
      // Its prototype takes them, on another Thread.
      const heir = new Writable({ write: (chunk, encoding, done) => void calls.push(done) });
      heir.write("a");
      const ofAnother = new Thread(() => [new Writable({ write: ignore }).destroy()]).join()[0];
      Object.freeze(Object.setPrototypeOf(heir, ofAnother));
      Writable.prototype.destroy.call(heir);
      const flagged = new Readable({ read: ignore });
      flagged._readableState.destroyed = true;
      // Nothing notes on this one which Thread has made it, but for its cell.
      const copied = Object.assign(Object.create(Readable.prototype), new Readable({ read: ignore }));
      return [...calls, () => flagged.push(null), () => copied.push("a"), () => copied.destroy()];
    };
    const owner = onThread(async () => {
      isReady.resolve([make()]);
      await isDone.promise;
    });
    const [calls] = await isReady.promise;
    assert.strictEqual(calls.length, 5);
    for (const call of calls) assert.throws(call, ConcurrentAccessError);
    isDone.resolve();
    await owner;
  },

  "a stream that is not destroyed refuses the callbacks of others": async () => {
    const isDone = Promise.withResolvers();
    const refuses = ({ readable, done, others }) => {
      const destroys = [readable, ...others].map(stream => () => stream.destroy());
      for (const call of [done, () => readable.push("a"), () => readable.push(null), ...destroys])
        assert.throws(call, ConcurrentAccessError);
    };
    const make = () => {
      const others = [zlib.createGzip(), fs.createReadStream(devNull, { autoClose: false }), new net.Socket()];
      const made = { readable: new Readable({ read: ignore }), others };
      new Writable({ write: (chunk, encoding, done) => void (made.done = done) }).write("a");
      return made;
    };
    const isReady = Promise.withResolvers();
    const owner = onThread(async () => {
      isReady.resolve([make()]);
      await isDone.promise;
    });
    refuses((await isReady.promise)[0]);
    isDone.resolve();
    await owner;
    refuses((await onThread(() => [make()]))[0]);
  },

  "a Thread cannot use the objects of its joiner": () =>
    expectAllRefused((make, use, end = ignore) =>
      onThread(async () => {
        const object = await make();
        const wasRefused = await new Thread(isRefused, use, object).join();
        if (wasRefused) await use(object);
        end(object);
        return wasRefused;
      }),
    ),

  "a Thread cannot use the objects of one that has ended": () =>
    expectAllRefused(async (make, use, end = use) => {
      const [object] = await onThread(async () => {
        const object = await make();
        await end(object);
        return [object];
      });
      return onThread(() => isRefused(use, object));
    }),

  async "objects that take the place of another Thread's garbage are their maker's"() {
    const churn = async () => {
      const kept = [];
      for (let round = 0; round < 5; round++) {
        const all = Array.from({ length: 200 }, () => [new EventTarget(), new Readable({ read: ignore })]);
        kept.push(all[round]);
        await Bun.sleep(1);
        Bun.gc(round % 2 === 0);
        for (const [target, stream] of [...all, ...kept]) (target.dispatchEvent(new Event("event")), stream.pause());
      }
    };
    await Promise.all([churn, churn, churn, churn].map(onThread));
  },

  "a stream calls back on its own Thread": () =>
    besideAnyThreads(() =>
      withPromisesOfMainThread(async (later, expectOwner) => {
        let left = 5;
        const pull = controller => (expectOwner(), left-- ? controller.enqueue(left) : controller.close(), later());
        const step = () => (expectOwner(), later());
        const transform = (chunk, controller) => (controller.enqueue(chunk), step());
        await new ReadableStream({ start: step, pull })
          .pipeThrough(new TransformStream({ transform, flush: step }))
          .pipeTo(new WritableStream({ write: step, close: step }));
        expectOwner();
        await new WritableStream({ abort: step }).abort();
        expectOwner();
      }),
    ),

  "a body is read by its own Thread": () =>
    besideAnyThreads(() =>
      onThread(async () => {
        const pull = controller => (controller.enqueue(String(Thread.current.id)), controller.close());
        const response = new Response(new ReadableStream({ pull }, { highWaterMark: 0 }));
        assert.strictEqual(await onThread(() => response.text()), String(Thread.current.id));
      }),
    ),

  "a body is read after its Thread has ended": () =>
    besideAnyThreads(async () => {
      const other = await onThread(() => new EventTarget());
      const response = await onThread(() => {
        const own = new PassThrough();
        async function pull(controller) {
          await Bun.sleep(1);
          assert.throws(() => other.dispatchEvent(new Event("event")), ConcurrentAccessError);
          controller.enqueue(own.end("text").read());
          controller.close();
        }
        return new Response(new ReadableStream({ pull }, { highWaterMark: 0 }));
      });
      assert.strictEqual(await response.text(), "text");
    }),

  async "the listener of a Thread that has ended can call its WebAssembly"() {
    const controller = new AbortController();
    const { promise, resolve } = Promise.withResolvers();
    await onThread(async () => {
      const { answer } = (await WebAssembly.instantiate(wasmBytes)).instance.exports;
      controller.signal.addEventListener("abort", () => resolve(warm(answer)()));
    });
    controller.abort();
    assert.strictEqual(await promise, 42);
  },

  async "Threads instantiate WebAssembly asynchronously"() {
    const call = async () => (await WebAssembly.instantiate(wasmBytes)).instance.exports.answer();
    await besideAnyThreads(async () =>
      assert.deepStrictEqual(await Promise.all(Array(20).fill(call).map(onThread)), Array(20).fill(42)),
    );
  },

  async "a body is read while later Threads serve or compute"() {
    for (const isServing of [true, false]) {
      const response = await onThread(() => new Response(ReadableStream.from(["text"])));
      const [haveStarted, controller] = [barrier(9), new AbortController()];
      const occupy = async () => {
        using server = isServing ? Bun.serve({ port: 0, fetch: ignore }) : null;
        const aborted = once(controller.signal, "abort");
        for (haveStarted(); !isServing && !controller.signal.aborted;);
        await aborted;
      };
      const threads = Array(8).fill(occupy).map(onThread);
      haveStarted();
      await Bun.sleep(10);
      assert.strictEqual(await response.text(), "text");
      controller.abort();
      await Promise.all(threads);
    }
  },

  async "SQLite tells each thread its own changes and rowid"() {
    const meet = barrier(3);
    // Each write of a thread changes `count` rows, and the last of them has that id.
    async function write(count) {
      const create = "create table t (id integer primary key)";
      const text = last => `replace into t values ${["(1),", "(2),"].slice(0, count - 1).join("")} (${last})`;
      using db = new Database(":memory:", { safeIntegers: count === 3 });
      await using sql = new SQL("sqlite://:memory:");
      db.run(create);
      await sql.unsafe(create);
      const [bound, plain] = [db.prepare(text("?")), db.prepare(text(count))];
      const rowid = count === 3 ? 3n : count;
      const isWrong = result => result.changes !== count || result.lastInsertRowid !== rowid;
      const wrong = { bound: 0, plain: 0, database: 0, sql: 0 };
      meet();
      for (let i = 0; i < 2000; i++) {
        wrong.bound += isWrong(bound.run(count));
        wrong.plain += isWrong(plain.run());
        wrong.database += isWrong(db.run(text(count)));
        if (i % 4) continue;
        const result = await sql.unsafe(text(count));
        wrong.sql += result.count !== count || result.lastInsertRowid !== count;
      }
      return wrong;
    }
    const results = await Promise.all([onThread(() => write(1)), onThread(() => write(2)), write(3)]);
    assert.deepStrictEqual(results, Array(3).fill({ bound: 0, plain: 0, database: 0, sql: 0 }));
  },

  "a transaction goes on on its own Thread": () =>
    besideAnyThreads(() =>
      withPromisesOfMainThread(async (later, expectOwner) => {
        const sql = new SQL("sqlite://:memory:");
        await sql`create table t (n)`;
        for (let i = 0; i < 5; i++) {
          await sql.begin(async transaction => (await transaction`insert into t values (1)`, later()));
          expectOwner();
        }
        assert.strictEqual((await sql`select * from t`).length, 5);
      }),
    ),

  "the listeners of a Thread's signal run where they were added": () =>
    besideAnyThreads(() =>
      onThread(async () => {
        const [controller, areListening] = [new AbortController(), barrier(4)];
        const listen = async () => {
          const state = { heardOn: 0 };
          const hear = () => ((state.heardOn = Thread.current.id), Atomics.notify(state, "heardOn"));
          controller.signal.addEventListener("abort", hear);
          areListening();
          await Atomics.waitAsync(state, "heardOn", 0).value;
          assert.strictEqual(state.heardOn, Thread.current.id);
        };
        const abort = () => (areListening(), controller.abort());
        await Promise.all([...[listen, listen, abort].map(onThread), listen()]);
      }),
    ),

  "the listeners of Threads that have ended can use their objects": () =>
    besideAnyThreads(async () => {
      const [controller, state] = [new AbortController(), { left: 4 }];
      const listen = () => {
        const stream = new PassThrough().on("close", () => Atomics.sub(state, "left", 1));
        controller.signal.addEventListener("abort", () => stream.destroy());
      };
      for (let i = 0; i < 4; i++) await onThread(listen);
      const dependent = await onThread(() => AbortSignal.any([controller.signal]));
      const request = await onThread(() => new Request("http://localhost/", { signal: controller.signal }));
      Bun.gc(true);
      controller.abort();
      while (state.left || !dependent.aborted || !request.signal.aborted) await Bun.sleep(1);
    }),

  "a Thread that goes on after its event loop runs its own listeners": () =>
    abortAfterEventLoop(run => void new Thread(run)),

  "the listener of a Thread that has ended keeps its objects after its event loop": () =>
    abortAfterEventLoop(async run => {
      const controller = new AbortController();
      await onThread(() => void (controller.signal.onabort = run));
      controller.abort();
    }),

  async "a Thread that goes on after its event loop hears its child process exit"() {
    const state = { hasExited: false };
    const thread = new Thread(() => {
      const onExit = () => ((state.listener = Thread.current.id), raise(state, "hasExited"));
      const cmd = isWindows ? ["ping", "-n", "100", "127.0.0.1"] : ["sleep", "100"];
      const child = Bun.spawn({ cmd, stdout: "ignore", onExit });
      child.unref();
      afterEventLoop(() => (process.kill(child.pid), Atomics.waitAsync(state, "hasExited", false)));
    });
    await thread.asyncJoin();
    assert.strictEqual(state.listener, thread.id);
  },

  async "a reaction that comes as its Thread ends keeps that Thread's listeners there"() {
    for (let round = 0, delay = 0.02; round < 200; round++) {
      const [controller, trigger] = [new AbortController(), Promise.withResolvers()];
      const state = { isEnding: false, isCalled: false, isHeard: false };
      let isOnOwner, listener;
      const thread = new Thread(() => {
        const id = Thread.current.id;
        controller.signal.onabort = () => ((listener = Thread.current.id), raise(state, "isHeard"));
        trigger.promise.then(() => {
          isOnOwner = Thread.current.id === id;
          raise(state, "isCalled");
          if (isOnOwner) Atomics.waitAsync(state, "isHeard", false);
        });
        raise(state, "isEnding");
      });
      while (!Atomics.load(state, "isEnding"));
      for (const end = performance.now() + Math.random() * delay; performance.now() < end;);
      trigger.resolve();
      await Atomics.waitAsync(state, "isCalled", false).value;
      controller.abort();
      await thread.asyncJoin();
      await Atomics.waitAsync(state, "isHeard", false).value;
      assert.strictEqual(listener === thread.id, isOnOwner);
      // It closes in on the moment at which the Thread ends.
      delay = Math.min(1, delay * (isOnOwner ? 1.1 : 0.9));
    }
  },

  "what a Thread has written is flushed by that Thread": () =>
    besideBusyThreads(() =>
      onThread(async () => {
        const writers = new Set();
        const write = (chunk, encoding, done) => (writers.add(Thread.current.id), done());
        const session = http2.connect("http://localhost", {
          createConnection: () => new Duplex({ read: ignore, write }),
        });
        await once(session, "connect");
        const stream = quiet(session.request({ ":method": "POST" }));
        for (let i = 0; i < 5; i++) {
          await new Promise(setImmediate);
          stream.write("text");
          session.ping(ignore);
          Bun.sleepSync(2);
        }
        session.destroy();
        assert.deepStrictEqual([...writers], [Thread.current.id]);
      }),
    ),

  "a child process exits after its Thread has ended": () =>
    besideAnyThreads(async () => {
      const state = { left: 4 };
      const start = () => {
        const own = new PassThrough();
        const child = spawn(...(isWindows ? ["ping", ["-n", "100", "127.0.0.1"]] : ["sleep", ["100"]])).on(
          "close",
          () => (own.end(), Atomics.sub(state, "left", 1)),
        );
        for (const each of [child, ...child.stdio]) each.unref?.();
        return child.pid;
      };
      const pids = [];
      for (let i = 0; i < 4; i++) pids.push(await onThread(start));
      await onThread(() => (pids.forEach(pid => process.kill(pid)), spawnShortChild().exited));
      while (state.left) await Bun.sleep(1);
    }),

  async "a child process gets the rest of its input after its Thread has ended"() {
    const state = { left: 20, hasExited: false };
    const pid = await onThread(async () => {
      const pull = it => (it.enqueue(new Uint8Array(1 << 20)), --state.left || it.close());
      const onExit = () => (state.hasExited = true);
      const child = Bun.spawn(["cat"], { stdio: [new ReadableStream({ pull }), "ignore", "ignore"], onExit });
      process.kill(child.pid, "SIGSTOP");
      await Bun.sleep(1);
      child.unref();
      return child.pid;
    });
    await onThread(async () => {
      for (process.kill(pid, "SIGCONT"); !state.hasExited;) await new Promise(setImmediate);
    });
    assert.strictEqual(state.left, 0);
  },

  async "a body that a Thread has claimed is not read behind its back"() {
    const claim = response => (new Response("", response), response);
    const [isMade, hasAsked, state] = [barrier(2), barrier(2), {}];
    const wasUsedWhileBlocked = onThread(() => {
      state.response = claim(new Response("text"));
      isMade();
      hasAsked();
      Bun.sleepSync(50);
      return state.response.bodyUsed;
    });
    isMade();
    const text = state.response.text();
    hasAsked();
    assert.deepStrictEqual([await wasUsedWhileBlocked, await text], [false, "text"]);
  },

  async "each Thread samples the delay of its own event loop"() {
    const [haveEnabled, isDone] = [barrier(3), barrier(2)];
    const enable = () => {
      const histogram = monitorEventLoopDelay({ resolution: 1 });
      histogram.enable();
      return histogram;
    };
    const turning = onThread(async () => {
      const histogram = enable();
      haveEnabled();
      await onThread(() => (enable(), Bun.sleep(1)));
      for (const { count } = histogram; histogram.count < count + 5;) await Bun.sleep(1);
      isDone();
    });
    const blocked = onThread(() => {
      const histogram = enable();
      haveEnabled();
      isDone();
      return histogram.count;
    });
    haveEnabled();
    assert.deepStrictEqual(await Promise.all([turning, blocked]), [undefined, 0]);
  },

  async "the Date header advances while the Thread of another server is blocked"() {
    const [hasServed, isDone] = [barrier(2), barrier(2)];
    const withServer = run =>
      onThread(async () => {
        using server = Bun.serve({ port: 0, fetch: () => new Response() });
        await run(async () => (await fetch(server.url)).headers.get("date"));
      });
    const blocked = withServer(async date => (await date(), hasServed(), isDone()));
    hasServed();
    await withServer(async date => {
      for (const first = await date(); (await date()) === first;) await Bun.sleep(20);
    });
    isDone();
    await blocked;
  },

  async "an HTTP server refuses connections that it could not time out"() {
    const warnings = [];
    process.removeAllListeners("warning").on("warning", ({ name }) => warnings.push(name));
    const refuses =
      (server, event = "connection") =>
      () => {
        const connect = () => Object.assign(new PassThrough(), { alpnProtocol: "http/1.1" });
        const [heard, unheard, errors] = [connect(), connect(), []];
        server.once("clientError", ({ name, message }, socket) =>
          errors.push(name, message, socket.end("400") === heard),
        );
        for (const socket of [heard, unheard]) server.emit(event, socket);
        const message = "An HTTP server can only be given connections by the thread that it listens on";
        assert.deepStrictEqual(errors, ["ConcurrentAccessError", message, true]);
        assert.deepStrictEqual([heard.destroyed, unheard.destroyed], [true, true]);
      };
    await besideAnyThreads(() =>
      onThread(async () => {
        const server = createImpatientServer();
        for (let round = 0; round < 2; round++) {
          await using _ = server.listen(0, "127.0.0.1");
          new Thread(refuses(server)).join();
          await once(server, "listening");
          assert.strictEqual(await statusOf(server, "GET / HT"), "408");
          await onThread(refuses(server));
          await onThread(() => (server.emit("listening"), refuses(server)()));
          assert.strictEqual(await statusOf(server, "GET / HT"), "408");
        }
      }),
    );
    const withoutSocket = http.createServer();
    withoutSocket.emit("listening");
    await onThread(refuses(withoutSocket));
    await onThread(() => (withoutSocket.emit("listening"), refuses(withoutSocket)()));
    await onThread(refuses(await listening(https.createServer())));
    for (const server of [https.createServer(), http2.createSecureServer({ allowHTTP1: true })]) {
      const listened = listening(server);
      new Thread(refuses(server, "secureConnection")).join();
      await onThread(refuses(await listened, "secureConnection"));
    }
    assert.deepStrictEqual(warnings, ["ConcurrentAccessError"]);
  },

  async "an HTTP server takes the connections of any thread while it does not listen"() {
    const server = createImpatientServer();
    const serve = async () => assert.strictEqual(await statusOf(server, "GET / HTTP/1.0\r\n\r\n"), "200");
    const listen = async () => {
      await once(server.listen(0, "127.0.0.1"), "listening");
      assert.strictEqual(await statusOf(server, "GET / HT"), "408");
      await once(server.close(), "close");
    };
    await Promise.all([onThread(serve), onThread(serve)]);
    await listen();
    await onThread(serve);
    await onThread(listen);
    await serve();
    // It is unref'd, so it closes with its thread.
    await onThread(() => listening(server));
    await serve();
  },

  // Only ASAN notices.
  async "a closed server is not freed while its Thread blocks in its callback"() {
    const [isListening, isBlocked, hasCollected, state] = [barrier(2), barrier(2), barrier(2), {}];
    const close = (_, socket) => {
      socket.destroy();
      state.server.closeAllConnections();
      state.server.close();
      state.server = null;
      queueMicrotask(block);
    };
    const block = () => (isBlocked(), hasCollected());
    const owner = onThread(() => {
      state.server = http.createServer().on("clientError", close).listen(0);
      state.port = state.server.address().port;
      isListening();
    });
    isListening();
    quiet(net.connect(state.port, "127.0.0.1")).resume().write("\0\r\n\r\n");
    await onThread(async () => {
      isBlocked();
      for (let i = 0; i < 3; i++) await (Bun.gc(true), Bun.sleep(1));
      hasCollected();
    });
    await owner;
  },

  async "a read of a body whose owner joins the reader is rejected"() {
    const deadlock = name =>
      `Deadlock: the thread that has this ${name} is waiting for this thread to end. Use asyncJoin() instead of join()`;
    const read = response =>
      response
        .text()
        .catch(error => (error.message === deadlock(response.constructor.name) ? "Deadlock" : error.message));
    const through = (joins, run) => (joins ? new Thread(through, joins - 1, run).join() : run());
    let isRequest = false;
    const streamed = () => {
      let controller;
      const body = new ReadableStream({ start: given => void (controller = given) });
      const made = isRequest ? new Request("http://a/", { method: "POST", body, duplex: "half" }) : new Response(body);
      return [made, () => (controller.enqueue(new Uint8Array([97])), controller.close())];
    };
    const own = async () => {
      for (const joins of [0, 2]) {
        for (const order of ["join first", "read first", "owner has begun", "second joiner", "race"]) {
          for (let round = 0; round < (order === "race" ? 50 : 1); round++) {
            const [[response, end], hasAsked] = [streamed(), barrier(order === "race" ? 1 : 2)];
            if (order === "join first") assert.strictEqual(await through(joins + 1, () => read(response)), "Deadlock");
            else {
              const reader = new Thread(() => [read(response), hasAsked()][0]);
              if (order !== "race") hasAsked();
              // Either joins first.
              if (order === "second joiner") new Thread(() => void reader.join());
              while (order === "owner has begun" && !response.bodyUsed) await new Promise(setImmediate);
              assert.strictEqual(await through(joins, () => reader.join()), "Deadlock");
            }
            end();
            await new Promise(setImmediate);
            if (order !== "owner has begun") assert.strictEqual(await response.text(), "a");
          }
        }
      }

      const [far] = streamed();
      assert.strictEqual(await through(200, () => read(far)), "Deadlock");

      // Joins of other Threads, and by other Threads, are no deadlock.
      const [[response, end], hasAsked] = [streamed(), barrier(2)];
      const text = onThread(() => through(2, () => [read(response), hasAsked()][0]));
      through(2, hasAsked);
      end();
      assert.strictEqual(await text, "a");
    };
    for (isRequest of [false, true]) (await own(), await onThread(own));
  },

  async "a rewrite goes on as its Thread after that has ended"() {
    for (const beside of [run => run(), besideBusyThreads, besideBlockedThread]) {
      const ready = Promise.withResolvers();
      const { text } = await onThread(() => {
        const target = new EventTarget();
        const element = it => (target.dispatchEvent(new Event("a")), it.setInnerContent("b"), ready.promise);
        return { text: new HTMLRewriter().on("a", { element }).transform(new Response("<a></a><a></a>")).text() };
      });
      await beside(async () => {
        ready.resolve();
        assert.strictEqual(await text, "<a>b</a><a>b</a>");
      });
    }
  },

  async "an abandoned rewrite fails as its Thread after that has ended"() {
    for (const chain of [page => page, page => new HTMLRewriter().transform(page)]) {
      const [responses, state] = [[], { isCancelled: false }];
      while (!state.isCancelled) {
        await onThread(async () => {
          responses.push(abandonRewrite(chain(unfinishedPage(() => (state.isCancelled = true)))));
          await Bun.sleep(1);
        });
        await onThread(() => (Bun.gc(true), Bun.sleep(1)));
      }
    }
  },

  async "an abandoned rewrite fails on its own Thread"() {
    await onThreadBesideCollectors(async () => {
      const cancelled = Promise.withResolvers();
      const response = abandonRewrite(unfinishedPage(() => cancelled.resolve(Thread.current.id)));
      using keepAlive = setInterval(ignore, 1e6, response);
      assert.strictEqual(await cancelled.promise, Thread.current.id);
      await assert.rejects(response.text(), /will never settle/);
    });
  },

  async "a server hears of an abandoned rewrite on its own Thread"() {
    await onThreadBesideCollectors(async () => {
      using server = Bun.serve({
        port: 0,
        fetch: () => abandonRewrite(new Response("<a></a>")),
        error: () => Response.json(Thread.current.id),
      });
      assert.strictEqual(await (await fetch(server.url)).json(), Thread.current.id);
    });
  },

  async "an abandoned rewrite does not interrupt the end of its Thread"() {
    using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: ignore } });
    const [port, isEnding, hasCollected, state] = [server.port, barrier(2), barrier(2), {}];
    const owner = onThread(async () => {
      const element = () => (state.promise = neverSettles());
      new HTMLRewriter().on("a", { element }).transform(new Response("<a></a>"));
      await whileEnding(port, () => (isEnding(), hasCollected()));
      const socket = net.connect(port, "127.0.0.1");
      await once(socket, "connect");
      quiet(socket.unref()).on("close", () => setTimeout(() => (state.hasFired = true), 20));
    });
    await onThread(() => (isEnding(), (state.promise = null), Bun.gc(true), hasCollected()));
    await owner;
    assert.ok(!state.hasFired);
  },

  async "an abandoned rewrite wakes its Thread while that ends"() {
    using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: ignore } });
    const port = server.port;
    const close = () => {
      const cmd = isWindows ? ["ping", "-n", "100", "127.0.0.1"] : ["sleep", "100"];
      const child = Bun.spawn(cmd, { stdio: ["ignore", "ignore", "ignore"] });
      const text = abandonRewrite(new Response("<a></a>")).text();
      text.catch(() => child.kill());
    };
    await onThreadBesideCollectors(() => whileEnding(port, close));
  },

  async "a Thread ends when its abandoned S3 writer is collected"() {
    using server = Bun.serve({ port: 0, fetch: () => new Response() });
    await onThreadBesideCollectors(() => void s3File(server).writer().write("a"));
  },

  async "what a close handler opens and unrefs is closed with its Thread"() {
    using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: ignore } });
    const [port, state, token] = [server.port, {}, crypto.randomUUID()];
    const serve = () => {
      const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        routes: { "/": () => new Response(null, { headers: { token } }) },
      });
      server.unref();
      state.url = server.url.href;
    };
    for (const close of [serve, () => queueMicrotask(serve)]) {
      let outcome;
      for (let tries = 0; tries < 5; tries++) {
        state.url = "";
        await onThread(() => whileEnding(port, close));
        assert.ok(state.url);
        outcome = await onThread(() =>
          fetch(state.url, { method: "HEAD" }).then(
            ({ status, headers }) => `${status} ${headers.get("token") === token ? "with" : "without"} our token`,
            error => error.code ?? error,
          ),
        );
        // Another process can take the closed port. Any other outcome could come from our server.
        if (outcome !== "200 without our token") break;
      }
      assert.strictEqual(outcome, "ECONNREFUSED");
    }
    const bind = port => Bun.udpSocket({ hostname: "127.0.0.1", port });
    await onThread(() => whileEnding(port, () => bind(0).then(it => (it.unref(), (state.port = it.port)))));
    assert.ok(state.port);
    (await bind(state.port)).close();
  },

  async "a Thread does not close the server of one that starts while it ends"() {
    const [isEnding, isServing] = [barrier(2), barrier(2)];
    const first = onThread(async () => {
      const { promise, resolve } = Promise.withResolvers();
      const socket = { data: ignore, open: it => resolve(it.unref()), close: () => (isEnding(), isServing()) };
      const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket });
      await whileEnding(listener.port, ignore);
      await promise;
      listener.unref();
    });
    isEnding();
    await onThread(async () => {
      using server = Bun.serve({ port: 0, fetch: () => new Response("text") });
      const url = server.url;
      isServing();
      await first;
      assert.strictEqual(await (await fetch(url)).text(), "text");
    });
  },

  async "a download is aborted when its Thread ends"() {
    const start = controller => controller.enqueue(new Uint8Array(4e6));
    using server = Bun.serve({ port: 0, fetch: () => new Response(new ReadableStream({ start })) });
    await besideAnyThreads(async () => {
      for (const prepare of [ignore, response => response.body]) {
        const response = await onThread(() => fetch(server.url).then(response => (prepare(response), response)));
        await assert.rejects(response.text(), { name: "AbortError" });
      }
    });
  },

  async "an upload is cancelled before its Thread ends, though the response is dropped meanwhile"() {
    const head = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\na";
    const data = (socket, bytes) => bytes.includes("POST") && socket.write(head);
    using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data } });
    const port = server.port;
    for (let i = 0; i < 20; i++) {
      const state = { isCancelled: false };
      await onThread(async () => {
        const { body } = unfinishedPage(() => (state.isCancelled = true));
        const response = await fetch(`http://127.0.0.1:${port}`, { method: "POST", body });
        await whileEnding(port, () => response.body.cancel());
      });
      assert.ok(state.isCancelled);
    }
  },

  async "an S3 download fails before its Thread ends"() {
    const start = controller => controller.enqueue(new Uint8Array(1 << 20));
    using server = Bun.serve({ port: 0, fetch: () => new Response(new ReadableStream({ start })) });
    const leaveUnread = () => {
      const download = s3File(server).stream();
      const pull = () => Bun.write(devNull, new Response(download));
      return new Response(new ReadableStream({ pull }, { highWaterMark: 0 }));
    };
    const repeat = async () => {
      for (let i = 0; i < 10; i++) await assert.rejects((await onThread(leaveUnread)).bytes(), { name: "S3Error" });
    };
    await Promise.all(Array.from({ length: 6 }, repeat));
  },

  async "the listener of a Thread that has ended waits for a stack"() {
    const [controller, state] = [new AbortController(), { started: 0, failed: 0, isDone: 0, wasCalled: false }];
    await onThread(() => controller.signal.addEventListener("abort", () => (state.wasCalled = true)));
    const block = () => (state.started++, Atomics.wait(state, "isDone", 0));
    for (let count = 1; count < 12 && !state.failed; count++) {
      onThread(block).catch(() => state.failed++);
      while (state.started + state.failed < count) await Bun.sleep(1);
    }
    controller.abort();
    await Bun.sleep(30);
    Atomics.store(state, "isDone", 1);
    Atomics.notify(state, "isDone");
    while (!state.wasCalled) await Bun.sleep(1);
  },

  async "a resolver keeps its settings after its Thread has ended"() {
    const answerNotFound = (socket, query, port, address) => {
      query.writeUInt16BE(0x8183, 2);
      socket.send(query, port, address);
    };
    const bind = data => Bun.udpSocket({ hostname: "127.0.0.1", socket: { data, error: ignore } });
    const sockets = await Promise.all([ignore, answerNotFound].map(bind));
    const servers = sockets.map(socket => `127.0.0.1:${socket.port}`);
    const response = await onThread(async () => {
      const resolver = new dns.promises.Resolver({ timeout: 250 });
      resolver.setServers(servers);
      await assert.rejects(resolver.resolve4("a.test"), { code: "ENOTFOUND" });
      // No socket can be bound to it.
      resolver.setLocalAddress("192.0.2.1");
      const pull = async controller => {
        assert.deepStrictEqual(resolver.getServers(), servers);
        await assert.rejects(resolver.resolve4("b.test"), { code: "ECONNREFUSED" });
        controller.close();
      };
      return new Response(new ReadableStream({ pull }, { highWaterMark: 0 }));
    });
    await response.text();
    for (const socket of sockets) socket.close();
  },

  async "Threads that have used a signal leave nothing behind"() {
    const { signal } = new AbortController();
    const use = () => (signal.addEventListener("abort", ignore), signal.removeEventListener("abort", ignore));
    for (let i = 0; i < 500; i++) await onThread(use);
    Bun.gc(true);
    assert.ok(heapStats().objectTypeCounts.AbortSignal < 100 && !signal.aborted);
  },

  async "a collected channel keeps its own Thread alive, and no other"() {
    const [isMade, state] = [barrier(2), { hasEnded: false }];
    const owner = onThread(() => void ((state.channel = new BroadcastChannel("a")), setImmediate(isMade)));
    owner.then(() => (state.hasEnded = true));
    isMade();
    state.channel = null;
    for (let i = 0; i < 3; i++) await onThread(() => (Bun.gc(true), Bun.sleep(1)));
    assert.ok(!state.hasEnded);
    setImmediate(process.exit);
  },

  async "a Thread ends though a channel of its close handler is collected"() {
    using server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: ignore } });
    const port = server.port;
    const close = () => {
      for (let i = 0; i < 10; i++) new BroadcastChannel("a");
      Bun.gc(true);
    };
    await onThread(() => whileEnding(port, close));
  },

  async "VMs are destroyed while their Threads have timers"() {
    const haveStarted = barrier(4);
    const turn = () => void setImmediate(turn);
    for (let i = 0; i < 3; i++) new Thread(() => (setInterval(ignore, 1e6), turn(), haveStarted()));
    haveStarted();
    setImmediate(process.exit);
  },
};

await cases[process.argv[2]]();
console.log("ok");
