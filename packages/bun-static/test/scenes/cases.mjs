// Each runs in a process of its own, with or without the engine.
import { pbkdf2 } from "node:crypto";
import { once } from "node:events";
import { stat, writeSync } from "node:fs";
import { Server } from "node:http";
import { connect, createServer } from "node:net";
import { deserialize, serialize } from "node:v8";
import { runInThisContext } from "node:vm";
import { markAsUncloneable, MessageChannel } from "node:worker_threads";
import { spin } from "./random.mjs";

const log = (...args) => writeSync(1, `${args.join(" ")}\n`);
const show = x => new Function("x", "/* bun:jsc */")(x);
const sleep = () => new Promise(resolve => setTimeout(resolve, 10));
function withTimeout(f, timeout = 1000) {
  globalThis.timed = () => (f(), log("not stopped"));
  try {
    runInThisContext("timed()", { timeout });
  } catch (error) {
    log(error.code);
  }
}
function attempt(f) {
  try {
    log(f());
  } catch (error) {
    log(error.code, error.message);
  }
}
function forever() {
  for (;;);
}
function exitAfterReport() {
  process.on("unhandledRejection", () => stat(".", () => (log("reported"), process.exit(3))));
}
const cases = {
  "the report of a fetch that is aborted"() {
    const controller = new AbortController();
    const server = createServer(socket => (socket.unref(), setTimeout(() => controller.abort(), 30))).unref();
    server.listen(0, "127.0.0.1", () => void fetch(`http://127.0.0.1:${server.address().port}`, controller));
    (exitAfterReport(), sleep());
  },
  async "an entry that fails behind the event which starts the engine"() {
    setTimeout(log, 500, "too late");
    await fetch("http://127.0.0.1:2").catch(() => {});
    throw (show(), "top");
  },
  "a chain of tasks beside an interval"() {
    let [calls, inRow, most] = [0, 0, 0];
    const repeat = () => void (spin(), (most = Math.max(most, ++inRow)), calls < 30 && stat(".", repeat));
    const interval = setInterval(() => {
      if (((inRow = 0), ++calls === 30)) (clearInterval(interval), log(most < 40));
    }, 1);
    repeat();
  },
  async "input beside tasks that each leave an immediate"() {
    const server = createServer().listen(0, "127.0.0.1");
    await once(server, "listening");
    const client = connect(server.address().port, "127.0.0.1").setNoDelay();
    const [[socket]] = await Promise.all([once(server, "connection"), once(client, "connect")]);
    let [rounds, reads] = [0, 0];
    socket.on("data", () => reads++);
    while (rounds++ < 200) {
      await new Promise(resolve => stat(".", resolve));
      (client.write("a"), setImmediate(spin));
    }
    (log(reads > 150), client.destroy(), socket.destroy(), server.close());
  },
  "a rejection and an immediate come before the answer to their turn"() {
    process.on("unhandledRejection", reason => log(reason));
    const answer = socket => (socket.write("a"), setImmediate(log, "immediate"), void Promise.reject("rejection"));
    const server = createServer(socket => socket.on("data", () => answer(socket)));
    server.listen(0, "127.0.0.1", () => {
      const client = connect(server.address().port, "127.0.0.1", () => setTimeout(() => client.write("a"), 10));
      client.on("data", () => (log("answer"), client.end(), server.close()));
    });
  },
  "no close is reported behind a handler that has thrown"() {
    const server = new Server(({ socket }) => {
      throw (socket.on("close", () => log("too late")), "fatal");
    });
    server.listen(0, "127.0.0.1", () => {
      const request = () => client.write("GET / HTTP/1.1\r\nHost: a\r\n\r\n");
      const client = connect(server.address().port, "127.0.0.1", () => setTimeout(request, 10));
    });
  },
  async "a timeout beside children that each start the next"() {
    let [count, hasFired] = [0, false];
    async function repeat() {
      while (!hasFired && count < 400) {
        await Bun.spawn(["echo"]).stdout.text();
        if (++count === 10) setTimeout(() => (log(count < 300), (hasFired = true)), 1);
        Bun.sleepSync(10);
      }
    }
    await Promise.all([0, 1, 2, 3, 4, 5].map(repeat));
  },
  "beforeExit comes before a last rejection that nothing listens to"() {
    process.on("beforeExit", () => log("beforeExit"));
    setTimeout(() => setImmediate(() => void Promise.reject("fatal")), 5);
  },
  "but not before that of a connection which is refused"() {
    process.on("beforeExit", () => log("beforeExit"));
    setTimeout(() => void Bun.connect({ hostname: "127.0.0.1", port: 1, socket: { data() {} } }), 5);
  },
  "nor before that of a fetch which is aborted"() {
    process.on("beforeExit", () => log("beforeExit"));
    const controller = new AbortController();
    const server = createServer(socket => (socket.unref(), setTimeout(() => controller.abort(), 20))).unref();
    server.listen(0, "127.0.0.1", () => void fetch(`http://127.0.0.1:${server.address().port}`, controller));
    setTimeout(() => {}, 10);
  },
  async "an entry that fails in the result of a thread"() {
    await new Promise(resolve => pbkdf2("a", "b", 20000, 8, "sha1", resolve));
    throw (setImmediate(log, "too late"), "top");
  },
  async "a fatal rejection in the task that ends the entry"() {
    await new Promise(resolve => stat("/", resolve));
    if (!engineAt) (setTimeout(log, 1, "too late"), spin());
    Promise.reject("fatal");
  },
  async "each finalizer is queued once"() {
    const registry = new FinalizationRegistry(() => {});
    const before = process.memoryUsage.rss();
    for (let round = 0; round < 80; round++, Bun.gc(true)) for (let n = 0; n < 2000; n++) registry.register([n]);
    log(process.memoryUsage.rss() - before < 150e6, registry.unregister(registry));
  },
  "the report of a connection that fails"() {
    exitAfterReport();
    setTimeout(() => Bun.connect({ unix: "/nonexistent/socket", socket: { data() {} } }), 1);
  },
  "a timeout in a listener"() {
    const target = new EventTarget();
    (target.addEventListener("a", forever), target.addEventListener("a", () => log("second")));
    withTimeout(() => target.dispatchEvent(new Event("a")));
  },
  "a timeout in an abort"() {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal]);
    controller.signal.addEventListener("abort", forever);
    controller.signal.addEventListener("abort", () => log("second"));
    signal.onabort = () => log("dependent");
    new ReadableStream().pipeTo(new WritableStream(), { signal }).catch(log);
    withTimeout(() => controller.abort("reason"));
  },
  "a timeout that is due before an abort"() {
    const controller = new AbortController();
    const stream = new WritableStream({ start: ({ signal }) => void (signal.onabort = () => log("stream")) });
    controller.signal.onabort = () => log("listener");
    withTimeout(() => (Bun.sleepSync(1000), controller.abort()), 10);
    withTimeout(() => (Bun.sleepSync(1000), stream.abort()), 10);
    const writer = stream.getWriter();
    withTimeout(() => (Bun.sleepSync(1000), writer.abort()), 10);
    log(controller.signal.aborted, writer.desiredSize);
  },
  async "a timeout between an abort and its first listener"() {
    let [isInScript, wrong] = [false, 0];
    for (const timeout of [1, 1, 1, 1, 2, 2, 2, 4]) {
      const controller = new AbortController();
      // It takes a while to remove these.
      const targets = Array.from({ length: 20000 }, () => new EventTarget());
      for (const target of targets) target.addEventListener("a", log, { signal: controller.signal });
      let calls = 0;
      controller.signal.addEventListener("abort", () => (isInScript ? forever() : wrong++));
      controller.signal.addEventListener("abort", () => calls++);
      [globalThis.timed, isInScript] = [() => controller.abort(), true];
      attempt(() => runInThisContext("timed()", { timeout }));
      isInScript = false;
      while (controller.signal.aborted && !calls) await sleep();
    }
    log(wrong);
  },
  async "a timeout in the abort of a stream"() {
    const writer = new WritableStream({ start: ({ signal }) => void (signal.onabort = forever) }).getWriter();
    await null;
    withTimeout(() => writer.abort("reason"));
    await writer.closed.catch(log);
  },
  "a listener that stops the event of an abort"() {
    const controller = new AbortController();
    controller.signal.addEventListener("abort", event => event.stopImmediatePropagation());
    new ReadableStream().pipeTo(new WritableStream(), controller).catch(log);
    (controller.signal.dispatchEvent(new Event("abort")), log("not aborted"));
    setTimeout(() => controller.abort("reason"), 5);
  },
  "a pipe whose signal the engine gets"() {
    const controller = new AbortController();
    controller.signal.addEventListener("abort", event => event.stopImmediatePropagation(), true);
    new ReadableStream().pipeTo(new WritableStream(), controller).catch(log);
    (show(controller.signal), controller.abort("reason"));
  },
  async "a dependent whose source the engine has, after collections"() {
    const controller = new AbortController();
    AbortSignal.any([controller.signal]).onabort = () => log("dependent");
    controller.signal.onabort = () => log("source");
    show(controller.signal);
    for (let n = 0; n < 5; n++) (await sleep(), Bun.gc(true));
    controller.abort();
  },
  "input that arrives in the last event, which starts the engine"(duration = 0) {
    let peer;
    const server = createServer(socket => ((peer = socket.setNoDelay().unref()).write("first"), server.unref()));
    server.listen(0, "127.0.0.1", () => {
      const socket = connect(server.address().port, "127.0.0.1");
      socket.once("data", () => (socket.unref(), show(), peer.on("data", log), socket.write("second"), log("last")));
      socket.once("data", () => Bun.sleepSync(duration));
    });
  },
  "the same when the heap is due to rest"() {
    globalThis.kept = Array.from({ length: 3e5 }, (_, n) => ({ n }));
    this["input that arrives in the last event, which starts the engine"](1200);
  },
  async "the immediate of a task comes before any input"() {
    const server = createServer().listen(0, "127.0.0.1");
    await once(server, "listening");
    const socket = connect(server.address().port, "127.0.0.1").setNoDelay();
    const [[peer]] = await Promise.all([once(server, "connection"), once(socket, "connect")]);
    let received = 0;
    peer.on("data", bytes => (received += bytes.length));
    for (let n = 0; n < 30; n++) {
      await new Promise(resolve => (n % 5 ? stat(".", resolve) : pbkdf2("a", "b", 25000, 32, "sha256", resolve)));
      socket.write("a");
      await new Promise(setImmediate);
      log(received <= n);
    }
    (socket.destroy(), peer.destroy(), server.close());
  },
  async "a call on a file does not pass a signal"() {
    process.on("SIGUSR2", () => log("signal"));
    const beforeTimeout = f => setImmediate(() => (setImmediate(Object), setTimeout(Object, 1), spin(3), f()));
    const waits = [setImmediate, f => stat(".", f), f => setTimeout(f, 1), setImmediate];
    // With the engine, a result that comes before an overdue timeout does pass it.
    if (!engineAt) waits.push(beforeTimeout);
    for (const wait of waits) {
      await new Promise(resolve => wait(resolve));
      process.kill(process.pid, "SIGUSR2");
      await new Promise(resolve => stat(".", resolve));
      log("call");
    }
  },
  "without the engine, neither does a result that a rejection waits for"() {
    if (engineAt) return;
    process.on("unhandledRejection", () => {}).on("SIGUSR2", () => log("signal"));
    stat(".", () => {
      (Promise.reject("heard"), process.kill(process.pid, "SIGUSR2"));
      (pbkdf2("a", "b", 1, 8, "sha1", () => log("result")), Bun.sleepSync(500));
    });
  },
  "timers with another prototype"() {
    for (const prototype of [null, {}]) {
      const change = timer => Object.setPrototypeOf(timer, prototype);
      const interval = change(setInterval(() => (log("interval"), clearInterval(interval)), 1));
      clearTimeout(change(setTimeout(() => log("cleared"), 1)));
      change(setImmediate(() => log("immediate")));
    }
  },
  "clones of built-ins without a prototype"() {
    const values = [[1], new ArrayBuffer(1), new DataView(new ArrayBuffer(1)), Promise.resolve(), (function* () {})()];
    for (const value of values) attempt(() => structuredClone(Object.setPrototypeOf(value, null)).constructor.name);
    attempt(() => deserialize(serialize([values[0], { get a() {} }]))[0]);
  },
  "long containers behind a getter or an error"() {
    const numbers = Array.from({ length: 3000 }, (_, n) => n);
    const changer = (f, o = {}) => Object.defineProperty(o, "a", { get: () => void f(), enumerable: true });
    const list = [changer(() => (list[2000] = "changed")), ...numbers, changer(() => (list.length -= 9)), ...numbers];
    const set = new Set([...numbers, changer(() => (set.delete(-5), set.add("last"))), ...numbers.map(n => -n)]);
    const record = { first: changer(() => delete record.k2000), ...Object.fromEntries(numbers.map(n => [`k${n}`, n])) };
    const sparse = [];
    for (const n of numbers) sparse[n * 5000] = Object.assign(new Error("a"), { stack: "", line: 0, column: 0 });
    const copy = deserialize(serialize([list, set, record, sparse]));
    log(JSON.stringify([copy[0], [...copy[1]], copy[2], Object.keys(copy[3])]));
  },
  "what is marked as uncloneable"() {
    for (const value of [{}, [], new Map(), new Set(), new Date(0)])
      (markAsUncloneable(value), attempt(() => serialize([value]).length), attempt(() => structuredClone([value])));
  },
  "a global listener that starts the engine"() {
    const third = () => log("third");
    addEventListener("a", () => log("once"), { once: true, capture: true });
    addEventListener("a", event => (show(), log("first"), removeEventListener("a", third), event.preventDefault()));
    addEventListener("a", event => log("second", event.eventPhase, event.defaultPrevented), { once: true });
    addEventListener("a", third);
    for (let n = 0; n < 2; n++) log(dispatchEvent(new Event("a", { cancelable: true })));
  },
  "missing arguments"() {
    const target = new EventTarget();
    for (const key of ["addEventListener", "removeEventListener", "dispatchEvent"])
      for (const args of [[], ["a"], ["a", 1]]) attempt(() => target[key](...args));
  },
  async "a port that moves after its peer has closed"() {
    let { port1, port2 } = new MessageChannel();
    for (const name of ["first", "moved"]) {
      port1.on("message", log).on("close", () => log("closed", name));
      (port2.close(), await sleep());
      if (name === "first") port1 = structuredClone(port1, { transfer: [port1] });
    }
    port1.close();
  },
  async "a finalizer comes before the immediates"() {
    const registry = new FinalizationRegistry(() => (isCalled = true));
    let isCalled = false;
    for (let n = 0; n < 8; n++) registry.register([n]);
    Bun.gc(true);
    await new Promise(setImmediate);
    log(isCalled, registry.unregister(registry));
  },
  "an error that is reported by the listener which starts the engine"() {
    process.once("uncaughtException", error => (log(error), show(), reportError("second")));
    process.on("exit", log);
    setImmediate(reportError, "first");
  },
  "objects of the engine behind a getter share a member"() {
    const shared = {};
    const both = new Function("x", "/* bun:jsc */ return [{ x }, new (class { x = x })()]")(shared);
    const [plain, instance] = both;
    const copy = structuredClone([
      Object.defineProperty({}, "x", { get: () => shared, enumerable: true }),
      plain,
      instance,
    ]);
    log(copy.map(({ x }) => x === copy[0].x));
  },
  "a rejection that a message handles"() {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => (promise.catch(log), port1.close());
    port2.postMessage(1);
    const promise = Promise.reject("handled");
  },
};
const [name, engineAt] = process.argv.slice(2);
if (engineAt) show();
name ? await cases[name]() : Object.keys(cases).forEach(name => log(name));
