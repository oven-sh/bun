import { SQL } from "bun";
import { heapStats } from "bun:jsc";
import { Database } from "bun:sqlite";
import assert from "node:assert";
import { spawn } from "node:child_process";
import dgram from "node:dgram";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import net from "node:net";
import { devNull } from "node:os";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";
import { Duplex, PassThrough, Readable, Writable } from "node:stream";
import tls from "node:tls";
import zlib from "node:zlib";
import { WebSocket as WS, WebSocketServer } from "ws";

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
  "Gzip": [() => zlib.createGzip(), it => it.destroy()],
  "ReadStream": [() => fs.createReadStream(devNull), it => it.destroy()],
  "Utf8Stream": [() => new fs.Utf8Stream({ dest: devNull, sync: true }), it => it.end()],
  "net.Socket": [() => new net.Socket(), it => it.destroy()],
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

function isRefusedNow(call) {
  try {
    call();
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

async function connected(server) {
  const socket = quiet(net.connect((await listening(server)).address().port, "127.0.0.1"));
  const [[peer]] = await Promise.all([once(server, "connection"), once(socket, "connect")]);
  return { socket, peer };
}

async function http2Session() {
  const server = http2.createServer().on("stream", stream => quiet(stream).respond());
  const session = quiet(http2.connect(`http://127.0.0.1:${(await listening(server)).address().port}`));
  const [[peer]] = await Promise.all([once(server, "session"), once(session, "connect")]);
  server.on("stream", stream => stream.end("text"));
  return { server, session, peer };
}

async function textOver(session) {
  let text = "";
  for await (const chunk of session.request()) text += chunk;
  return text;
}

const valuesOf = object => Reflect.ownKeys(object).map(key => Object.getOwnPropertyDescriptor(object, key).value);

// What another Thread calls, and then what its owner does with the same object.
const refusedCalls = {
  async "request.abort()"(refuse) {
    const server = await listening(http.createServer((request, response) => request.pipe(response)));
    const request = quiet(http.request({ port: server.address().port, host: "127.0.0.1", method: "POST" }));
    request.flushHeaders();
    refuse(() => request.abort());
    const [response] = await once(request.end("text"), "response");
    assert.strictEqual(String(await response.toArray()), "text");
  },

  async "session.close() of a client"(refuse) {
    const { session } = await http2Session();
    refuse(() => session.close());
    assert.strictEqual(await textOver(session), "text");
    session.close();
    await once(session, "close");
  },

  async "session.close() of a server"(refuse) {
    const { session, peer } = await http2Session();
    refuse(() => peer.close());
    assert.strictEqual(await textOver(session), "text");
    session.destroy();
  },

  async "session.destroy()"(refuse) {
    const { session, peer } = await http2Session();
    for (const end of [session, peer]) {
      const { promise, resolve } = Promise.withResolvers();
      end.ping(resolve);
      refuse(() => end.destroy());
      assert.strictEqual(await promise, null);
    }
    session.destroy();
  },

  async "session.setTimeout()"(refuse) {
    const { session } = await http2Session();
    const timeout = once(session.setTimeout(20), "timeout");
    refuse(() => session.setTimeout(1e6));
    await timeout;
    session.destroy();
  },

  async "stream.close()"(refuse) {
    const { session } = await http2Session();
    const stream = quiet(session.request());
    const { rstCode } = stream;
    refuse(() => stream.close(http2.constants.NGHTTP2_INTERNAL_ERROR));
    assert.strictEqual(stream.rstCode, rstCode);
    assert.strictEqual(String(await stream.toArray()), "text");
    session.destroy();
  },

  async "response.destroy() of HTTP/2"(refuse) {
    const server = await listening(http2.createServer());
    const session = quiet(http2.connect(`http://127.0.0.1:${server.address().port}`));
    const text = textOver(session);
    const [, response] = await once(server, "request");
    refuse(() => response.destroy());
    response.end("text");
    assert.strictEqual(await text, "text");
    session.destroy();
  },

  async "response.writeHead() and end() of HTTP/2"(refuse) {
    const server = await listening(http2.createServer());
    const session = quiet(http2.connect(`http://127.0.0.1:${server.address().port}`));
    const request = session.request();
    const [, response] = await once(server, "request");
    refuse(() => response.writeHead(500, { "x-refused": "1" }));
    refuse(() => response.end("other"));
    refuse(() => response.end());
    response.end("text");
    const [headers] = await once(request, "response");
    assert.deepStrictEqual([headers[":status"], headers["x-refused"]], [200, undefined]);
    assert.strictEqual(String(await request.toArray()), "text");
    session.destroy();
  },

  async "the responses of an HTTP/2 stream"(refuse) {
    const server = await listening(http2.createServer());
    const session = quiet(http2.connect(`http://127.0.0.1:${server.address().port}`));
    const request = session.request();
    const [stream] = await once(server, "stream");
    refuse(() => stream.respondWithFile(import.meta.filename));
    refuse(() => stream.respondWithFD(0));
    refuse(() => stream.respond({ ":status": 500 }));
    refuse(() => stream.additionalHeaders({ ":status": 103 }));
    refuse(() => stream.pushStream({}, ignore));
    assert.deepStrictEqual([stream.headersSent, stream.sentInfoHeaders], [false, []]);
    stream.on("wantTrailers", () => {
      refuse(() => stream.sendTrailers({ "x-refused": "1" }));
      stream.sendTrailers({ "x-sent": "1" });
    });
    stream.respond({}, { waitForTrailers: true });
    stream.end("text");
    const trailers = once(request, "trailers");
    assert.strictEqual(String(await request.toArray()), "text");
    assert.deepStrictEqual(Object.entries((await trailers)[0]), [["x-sent", "1"]]);
    session.destroy();
  },

  async "request.cork()"(refuse) {
    const server = await listening(http.createServer());
    const request = quiet(http.request({ port: server.address().port, host: "127.0.0.1", method: "POST" }));
    refuse(() => request.cork());
    request.write("text");
    const [incoming, response] = await once(server, "request");
    assert.strictEqual(String((await once(incoming, "data"))[0]), "text");
    request.cork();
    refuse(() => request.uncork());
    assert.strictEqual(request.writableCorked, 1);
    request.destroy();
    response.destroy();
  },

  async "response.writeHead() of HTTP/1"(refuse) {
    const { response } = await exchange();
    refuse(() => response.writeHead(500));
    assert.deepStrictEqual([response.headersSent, response.statusCode], [false, 200]);
    response.writeHead(204, { connection: "close" });
    response.end();
  },

  async "setTimeout() of HTTP/1"(refuse) {
    const { request, response } = await exchange();
    const timeout = once(request.socket.setTimeout(20), "timeout");
    for (const it of [request, response, request.socket]) {
      refuse(() => it.setTimeout(0));
      refuse(() => it.setTimeout(1e6, ignore));
      assert.ok(!it.listeners("timeout").includes(ignore));
    }
    await timeout;
    const pending = quiet(http.request({ port: 1, host: "127.0.0.1" }));
    refuse(() => pending.setTimeout(1, ignore));
    assert.strictEqual(pending.listenerCount("timeout"), 0);
    pending.destroy();
    response.destroy();
  },

  async "webSocketServer.close()"(refuse) {
    const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    await once(server, "listening");
    refuse(() => server.close());
    const client = quiet(new WS(`ws://127.0.0.1:${server.address().port}`));
    await once(client, "open");
    client.terminate();
    server.close();
    await once(server, "close");
  },

  async "stream.removeAllListeners()"(refuse) {
    const stream = new Readable({ read: ignore });
    let text = "";
    stream.on("data", chunk => (text += chunk));
    for (const names of [[], ["data"], ["readable"]]) refuse(() => stream.removeAllListeners(...names));
    stream.push("text");
    stream.push(null);
    await once(stream, "end");
    assert.strictEqual(text, "text");
  },

  async "socket.resetAndDestroy()"(refuse) {
    const { socket, peer } = await connected(net.createServer());
    refuse(() => socket.resetAndDestroy());
    socket.destroy();
    // A reset would be an 'error'.
    await once(peer.resume(), "close");
  },

  async "the settings of a socket or server"(refuse) {
    const { socket } = await connected(net.createServer());
    const calls = [it => it.ref(), it => it.unref(), it => it.setNoDelay(), it => it.setKeepAlive(true)];
    for (const call of [...calls, it => it.setTypeOfService(8)]) {
      const before = valuesOf(socket);
      refuse(() => call(socket));
      assert.deepStrictEqual(valuesOf(socket), before);
    }
    socket.destroy();
    for (const { createServer } of [net, http]) {
      const server = await listening(createServer());
      server.ref();
      refuse(() => server.unref());
      assert.strictEqual(server._unref, false);
      server.unref();
      refuse(() => server.ref());
      assert.strictEqual(server._unref, true);
      server.close();
    }
    const secure = new tls.TLSSocket();
    const { servername } = secure;
    const callsOfTLS = [it => it.setServername("a"), it => it.setSession("a"), it => it.disableRenegotiation()];
    for (const call of callsOfTLS) {
      const before = valuesOf(secure);
      refuse(() => call(secure));
      assert.deepStrictEqual(valuesOf(secure), before);
    }
    assert.strictEqual(secure.servername, servername);
    secure.destroy();
  },
};

const cases = {
  // Such as the one in an "exit" listener of the main thread, while a Thread calls process.exit().
  async "any thread may close what is closed"() {
    // The owner may have listeners that are yet to run, or connect the socket again.
    const accept = (call, ...objects) => {
      const before = objects.map(valuesOf);
      new Thread(() => void call()).join();
      assert.deepStrictEqual(objects.map(valuesOf), before);
    };

    const { session, peer } = await http2Session();
    const stream = quiet(session.request());
    await Promise.all([stream.resume(), once(stream, "close")]);
    accept(() => stream.close(), stream);
    const areClosed = [once(session, "close"), once(peer, "close")];
    session.close();
    accept(() => session.close(), session);
    await Promise.all(areClosed);
    for (const it of [session, peer]) {
      accept(() => it.close(), it);
      accept(() => it.destroy(), it);
    }

    const request = quiet(http.request({ port: 1, host: "127.0.0.1" }));
    const isClosed = new Promise(resolve => request.on("close", resolve));
    request.destroy();
    accept(() => request.abort(), request);
    await isClosed;
    assert.strictEqual(request.aborted, false);

    const { socket } = await connected(net.createServer());
    const socketIsClosed = once(socket, "close");
    socket.destroy();
    accept(() => socket.removeAllListeners(), socket);
    accept(() => socket.ref().unref().resetAndDestroy().setTimeout(1), socket);
    accept(() => socket.setNoDelay().setKeepAlive(true).setTypeOfService(8), socket);
    await socketIsClosed;
    const secure = new tls.TLSSocket().destroy();
    accept(() => (secure.setServername("a"), secure.setSession("a"), secure.disableRenegotiation()), secure);

    const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    await once(server, "listening");
    let events = 0;
    server.on("close", () => events++);
    server.close();
    accept(() => server.close(), server);
    await once(server, "close");
    const notRunning = onThread(() => new Promise(resolve => server.close(resolve)));
    assert.strictEqual((await notRunning).message, "The server is not running");
    // As on one thread, each close() of a closed server emits the event again.
    assert.strictEqual(events, 2);
    await onThread(() => (server.close(), once(server, "close")));
  },

  async "any thread may wait for a WebSocketServer that is closing"() {
    const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    await once(server, "listening");
    server.close();
    const { promise, resolve } = Promise.withResolvers();
    new Thread(() => server.close(resolve)).join();
    assert.strictEqual(await promise, undefined);
  },

  async "any thread may tidy up a closed stream or message"() {
    const stream = new Readable().on("data", ignore);
    await once(stream.destroy(), "close");
    new Thread(() => void stream.removeAllListeners()).join();
    assert.strictEqual(stream.listenerCount("data"), 0);

    const { request, response } = await exchange();
    for (const it of [request, response, http.request({ port: 1, host: "127.0.0.1" })]) {
      quiet(it).destroy();
      new Thread(() => void it.setTimeout(0)).join();
    }
  },

  async "a server has connections of the thread that listened before"() {
    const server = http.createServer();
    const [isOpen, mayClose] = [{ value: 0 }, { value: 0 }];
    const open = gate => (Atomics.store(gate, "value", 1), Atomics.notify(gate, "value"));
    const thread = onThread(async () => {
      await listening(server);
      const client = quiet(net.connect(server.address().port, "127.0.0.1"));
      client.write("GET / HTTP/1.1\r\nHost: a\r\nConnection: Upgrade\r\nUpgrade: a\r\n\r\n");
      const [, socket] = await once(server, "upgrade");
      server.close();
      const mayGoOn = Atomics.waitAsync(mayClose, "value", 0).value;
      open(isOpen);
      await mayGoOn;
      quiet(socket).end();
      await once(client.resume(), "close");
    });
    await Atomics.waitAsync(isOpen, "value", 0).value;
    for (const call of [() => server.ref(), () => server.unref()]) assert.ok(isRefusedNow(call));
    await listening(server);
    server.ref().unref();
    open(mayClose);
    await thread;
    server.ref().unref();
    server.close();

    const server2 = http2.createServer();
    const connect = async () => {
      const session = quiet(http2.connect(`http://127.0.0.1:${(await listening(server2)).address().port}`));
      const [[stream], request] = await Promise.all([once(server2, "stream"), quiet(session.request())]);
      return { session, stream: quiet(stream), request };
    };
    const { session, stream, request } = await connect();
    server2.close();
    await onThread(async () => {
      const own = await connect();
      server2.close();
      assert.ok(own.stream.session.closed);
      own.stream.respond();
      own.stream.end("text");
      assert.strictEqual(String(await own.request.toArray()), "text");
      await once(own.session, "close");
    });
    stream.respond();
    stream.end("text");
    assert.strictEqual(String(await request.toArray()), "text");
    session.destroy();
  },

  async "a refused call leaves the object as it was"() {
    const refuse = call => assert.ok(new Thread(isRefusedNow, call).join(), String(call));
    const failed = [];
    const attempt = async ([name, run]) => {
      const { promise, resolve } = Promise.withResolvers();
      const timer = setTimeout(resolve, +process.env.LIMIT_OF_WAIT, "The owner waits for ever");
      onThread(() => run(refuse).then(() => resolve(), resolve));
      const error = await promise;
      clearTimeout(timer);
      if (error) failed.push(`${name}: ${error.message ?? error}`);
    };
    await Promise.all(Object.entries(refusedCalls).map(attempt));
    assert.deepStrictEqual(failed, []);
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

  async "Threads that have used a signal leave nothing behind"() {
    const { signal } = new AbortController();
    const use = () => (signal.addEventListener("abort", ignore), signal.removeEventListener("abort", ignore));
    for (let i = 0; i < 500; i++) await onThread(use);
    Bun.gc(true);
    assert.ok(heapStats().objectTypeCounts.AbortSignal < 100 && !signal.aborted);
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
