// What a function of the program opens inside a Bun.ModuleGraph goes with that, and hears nothing afterwards.
import { Database } from "bun:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";
import child_process from "node:child_process";
import crypto from "node:crypto";
import dgram from "node:dgram";
import dns from "node:dns";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import net from "node:net";
import os from "node:os";
import perf_hooks from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import zlib from "node:zlib";

const host = "127.0.0.1";
const directory = fs.mkdtempSync(os.tmpdir() + "/graph-");
const file = directory + "/file";
fs.writeFileSync(file, "");
const outside = AsyncLocalStorage.snapshot();
const listening = server => once(server.listen(0, host), "listening").then(() => server.address().port);
const answers = port => () =>
  new Promise(resolve => {
    const socket = net.connect(port, host, () => (socket.destroy(), resolve(true))).on("error", () => resolve(false));
  });
const isBound = port => () =>
  new Promise(resolve => {
    const socket = dgram.createSocket("udp4").on("error", () => (socket.close(), resolve(true)));
    socket.bind(port, host, () => socket.close(() => resolve(false)));
  });
const runs = pid => () => {
  try {
    return !/\) Z /.test(fs.readFileSync("/proc/" + pid + "/stat", "utf8"));
  } catch {
    return false;
  }
};
/** With a peer that is not the graph's. */
const connected = connect => async hear => {
  const server = outside(() => net.createServer().unref());
  const port = await outside(listening, server);
  connect(port, hear);
  const [socket] = await once(server, "connection");
  socket
    .on("error", () => {})
    .resume()
    .unref();
  return () => !socket.destroyed;
};
const countDescriptors = () => fs.readdirSync("/proc/self/fd").length;
const bunSocket = hear => ({ data() {}, close: hear, end: hear, error: hear });

/** Each may return a function that says whether it is still open. */
const OPENERS = {
  setTimeout: hear => void setTimeout(hear, 1),
  setInterval: hear => void setInterval(hear, 1).unref(),
  setImmediate: hear => void setImmediate(hear),
  "timers/promises": hear => void sleep(1).then(hear),
  "Bun.sleep": hear => void Bun.sleep(1).then(hear),
  "AbortSignal.timeout": hear => void (AbortSignal.timeout(1).onabort = hear),
  "fs.readFile": hear => void fs.readFile(file, hear),
  "fs.stat": hear => void fs.stat(file, hear),
  "fs.promises": hear => void fs.promises.readdir(directory).then(hear),
  "Bun.file": hear => void Bun.file(file).text().then(hear),
  "Bun.file().stat": hear => void Bun.file(file).stat().then(hear),
  "Bun.write": hear => void Bun.write(directory + "/large", new Uint8Array(1 << 20)).then(hear),
  "Bun.Glob": hear => void Array.fromAsync(new Bun.Glob("*").scan(directory)).then(hear),
  "Bun.password": hear => void Bun.password.hash("a", { algorithm: "bcrypt", cost: 4 }).then(hear),
  zlib: hear => void zlib.gzip("a", hear),
  pbkdf2: hear => void crypto.pbkdf2("a", "b", 1, 8, "sha1", hear),
  randomBytes: hear => void crypto.randomBytes(8, hear),
  subtle: hear => void crypto.subtle.digest("SHA-1", new Uint8Array(1 << 20)).then(hear),
  dns: hear => void dns.lookup("localhost", hear),
  MessageChannel(hear) {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = hear;
    port1.unref();
    return () => void port2.postMessage(1);
  },
  BroadcastChannel(hear) {
    Object.assign(new BroadcastChannel("a"), { onmessage: hear }).unref();
    return () => {
      const other = new BroadcastChannel("a");
      (other.postMessage(1), other.close());
    };
  },
  "fs.watch": hear => (fs.watch(file, { persistent: false }, hear), () => fs.appendFileSync(file, "a")),
  "fs.watchFile": async hear => (
    fs.watchFile(file, { persistent: false, interval: 1 }, hear),
    await sleep(20),
    () => fs.appendFileSync(file, "a")
  ),
  "net.Server": async hear => answers(await listening(net.createServer().on("close", hear).unref())),
  "http.Server": async hear => answers(await listening(http.createServer().on("close", hear).unref())),
  "http2.Server": async hear => answers(await listening(http2.createServer().on("close", hear).unref())),
  "not yet listening": hear => void net.createServer().listen(0, hear).unref(),
  async accepted(hear) {
    const server = net.createServer(socket => socket.on("close", hear).unref()).unref();
    const port = await listening(server);
    const client = outside(() => net.connect(port, host).on("error", () => {}));
    await once(server, "connection");
    return (client.resume().unref(), () => !client.destroyed);
  },
  async "Bun.serve"() {
    const server = Bun.serve({ port: 0, hostname: host, fetch: () => new Response() });
    return (server.unref(), answers(server.port));
  },
  "Bun.listen"(hear) {
    const server = Bun.listen({ port: 0, hostname: host, socket: bunSocket(hear) });
    return (server.unref(), answers(server.port));
  },
  "net.connect": connected((port, hear) => net.connect(port, host).on("close", hear).on("error", hear)),
  "Bun.connect": connected((port, hear) => Bun.connect({ port, hostname: host, socket: bunSocket(hear) })),
  "http.get": connected((port, hear) => http.get({ port, host, agent: new http.Agent() }).on("error", hear)),
  fetch: connected((port, hear) => fetch("http://" + host + ":" + port).then(hear, hear)),
  WebSocket: connected((port, hear) => (new WebSocket("ws://" + host + ":" + port).onclose = hear)),
  "Bun.RedisClient": connected((port, hear) =>
    new Bun.RedisClient("redis://" + host + ":" + port).get("a").then(hear, hear),
  ),
  "Bun.SQL": connected((port, hear) => new Bun.SQL("postgres://a@" + host + ":" + port).connect().then(hear, hear)),
  async dgram(hear) {
    const socket = dgram.createSocket("udp4").on("close", hear);
    await once(socket.bind(0, host), "listening");
    return isBound(socket.unref().address().port);
  },
  async "Bun.udpSocket"() {
    const socket = await Bun.udpSocket({ hostname: host });
    return (socket.unref(), isBound(socket.port));
  },
  spawn: hear => runs(child_process.spawn("sleep", ["5"]).on("exit", hear).on("close", hear).pid),
  "Bun.spawn": hear => runs(Bun.spawn(["sleep", "5"], { onExit: hear }).pid),
  pipes(hear) {
    const before = countDescriptors();
    Bun.spawn(["sleep", "5"], { stdio: ["pipe", "pipe", "pipe"] })
      .stdout.text()
      .then(hear, hear);
    return () => countDescriptors() > before;
  },
  "pipes of child_process"(hear) {
    const before = countDescriptors();
    child_process.spawn("sleep", ["5"]).stdout.on("end", hear).on("close", hear).resume();
    return () => countDescriptors() > before;
  },
  async "pipe of a grandchild"(hear) {
    const before = countDescriptors();
    const reader = Bun.spawn(["sh", "-c", "while echo; do sleep 0.01; done 2>&- &"]).stdout.getReader();
    await reader.read();
    reader
      .read()
      .then(() => reader.read())
      .then(() => reader.read())
      .then(hear, hear);
    return () => countDescriptors() > before;
  },
  async "named pipe"(hear) {
    child_process.execFileSync("mkfifo", [directory + "/fifo"]);
    const fd = fs.openSync(directory + "/fifo", "r+");
    const before = countDescriptors();
    const reader = Bun.file(directory + "/fifo")
      .stream()
      .getReader();
    fs.writeSync(fd, "a");
    await reader.read();
    reader.read().then(hear, hear);
    return () => (fs.writeSync(fd, "a"), countDescriptors() > before);
  },
  PerformanceObserver(hear) {
    new PerformanceObserver(hear).observe({ entryTypes: ["mark"] });
    return () => void performance.mark("a");
  },
  "PerformanceObserver of perf_hooks"(hear) {
    new perf_hooks.PerformanceObserver(hear).observe({ entryTypes: ["measure", "function"] });
    performance.measure("a");
    return () => void (performance.measure("b"), perf_hooks.performance.timerify(() => {})());
  },
  "Bun.$": hear => void Bun.$`sleep 0.01`.then(hear, hear),
  writer() {
    Bun.file(directory + "/sink")
      .writer()
      .write("a");
    const isSink = fd => {
      try {
        return fs.readlinkSync("/proc/self/fd/" + fd).endsWith("/sink");
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    };
    return () => fs.readdirSync("/proc/self/fd").some(isSink);
  },
  "WebAssembly": hear => void WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])).then(hear),
  listener(hear) {
    const target = new EventTarget();
    target.addEventListener("go", hear);
    return () => void target.dispatchEvent(new Event("go"));
  },
  async "late write"(hear) {
    const server = net.createServer();
    await once(server.listen(0, host), "listening");
    const socket = net.connect(server.address().port, host).on("error", hear).on("close", hear);
    await once(socket, "connect");
    return AsyncLocalStorage.bind(() => void socket.write("a"));
  },
  sqlite() {
    const db = new Database(":memory:");
    return () => Promise.try(() => db.run("select 1")).catch(() => false);
  },
};

async function check(name) {
  const graph = new Bun.ModuleGraph();
  let [isDisposed, hasHeard] = [false, false];
  let isOpen = graph.run(() => OPENERS[name](() => void (hasHeard ||= isDisposed)));
  if (isOpen instanceof Promise) isOpen = await isOpen;
  graph.dispose();
  isDisposed = true;
  let tries = 100;
  while ((await isOpen?.()) && --tries) await sleep(10);
  // Only time shows that nothing comes.
  await sleep(40);
  console.log(name, tries ? "closed" : "open", hasHeard ? "heard" : "silent");
}
const waiting = setInterval(() => {}, 1000);
for (const name of Object.keys(OPENERS)) await check(name);

// The others go on.
const zipped = Bun.gzipSync(Buffer.alloc(48 << 20, crypto.randomBytes(1024)));
const unzip = () => new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream("gzip"))).bytes();
const busy = new Bun.ModuleGraph();
for (let n = 0; n < 4; n++) busy.run(unzip);
await new Promise(setImmediate);
busy.dispose();
console.log((await unzip()).length);

// A connection that a graph has opened is not there for others to lose.
const first = new Bun.ModuleGraph();
const server = Bun.serve({
  port: 0,
  hostname: host,
  fetch: request => (request.url.endsWith("last") && first.dispose(), new Response("answered")),
});
const get = path => fetch(server.url + path).then(response => response.text());
console.log(await first.run(() => get("")), await get("last"), await get(""));
server.stop(true);

const failing = new Bun.ModuleGraph({ onError: (error, kind) => console.log(kind, error.message) });
const thrower = message => () => {
  throw new Error(message);
};
const target = new EventTarget();
target.addEventListener("go", () => console.log(Bun.ModuleGraph.current));
failing.run(() => {
  queueMicrotask(thrower("microtask"));
  Promise.resolve().then(thrower("reaction"));
  target.dispatchEvent(new Event("go"));
});
// These first reach the engine while a graph is running, and remain the program's.
const aborter = new AbortController();
aborter.signal.addEventListener("abort", () => console.log(Bun.ModuleGraph.current));
const useInEngine = require("node:vm").runInThisContext("(a, b) => (a.dispatchEvent(new Event('go')), b.abort())");
failing.run(() => useInEngine(target, aborter));
await new Promise(resolve => {
  const number = failing.run(() => +setTimeout(resolve, 1));
  new Bun.ModuleGraph().run(() => clearTimeout(number));
});
clearInterval(waiting);
fs.rmSync(directory, { recursive: true });
