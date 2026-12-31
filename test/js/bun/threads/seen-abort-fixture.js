import { heapStats } from "bun:jsc";
import assert, { deepStrictEqual as same } from "node:assert";
import { spawn } from "node:child_process";
import { addAbortListener, EventEmitter, on, once } from "node:events";
import { closeSync } from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import net from "node:net";
import { addAbortSignal, Duplex, Readable, Writable } from "node:stream";
import { finished, pipeline } from "node:stream/promises";
import nodeFetch from "node-fetch";
import undici from "undici";

const ignore = () => {};
const onThread = (fn, ...args) => new Thread(fn, ...args).asyncJoin();
const ofRequest = signal => new Request("data:,", { signal }).signal;
const ofAny = signal => AbortSignal.any([AbortSignal.timeout(1e9), signal]);
// No task runs on this thread meanwhile.
const abortElsewhere = controller => new Thread(() => controller.abort("reason")).join();

async function until(condition) {
  for (const end = Date.now() + 60_000; !condition(); await Bun.sleep(1)) assert(Date.now() < end, String(condition));
}

/** Lets an end that should not be sent get out before this thread's event loop runs. */
async function holdUpEventLoop() {
  for (let i = 0; i < 50; i++) await null;
  await new Promise(process.nextTick);
  Bun.sleepSync(20);
}

/** The Thread stays away from its event loop until the result is disposed of. */
async function onBlockedThread(fn) {
  const state = { go: 0 };
  const thread = new Thread(() => {
    state.result = { value: fn() };
    Atomics.wait(state, "go", 0);
  });
  await until(() => state.result);
  const release = () => (Atomics.store(state, "go", 1), Atomics.notify(state, "go"), thread.asyncJoin());
  return { ...state.result, [Symbol.asyncDispose]: release };
}

/** For one upload. `outcome` says whether the client has ended the body, or cut it off. */
function serve() {
  const server = Bun.serve({
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      try {
        for await (const _ of request.body) peer.hasBegun = true;
        peer.outcome = "complete";
      } catch {
        peer.outcome = "cut";
      }
      return new Response();
    },
  });
  const peer = { url: server.url.href, [Symbol.dispose]: () => server.stop(true) };
  return peer;
}

async function serveHTTP2() {
  const server = http2.createSecureServer(JSON.parse(process.env.TLS));
  const sessions = [];
  server.on("session", session => sessions.push(session.on("error", ignore)));
  server.on("stream", stream => {
    stream.on("error", ignore).on("data", () => (peer.hasBegun = true));
    stream.on("end", () => stream.rstCode || stream.aborted || (peer.outcome ??= "complete"));
    stream.on("close", () => (peer.outcome ??= "cut"));
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const stop = () => (sessions.forEach(it => it.destroy()), server.close());
  const peer = { url: `https://127.0.0.1:${server.address().port}/`, [Symbol.dispose]: stop };
  return peer;
}

async function expectCut(peer) {
  await until(() => peer.outcome);
  same(peer.outcome, "cut");
}

async function* rows(peer, stop) {
  yield "half";
  await until(() => peer.hasBegun);
  stop();
  holdUpEventLoop();
}

const uploads = {
  "a generator": (peer, stop) => ({ body: rows(peer, stop) }),
  "a direct stream": (peer, stop) => ({
    body: new ReadableStream({
      type: "direct",
      async pull(sink) {
        for await (const row of rows(peer, stop)) sink.write(row);
        sink.close();
      },
    }),
  }),
  "a known length": (peer, stop) => ({
    headers: { "Content-Length": "8" },
    body: (async function* () {
      yield* rows(peer, stop);
      yield "rest";
    })(),
  }),
  "HTTP/2": (peer, stop) => ({ body: rows(peer, stop), protocol: "http2", tls: { rejectUnauthorized: false } }),
};

async function upload(peer, signal, options) {
  return fetch(peer.url, { method: "POST", signal, ...options }).catch(it => it);
}

const sink = options => new Writable({ write: (_, __, done) => done(), ...options });
const begun = { hasBegun: true };
const errorOf = stream => new Promise(resolve => stream.on("error", resolve).on("close", resolve));
const readsToEnd = [
  process.env.BUN,
  "-e",
  `console.log(); for await (const it of Bun.stdin.stream()) if (Buffer.from(it) == "last") process.exit()`,
];

/** Each ends its work in the ordinary way after `stop()`, and gives what that has failed with. `commit` must not be called. */
const consumers = {
  pipeTo: (signal, stop, close) =>
    ReadableStream.from(rows(begun, stop)).pipeTo(new WritableStream({ close }), { signal }),
  "pipeline() of a generator": (signal, stop, final) => pipeline(rows(begun, stop), sink({ final }), { signal }),
  "pipeline() of a stream": (signal, stop, final) =>
    pipeline(Readable.from(rows(begun, stop)), sink({ final }), { signal }),
  "pipeline() into a function": (signal, stop) => pipeline(rows(begun, stop), it => Array.fromAsync(it), { signal }),
  Readable: (signal, stop, commit) => Readable.from(rows(begun, stop), { signal }).on("end", commit).toArray(),
  Writable(signal, stop, final) {
    const stream = sink({ signal, final });
    stop();
    return errorOf(stream.end("last"));
  },
  async "http.request()"(signal, stop) {
    using peer = serve();
    return await send(http.request(peer.url, { method: "POST", signal }), peer, stop);
  },
  async "a request of node:http2"(signal, stop) {
    using peer = await serveHTTP2();
    const session = http2.connect(peer.url, { rejectUnauthorized: false }).on("error", ignore);
    return await send(session.request({ ":method": "POST" }, { signal }), peer, stop);
  },
  async "a socket"(signal, stop, commit) {
    using peer = serve();
    const socket = net.connect({ port: new URL(peer.url).port, signal }).on("finish", commit);
    await once(socket, "connect");
    stop();
    socket._final = commit;
    return await errorOf(socket.end());
  },
  async "Bun.spawn() with a stream"(signal, stop) {
    const peer = {};
    const child = Bun.spawn(readsToEnd, { signal, stdin: ReadableStream.from(rows(peer, stop)) });
    peer.hasBegun = await child.stdout.getReader().read();
    return (await child.exited) && "reason";
  },
  async "a fetch() that has not begun"(signal, stop, commit) {
    using server = Bun.serve({ port: 0, fetch: () => (commit(), new Response()) });
    stop();
    const result = fetch(server.url.href, { method: "POST", body: "half", signal }).catch(it => it);
    await holdUpEventLoop();
    await Bun.sleep(1);
    return await result;
  },
  "pipeline() of a function's stream": (signal, stop, final) =>
    pipeline(() => Readable.from(rows(begun, stop)), sink({ final }), { signal }),
  async "a response of node:http"(signal, stop) {
    await using server = http.createServer((_, it) => addAbortSignal(signal, it).write("half"));
    await once(server.listen(0, "127.0.0.1"), "listening");
    const [[, response], received] = await Promise.all([
      once(server, "request"),
      fetch(`http://127.0.0.1:${server.address().port}`),
    ]);
    stop();
    response.end();
    return await received.text().catch(() => "reason");
  },
  async "a response of node:http2"(signal, stop, commit) {
    const server = http2.createServer((_, it) => addAbortSignal(signal, it.on("error", ignore)).write("half"));
    await once(server.listen(0, "127.0.0.1"), "listening");
    const session = http2.connect(`http://127.0.0.1:${server.address().port}`).on("error", ignore);
    const request = session.request().end();
    const [[, response]] = await Promise.all([once(server, "request"), once(request, "data")]);
    stop();
    response.end("last");
    await errorOf(request.on("data", () => commit()));
    session.destroy();
    server.close();
    return request.rstCode && "reason";
  },
  "pipeline() with a last row": (signal, stop, commit) =>
    pipeline(
      async function* () {
        yield* rows(begun, stop);
        yield "last";
      },
      sink({ write: (row, _, done) => (row == "last" ? commit(done) : done()) }),
      { signal },
    ),
  "pipeTo() with a last row"(signal, stop, commit) {
    async function* all() {
      yield* rows(begun, stop);
      yield "last";
    }
    return ReadableStream.from(all()).pipeTo(new WritableStream({ write: row => row === "last" && commit() }), {
      signal,
    });
  },
  "a Writable whose last write stops early": (signal, stop, final) =>
    errorOf(sink({ signal, final, write: (_, __, done) => setImmediate(() => (stop(), done())) }).end("rows")),
  async "a Writable with an endless source"(signal, stop) {
    const stream = sink({ signal, highWaterMark: 16 });
    stop();
    for (let i = 0; !stream.writableNeedDrain; i++) assert(i < 100, String(stream.write("row")));
    return await errorOf(stream);
  },
  async "a byte stream that answers a read with its end"(signal, stop) {
    const pull = source => (stop(), source.close(), source.byobRequest.respond(0));
    const stream = addAbortSignal(signal, new ReadableStream({ type: "bytes", pull }));
    await stream.getReader({ mode: "byob" }).read(new Uint8Array(1));
  },
  "a pipeline() in a pipeline()": (signal, stop, final) =>
    pipeline(rows(begun, stop), (source, options) => pipeline(source, sink({ final }), options), { signal }).catch(
      error => error.name === "AbortError" && "reason",
    ),
  "a fetch() in a pipeline()": (signal, stop) =>
    uploadRows(stop, (url, source) =>
      pipeline(source, (body, inner) => fetch(url, { method: "POST", body, signal: ofAny(inner.signal) }), { signal }),
    ).then(error => error.name === "AbortError" && "reason"),
  "node-fetch": (signal, stop) =>
    uploadRows(stop, (url, source) => nodeFetch(url, { method: "POST", body: Readable.from(source), signal })),
  "undici.fetch()": (signal, stop) =>
    uploadRows(stop, (url, body) => undici.fetch(url, { method: "POST", body, signal, duplex: "half" })),
  async "undici.request()"(signal, stop, commit) {
    using server = Bun.serve({
      port: 0,
      fetch: async it => (await it.text().then(() => commit(), ignore), new Response()),
    });
    return await undici.request(server.url.href, { method: "POST", body: Readable.from(rows(begun, stop)), signal });
  },
  "a WritableStream": (signal, stop, close) =>
    ReadableStream.from(rows(begun, stop)).pipeTo(addAbortSignal(signal, new WritableStream({ close }))),
  async "the writer of a WritableStream"(signal, stop, close) {
    const writer = addAbortSignal(signal, new WritableStream({ close })).getWriter();
    await writer.write("half");
    stop();
    await writer.close();
  },
  "finished()": (signal, stop) => finished(Readable.from(rows(begun, stop)).resume(), { signal }),
  "finished() of a web stream"(signal, stop) {
    const stream = ReadableStream.from(rows(begun, stop));
    stream.pipeTo(new WritableStream());
    return finished(stream, { signal });
  },
  "once()": (signal, stop) => once(Readable.from(rows(begun, stop)).resume(), "end", { signal }),
  "once() of what another thread emits"(signal, stop) {
    const emitter = new EventEmitter();
    const result = once(emitter, "done", { signal });
    new Thread(() => (stop(), emitter.emit("done"))).join();
    return result;
  },
  "on()": (signal, stop) => Array.fromAsync(on(Readable.from(rows(begun, stop)), "data", { signal, close: ["end"] })),
  async "the last write() to a socket"(signal, stop) {
    using peer = serve();
    const socket = net.connect({ port: new URL(peer.url).port, signal, noDelay: true });
    socket.write("POST / HTTP/1.1\r\nHost: a\r\nContent-Length: 8\r\n\r\n");
    return await send(socket, peer, stop, () => socket.write("rest"));
  },
  async "the last write() to http.request()"(signal, stop) {
    using peer = serve();
    const request = http.request(peer.url, { method: "POST", signal, headers: { "Content-Length": 8 } });
    return await send(request, peer, stop, () => request.write("rest"));
  },
  async "a download of fetch()"(signal, stop) {
    using peer = serveRest(stop);
    const text = (await fetch(peer.url, { signal })).text();
    peer.sendRest();
    await text;
  },
  async "a download of http.get()"(signal, stop, commit) {
    using peer = serveRest(stop);
    const request = http.get(peer.url, { signal, agent: false });
    const error = errorOf(request);
    const [response] = await once(request, "response");
    response.on("end", commit).on("error", ignore).resume();
    // The socket is read before the next task.
    setImmediate(peer.sendRest);
    return await error;
  },
  async "Bun.spawn() with a stream that ends at once"(signal, stop) {
    const pull = sink => (stop(), sink.close(), Bun.sleepSync(200));
    const child = Bun.spawn(readsToEnd, { signal, stdin: new ReadableStream({ type: "direct", pull }) });
    return (await child.exited) && "reason";
  },
};

for (const type of [undefined, "bytes", "direct"]) {
  const streamOf = stop => {
    async function pull(source) {
      for await (const row of rows(begun, stop))
        source[type === "direct" ? "write" : "enqueue"](new TextEncoder().encode(row));
      source.close();
    }
    return new ReadableStream({ type, pull });
  };
  consumers[`a ${type ?? "default"} ReadableStream`] = (signal, stop, close) =>
    addAbortSignal(signal, streamOf(stop)).pipeTo(new WritableStream({ close }));
}

for (const method of ["end", "write", "destroy"]) {
  const args = method === "destroy" ? [] : ["last"];
  consumers[`stdin.${method}() of child_process.spawn()`] = async (signal, stop) => {
    const child = spawn(readsToEnd[0], readsToEnd.slice(1), { signal });
    const error = errorOf(child);
    await once(child.stdout, "data");
    stop();
    child.stdin[method](...args);
    await holdUpEventLoop();
    same(await new Promise(resolve => child.on("exit", resolve)), null);
    return error;
  };
}

for (const method of ["end", "write"]) {
  consumers[`stdin.${method}() of Bun.spawn()`] = async (signal, stop) => {
    const child = Bun.spawn(readsToEnd, { signal, stdin: "pipe" });
    await child.stdout.getReader().read();
    stop();
    for (let i = 0; method === "write" && i < 5; i++) {
      await child.stdin.write("last");
      await child.stdin.flush();
      Bun.sleepSync(5);
    }
    await child.stdin.end();
    await holdUpEventLoop();
    return (await child.exited) && "reason";
  };
}

const channels = {
  push: (iter, signal) => iter.push({ signal }),
  duplex: (iter, signal, [a, b] = iter.duplex({ signal })) => ({ writer: a.writer, readable: b.readable }),
  broadcast: (iter, signal, it = iter.broadcast({ signal })) => ({ writer: it.writer, readable: it.broadcast.push() }),
};

for (const [name, create] of Object.entries(channels)) {
  consumers[`${name}() of stream/iter`] = async (signal, stop) => {
    const iter = require("node:stream/iter");
    const { writer, readable } = create(iter, signal);
    const text = iter.text(readable);
    await writer.write("half");
    stop();
    if (writer.endSync() < 0) writer.end().catch(ignore);
    return await text.catch(() => "reason");
  };
}

consumers["share() of stream/iter"] = (signal, stop) => {
  const iter = require("node:stream/iter");
  return iter.text(iter.share(rows(begun, stop), { signal }).pull()).catch(() => "reason");
};

async function uploadRows(stop, start) {
  using peer = serve();
  const error = await start(peer.url, rows(peer, stop)).catch(it => it);
  await expectCut(peer);
  return error;
}

/** `sendRest` has one part of the response arrive before `stop()`, and its end after that. */
function serveRest(stop) {
  let peer;
  const head = "HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\na";
  const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: it => void (peer = it).write(head) } });
  const send = text => (peer.write(text), Bun.sleepSync(20));
  return {
    url: `http://127.0.0.1:${server.port}/`,
    sendRest: () => (send("b"), stop(), send("c")),
    [Symbol.dispose]: () => server.stop(true),
  };
}

async function send(request, peer, stop, end = () => request.end()) {
  const error = errorOf(request);
  request.write("half");
  await until(() => peer.hasBegun);
  stop();
  end();
  await holdUpEventLoop();
  await expectCut(peer);
  return error;
}

const cases = {
  async "a loop that retries a fetch() hears of the first abort"() {
    using peer = serve();
    const [second, first] = [new AbortController(), new AbortController()];
    const [signal, errors] = [AbortSignal.any([second.signal, first.signal]), []];
    let isStopped = false;
    signal.onabort = () => (isStopped = true);
    new Thread(() => (first.abort("first"), second.abort("second"))).join();
    while (!isStopped && errors.length < 100) errors.push(await upload(peer, signal));
    same([isStopped, [...new Set(errors)], signal.reason], [true, ["first"], "first"]);
  },

  async "what an abort calls does not run under the Lock of the code that ends the work"() {
    const [controller, lock, calls] = [new AbortController(), new Lock(), []];
    const { signal } = controller;
    const note = name => () => void lock.hold(() => calls.push(name));
    const child = spawn(readsToEnd[0], readsToEnd.slice(1), { signal }).on("error", note("child"));
    const stream = sink({ signal, destroy: note("destroy") });
    let source;
    new ReadableStream({ start: it => void (source = it) })
      .pipeTo(new WritableStream({ abort: note("pipe") }), { signal })
      .catch(ignore);
    await lock.asyncHold(async () => {
      abortElsewhere(controller);
      child.stdin.end();
      stream.end(note("callback"));
      source.close();
      for (let i = 0; i < 10; i++) await Promise.try(() => signal.throwIfAborted()).catch(ignore);
      await holdUpEventLoop();
    });
    await until(() => calls.length === 4);
  },

  async "pipeline() fails with an any() that is made just after an abort"() {
    await onThread(async controller => {
      controller.signal.throwIfAborted();
      abortElsewhere(controller);
      const result = pipeline(["a"], it => Array.fromAsync(it), { signal: ofAny(controller.signal) });
      await assert.rejects(result, { cause: "reason" });
    }, new AbortController());
  },

  async "a listener's end() does not overtake a write() to a request"() {
    using peer = serve();
    const controller = new AbortController();
    controller.signal.onabort = () => request.end("]");
    const request = http.request(peer.url, { method: "POST", signal: controller.signal });
    await send(
      request,
      peer,
      () => abortElsewhere(controller),
      () => {
        assert.throws(() => request.end({}), { code: "ERR_INVALID_ARG_TYPE" });
        assert(!request.write("more") && request.writableNeedDrain);
      },
    );
  },

  async "a Readable that ends and is destroyed after an abort emits an error"() {
    const controller = new AbortController();
    const stream = new Readable({ signal: controller.signal, read: ignore }).resume();
    abortElsewhere(controller);
    stream.push(null);
    same((await errorOf(stream.destroy())).cause, "reason");
  },

  async "a child gets the end of its input though this process has closed its own"() {
    if (process.platform === "win32") return;
    closeSync(0);
    const { signal } = new AbortController();
    same(await Bun.spawn(readsToEnd, { signal, stdin: ReadableStream.from(["a"]) }).exited, 0);
  },

  async "a sealed stream can be given a signal"() {
    for (const stream of [sink().on("error", ignore), new ReadableStream()])
      addAbortSignal(new AbortController().signal, Object.seal(stream));
  },

  async "a child that survives the signal gets all of its input"() {
    if (process.platform === "win32") return;
    const controller = new AbortController();
    const source = `process.on("SIGTERM", () => {}); console.log(); console.log(await Bun.stdin.text())`;
    const child = spawn(process.env.BUN, ["-e", source], { signal: controller.signal }).on("error", ignore);
    await once(child.stdout, "readable");
    controller.signal.onabort = () => child.stdin.end("c");
    abortElsewhere(controller);
    child.stdin.write("a");
    child.stdin.write("b");
    same((await child.stdout.toArray()).join(""), "\nabc\n");
  },

  async "a stream is not held up by the signal of a pipeline() that is over"() {
    const controller = new AbortController();
    let isWritten = false;
    const stream = new Duplex({ read: () => stream.push(null), write: () => (isWritten = true) });
    await pipeline(stream, sink(), { signal: controller.signal });
    abortElsewhere(controller);
    stream.write("more");
    assert(isWritten);
  },

  async "a Thread that never returns to its event loop does not keep the reasons of aborts"() {
    await onThread(() => {
      for (let i = 0; i < 1000; i++) {
        const controller = new Thread(() => new AbortController()).join();
        controller.signal.onabort = null;
        new Thread(() => controller.abort({ controller })).join();
      }
      Bun.gc(true);
      const { AbortController: count = 0 } = heapStats().objectTypeCounts;
      assert(count < 200, String(count));
    });
  },

  async "addAbortListener() passes the signal as this when the abort comes after a check"() {
    const controller = new AbortController();
    assert(!controller.signal.aborted);
    abortElsewhere(controller);
    const { promise, resolve } = Promise.withResolvers();
    addAbortListener(controller.signal, function () {
      resolve(this);
    });
    assert.strictEqual(await promise, controller.signal);
  },

  async "an upload is cut off by another thread's timeout"() {
    using peer = serve();
    const state = {};
    const waitForTimeout = signal => {
      state.isWaiting = true;
      while (!signal.aborted) Bun.sleepSync(1);
    };
    // It can only fire once its Thread is released.
    const maker = await onBlockedThread(() => AbortSignal.timeout(1));
    const result = onThread(
      signal => upload(peer, signal, { body: rows(peer, () => waitForTimeout(signal)) }),
      maker.value,
    );
    await until(() => state.isWaiting);
    await maker[Symbol.asyncDispose]();
    same((await result).name, "TimeoutError");
    await expectCut(peer);
  },
};

for (const [name, optionsFor] of Object.entries(uploads)) {
  cases[`an upload with ${name} is cut off by an abort that has not reached its thread`] = async () => {
    const check = async (run, derive, pass = it => it) => {
      using peer = await (name === "HTTP/2" ? serveHTTP2() : serve());
      const controller = new AbortController();
      await using maker = await onBlockedThread(() => pass(controller.signal));
      const reason = await run(() =>
        upload(
          peer,
          derive(maker.value),
          optionsFor(peer, () => abortElsewhere(controller)),
        ),
      );
      same(reason, "reason");
      await expectCut(peer);
    };
    for (const derive of [it => it, ofRequest, ofAny]) {
      await check(onThread, derive);
      await check(fn => fn(), derive);
      await check(onThread, derive, ofRequest);
      await check(onThread, derive, ofAny);
    }
  };
}

for (const [name, consume] of Object.entries(consumers)) {
  cases[`${name} fails with an abort that has not reached its thread`] = async () => {
    const asItIs = it => it;
    for (const [run, derive, pass] of [
      [fn => fn(), asItIs, asItIs],
      [onThread, asItIs, asItIs],
      [onThread, ofAny, asItIs],
      [onThread, ofRequest, ofAny],
    ]) {
      const controller = new AbortController();
      await using maker = await onBlockedThread(() => pass(controller.signal));
      let commits = 0;
      const commit = done => void (commits++, done?.());
      const [error, reason] = await run(async () => {
        const signal = derive(maker.value);
        let heard;
        signal.addEventListener("abort", () => (heard = signal.reason));
        const error = await consume(signal, () => abortElsewhere(controller), commit).catch(asItIs);
        return [error, heard];
      });
      same([error?.cause ?? error, reason, commits], ["reason", "reason", 0]);
    }
  };
}

export const names = Object.keys(cases);

if (import.meta.main) {
  await cases[process.argv[2]]();
  console.log("done");
}
