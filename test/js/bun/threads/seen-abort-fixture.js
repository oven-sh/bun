import { heapStats } from "bun:jsc";
import assert, { deepStrictEqual as same } from "node:assert";
import { spawn } from "node:child_process";
import { addAbortListener, EventEmitter, on, once } from "node:events";
import { closeSync } from "node:fs";
import { open } from "node:fs/promises";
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
const readsToEnd = [process.env.BUN, "-e", "console.log(); await Bun.stdin.text()"];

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
  async "Bun.spawn()"(signal, stop) {
    // On Windows the event loop completes a write, so awaiting one delivers the abort and no child is left.
    const inputs = process.platform === "win32" ? ["", "last"] : ["", "last", "last"];
    const children = inputs.map(() => Bun.spawn(readsToEnd, { signal, stdin: "pipe" }));
    await Promise.all(children.map(it => it.stdout.getReader().read()));
    stop();
    for (const [index, { stdin }] of children.entries()) {
      if (inputs[index]) stdin.write(inputs[index]);
      same(typeof (await stdin.end()), "number");
      await holdUpEventLoop();
    }
    return (await Promise.all(children.map(it => it.exited))).every(Boolean) && "reason";
  },
  async "http.request() whose end() has a chunk"(signal, stop) {
    using peer = serve();
    const request = http.request(peer.url, { method: "POST", signal, headers: { "Content-Length": 8 } });
    return await send(request, peer, stop, () => {
      assert.throws(() => request.end({}), { code: "ERR_INVALID_ARG_TYPE" });
      request.end("rest");
      same([request.writableEnded, request.writableFinished], [true, false]);
    });
  },
  async "a request of node:http2 whose end() has a chunk"(signal, stop) {
    using peer = await serveHTTP2();
    const session = http2.connect(peer.url, { rejectUnauthorized: false }).on("error", ignore);
    const request = session.request({ ":method": "POST" }, { signal });
    return await send(request, peer, stop, () => request.end("rest"));
  },
  "finished() after end()"(signal, stop, final) {
    const stream = sink({ signal, final, autoDestroy: false });
    stop();
    return finished(stream.end());
  },
  "toArray() after the end"(signal, stop) {
    const stream = new Duplex({ signal, read: ignore });
    stop();
    stream.push(null);
    return stream.toArray();
  },
  "on() of what another thread closes"(signal, stop) {
    const emitter = new EventEmitter();
    const result = Array.fromAsync(on(emitter, "data", { signal, close: ["end"] }));
    new Thread(() => (stop(), emitter.emit("end"))).join();
    return result;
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
    assert(response.end("last").writableEnded);
    response.on("error", ignore).end(new SharedArrayBuffer(1));
    return await received.text().catch(it => it.code === "ECONNRESET" && "reason");
  },
  async "a response of node:http2"(signal, stop) {
    const server = http2.createServer((_, it) => addAbortSignal(signal, it.on("error", ignore)).write("half"));
    await once(server.listen(0, "127.0.0.1"), "listening");
    const session = http2.connect(`http://127.0.0.1:${server.address().port}`).on("error", ignore);
    const request = session.request().end();
    const [[, response]] = await Promise.all([once(server, "request"), once(request, "data")]);
    stop();
    response.end("last");
    await errorOf(request.resume());
    session.destroy();
    server.close();
    return request.rstCode && "reason";
  },
  "a Writable whose last write stops early": (signal, stop, final) =>
    errorOf(sink({ signal, final, write: (_, __, done) => setImmediate(() => (stop(), done())) }).end("rows")),
  "a pipeline() in a pipeline()": (signal, stop, final) =>
    pipeline(rows(begun, stop), (source, options) => pipeline(source, sink({ final }), options), { signal }).catch(
      error => error.name === "AbortError" && "reason",
    ),
  "a fetch() in a pipeline()": (signal, stop) =>
    uploadRows(stop, (url, source) =>
      pipeline(source, (body, inner) => fetch(url, { method: "POST", body, signal: ofAny(inner.signal) }), { signal }),
    ).then(error => error.name === "AbortError" && "reason"),
  "a pipeline() in two others"(signal, stop, final) {
    const nest = last => (source, inner) => pipeline(source, last, { signal: ofAny(inner.signal) });
    return pipeline(rows(begun, stop), nest(nest(sink({ final }))), { signal }).catch(
      it => it.name === "AbortError" && "reason",
    );
  },
  "pipeTo() with a Request that follows a stage's signal"(signal, stop, close) {
    const stage = async (source, inner) =>
      ReadableStream.from(source).pipeTo(new WritableStream({ close }), {
        signal: ofRequest(await onThread(ofAny, inner.signal)),
      });
    return pipeline(rows(begun, stop), stage, { signal }).catch(it => it.name === "AbortError" && "reason");
  },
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
  "finished()": (signal, stop) => finished(Readable.from(rows(begun, stop)).resume(), { signal }),
  "finished() of a web stream"(signal, stop) {
    const stream = ReadableStream.from(rows(begun, stop));
    stream.pipeTo(new WritableStream());
    return finished(stream, { signal });
  },
  "on()": (signal, stop) => Array.fromAsync(on(Readable.from(rows(begun, stop)), "data", { signal, close: ["end"] })),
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
    await holdUpEventLoop();
    return (await child.exited) && "reason";
  },
};

for (const method of ["end", "destroy"]) {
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

/** Another thread can start one child with the result, and wait for its end without running its event loop. */
function watchChild() {
  const state = { isGone: 0 };
  const close = () => (Atomics.store(state, "isGone", 1), Atomics.notify(state, "isGone"));
  const socket = { open: () => (state.hasBegun = true), data: ignore, close };
  const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket });
  const source = `require("node:net").connect(${server.port}, "127.0.0.1")`;
  return {
    command: [process.env.BUN, "-e", source],
    untilBegun: child => until(() => (same([child.exitCode, child.signalCode], [null, null]), state.hasBegun)),
    waitUntilGone: () => Atomics.wait(state, "isGone", 0, 15_000) !== "timed-out",
    [Symbol.dispose]: () => server.stop(true),
  };
}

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

/** On the client's side and on the server's, `end` is called after another thread's abort. */
async function expectHTTP2Reset(end, code) {
  const server = http2.createServer();
  await once(server.listen(0, "127.0.0.1"), "listening");
  const session = http2.connect(`http://127.0.0.1:${server.address().port}`);
  using _ = { [Symbol.dispose]: () => (session.destroy(), server.close()) };
  for (const isOnServer of [false, true]) {
    const controller = new AbortController();
    const { signal } = controller;
    const request = session.request({ ":method": "POST" }, isOnServer ? {} : { signal });
    const [response] = await once(server, "stream");
    response.respond();
    await once(request, "response");
    const [own, peer] = isOnServer ? [addAbortSignal(signal, response), request] : [request, response];
    const error = errorOf(own);
    peer.on("error", ignore).resume();
    abortElsewhere(controller);
    end(own);
    await until(() => peer.destroyed);
    same([(await error)?.code, peer.rstCode], [code, http2.constants.NGHTTP2_CANCEL]);
  }
}

const cases = {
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
      for (let i = 0; i < 200; i++) await Promise.try(() => signal.throwIfAborted()).catch(ignore);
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

  async "a Writable that ends and is destroyed after an abort emits an error"() {
    const controller = new AbortController();
    const stream = sink({ signal: controller.signal, final: ignore });
    abortElsewhere(controller);
    same((await errorOf(stream.end().destroy()))?.cause, "reason");
  },

  async "writes and events go through until the abort has reached their thread"() {
    const [controller, target, seen] = [new AbortController(), new EventTarget(), []];
    const { signal } = controller;
    const stream = sink({ signal, write: (it, _, done) => (seen.push(String(it)), done()) }).on("error", ignore);
    target.addEventListener("event", it => seen.push(it.type), { signal });
    let source;
    const piped = new ReadableStream({ start: it => void (source = it) }).pipeTo(
      new WritableStream({ write: it => void seen.push(it) }),
      { signal },
    );
    abortElsewhere(controller);
    stream.write("write");
    target.dispatchEvent(new Event("event"));
    source.enqueue("chunk");
    await piped.catch(ignore);
    same(seen, ["write", "event", "chunk"]);
  },

  async "pipelines can be nested deeply, each with any() of the signals so far"() {
    const page = (depth, signal) =>
      pipeline(
        ["row"],
        async (source, inner) => {
          await Array.fromAsync(source);
          if (depth) await page(depth - 1, AbortSignal.any([signal, inner.signal]));
        },
        { signal },
      );
    await page(50, new AbortController().signal);
  },

  async "a loop that retries a fetch() hears of the first abort"() {
    using peer = serve();
    const [second, first] = [new AbortController(), new AbortController()];
    const [signal, errors] = [AbortSignal.any([second.signal, first.signal]), []];
    let isStopped = false;
    signal.onabort = () => (isStopped = true);
    new Thread(() => (first.abort("first"), second.abort("second"))).join();
    while (!isStopped && errors.length < 100) errors.push(await upload(peer, signal));
    same([isStopped, errors, signal.reason], [true, ["first"], "first"]);
  },

  async "a response whose end is withheld counts as ended, and fails"() {
    for (const [status, body] of [[200, new ArrayBuffer(4)], [200, "half"], [204]]) {
      const controller = new AbortController();
      await using server = http.createServer();
      await once(server.listen(0, "127.0.0.1"), "listening");
      const received = fetch(`http://127.0.0.1:${server.address().port}`)
        .then(it => it.text())
        .catch(it => it.code);
      const [, response] = await once(server, "request");
      const outcome = finished(addAbortSignal(controller.signal, response)).catch(it => it.code);
      abortElsewhere(controller);
      response.statusCode = status;
      if (body) response.setHeader("Content-Length", 4);
      let isSent = false;
      response.end(body, () => (isSent = true));
      assert(response.headersSent && response.writableEnded);
      same(
        [await outcome, response.writableFinished, await received, isSent],
        ["ERR_STREAM_PREMATURE_CLOSE", false, "ECONNRESET", false],
      );
    }
  },

  async "a socket that ends and is destroyed after an abort needs no error listener"() {
    using peer = serve();
    const controller = new AbortController();
    const socket = net.connect({ port: new URL(peer.url).port, signal: controller.signal });
    await once(socket, "connect");
    abortElsewhere(controller);
    same(await new Promise(resolve => socket.end().destroy().on("close", resolve)), true);
  },

  async "a request whose end is withheld fails a corked write, and does not call back for the end"() {
    using peer = serve();
    const [controller, calls] = [new AbortController(), []];
    const request = http.request(peer.url, { method: "POST", signal: controller.signal });
    await send(
      request,
      peer,
      () => abortElsewhere(controller),
      () => {
        request.cork();
        request.cork();
        request.write("more", error => calls.push(error?.code));
        request.end("last", () => calls.push("end"));
      },
    );
    same(calls, ["ABORT_ERR"]);
  },

  "an HTTP/2 stream that ends and is destroyed after an abort fails": () =>
    expectHTTP2Reset(it => it.end("last").destroy(), "ABORT_ERR"),

  async "an HTTP/2 stream that is written to after its withheld end is reset"() {
    for (const last of [undefined, "last"])
      await expectHTTP2Reset(it => it.end(last).write("late"), "ERR_STREAM_WRITE_AFTER_END");
  },

  async "work is aborted though a listener ends it, if one of them has the signal of a Request"() {
    const starts = {
      pipeTo(signal, close) {
        let source;
        const stream = new ReadableStream({ start: it => void (source = it) });
        return [stream.pipeTo(new WritableStream({ close }), { signal }), () => source.close()];
      },
      Writable: (signal, final, stream = sink({ signal, final })) => [finished(stream), () => stream.end()],
      pipeline: (signal, final, stream = sink({ final })) => [
        pipeline(new Readable({ read: ignore }), stream, { signal }),
        () => stream.end(),
      ],
    };
    for (const name in starts) {
      for (const [forWork, forListener] of [
        [ofRequest, it => it],
        [it => it, ofRequest],
      ]) {
        await onThread(async controller => {
          let commits = 0;
          const [result, end] = starts[name](forWork(controller.signal), done => void (commits++, done?.()));
          forListener(controller.signal).onabort = () => Promise.try(end).catch(ignore);
          await new Promise(setImmediate);
          abortElsewhere(controller);
          const error = await result.catch(it => it);
          same([name, error?.cause ?? error, commits], [name, "reason", 0]);
        }, new AbortController());
      }
    }
  },

  async "the operators of a Readable stop at once, and fail after the listeners"() {
    for (const name of ["forEach", "some", "find", "map", "filter"]) {
      const controller = new AbortController();
      let [calls, isHeard] = [0, false];
      controller.signal.onabort = () => (isHeard = true);
      const visit = () => void (++calls === 3 && abortElsewhere(controller));
      const result = Readable.from(Array(100).fill(0))[name](visit, { signal: controller.signal });
      await assert.rejects(result.toArray?.() ?? result, { name: "AbortError" }, name);
      same([calls, isHeard], [3, true]);
    }
  },

  async "writeFile() with any() fails if its source has stopped early"() {
    const controller = new AbortController();
    const signal = ofAny(controller.signal);
    await using file = await open("written", "w");
    function* source() {
      yield "half";
      abortElsewhere(controller);
    }
    await assert.rejects(file.writeFile(source(), { signal }), { cause: "reason" });
    assert(signal.aborted);
  },

  async "a child with the signal of a Request is killed before the listeners of the given signal run"() {
    using watcher = watchChild();
    let wasGone;
    await onThread(async controller => {
      await using child = Bun.spawn(watcher.command, { signal: ofRequest(controller.signal) });
      await watcher.untilBegun(child);
      controller.signal.onabort = () => (wasGone = watcher.waitUntilGone());
      abortElsewhere(controller);
      await child.exited;
    }, new AbortController());
    assert(wasGone);
  },

  async "writeFile() does not wait for the listeners of a signal that reads as aborted"() {
    const [controller, lock, state] = [new AbortController(), new Lock(), {}];
    const { signal } = controller;
    signal.onabort = () => lock.hold(() => (state.heard = true));
    await using file = await open("written", "w");
    function* source() {
      abortElsewhere(controller);
      yield "half";
    }
    await assert.rejects(
      lock.asyncHold(() => file.writeFile(source(), { signal })),
      { cause: "reason" },
    );
    await until(() => state.heard);
  },

  async "a child with a Request that was given any() is killed after the listeners of a source"() {
    if (process.platform === "win32") return;
    const controller = new AbortController();
    using watcher = watchChild();
    await onThread(async given => {
      await using child = Bun.spawn(watcher.command, { signal: ofRequest(given) });
      await watcher.untilBegun(child);
      let wasGone;
      // On macOS, a SIGTERM that follows at once can overtake the SIGKILL.
      controller.signal.onabort = () => (Bun.sleepSync(20), child.kill("SIGKILL"), (wasGone = watcher.waitUntilGone()));
      abortElsewhere(controller);
      await child.exited;
      same([child.signalCode, wasGone], ["SIGKILL", true]);
    }, ofAny(controller.signal));
  },

  async "a child's stdin waits for the signal of a Request that nothing else follows any more"() {
    const uses = [
      signal => ReadableStream.from([]).pipeTo(new WritableStream(), { signal }),
      async signal => ((signal.onabort = ignore), await null, (signal.onabort = null)),
    ];
    for (const use of uses) {
      await onThread(async controller => {
        let used;
        const start = signal => ((used = use(signal)), Bun.spawn(readsToEnd, { signal, stdin: "pipe" }));
        await using child = await Promise.resolve(controller.signal).then(ofRequest).then(start);
        await used;
        await child.stdout.getReader().read();
        Bun.gc(true);
        abortElsewhere(controller);
        child.stdin.end();
        await holdUpEventLoop();
        assert(await child.exited, String(use));
      }, new AbortController());
    }
  },

  async "a stream that is given a signal through a Proxy doesn't finish"() {
    const controller = new AbortController();
    let isFinal = false;
    const stream = new Writable({ final: done => ((isFinal = true), done()) });
    addAbortSignal(controller.signal, new Proxy(new Proxy(stream, { isExtensible: assert.fail }), {}));
    abortElsewhere(controller);
    same([await finished(stream.end()).catch(it => it.code), isFinal], ["ABORT_ERR", false]);
  },

  async "the end of a Proxy that forwards to stderr isn't withheld"() {
    const controller = new AbortController();
    const stream = process.stderr.on("error", ignore);
    const get = (_, key) => (key === "_writableState" ? new Proxy(stream[key], {}) : stream[key]);
    const proxy = new Proxy({}, { get, set: (_, key, it) => Reflect.set(stream, key, it) });
    addAbortSignal(controller.signal, proxy);
    abortElsewhere(controller);
    assert.ifError(await new Promise(resolve => proxy.end(resolve)));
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
    let isEnded = false;
    const stream = new Duplex({ read: () => stream.push(null), final: () => (isEnded = true) });
    await pipeline(stream, sink(), { signal: controller.signal });
    abortElsewhere(controller);
    stream.end();
    assert(isEnded);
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
