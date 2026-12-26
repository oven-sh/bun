// Prints, for each kind of event, which of the engine's jobs behind it have a script below them.
// The arguments are whether the engine starts "first" or in the "event", and the names of sources. Without any, it lists those.
import { execFile, spawn } from "node:child_process";
import { pbkdf2 } from "node:crypto";
import dgram from "node:dgram";
import dns from "node:dns";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import net from "node:net";
import tls from "node:tls";
import { runInThisContext } from "node:vm";
import zlib from "node:zlib";

const [start, ...names] = process.argv.slice(2);
const found = new Map();
const pending = [];
let ask;
/** The native function is the job itself. Unlike a trace, it also sees the frames that are not shown. */
function hasCaller(value) {
  ask ??= runInThisContext(`f => (value, tell) => void Promise.resolve(value).then(f).then(tell)`)(
    require("bun:jsc").callerSourceOrigin,
  );
  return new Promise(resolve => ask(value, origin => resolve(origin !== null)));
}
const drain = () => require("bun:jsc").drainMicrotasks();
const WAYS = {
  call: () => hasCaller(),
  await: () => hasCaller(Promise.resolve().then(() => {})),
  job: () => Promise.resolve().then(() => hasCaller()),
  tick: () => new Promise(resolve => process.nextTick(() => resolve(hasCaller()))),
};
function probe(event) {
  const ways = found.getOrInsert(event, new Set());
  for (const way in WAYS) pending.push(WAYS[way]().then(has => has && ways.add(way)));
}
/** Returns a promise for the last event. */
function listen(emitter, side, ...events) {
  for (const event of events) emitter.on(event, () => probe(`${side} ${event}`));
  return new Promise(resolve => emitter.on(events.at(-1), resolve));
}
const callback = begin => () => new Promise(resolve => begin(() => resolve(probe("callback"))));
const promise = begin => async () => (await begin(), probe("promise"));
const hostname = "127.0.0.1";
const portOf = async server => (await once(server.listen(0, hostname), "listening"), server.address().port);
const closed = server => new Promise(resolve => server.close(resolve));

async function sockets(module, options) {
  const done = Promise.withResolvers();
  const server = module.createServer(options, socket => {
    (probe("connection"), socket.write("a"), done.resolve(listen(socket, "server", "data", "end", "close")));
  });
  const socket = module.connect({ port: await portOf(server), host: hostname, rejectUnauthorized: false });
  socket.on("data", () => socket.end("b"));
  await listen(socket, "client", "secureConnect", "data", "end", "close");
  (await done.promise, await closed(server));
}
function messages() {
  const { port1, port2 } = new MessageChannel();
  for (const isLast of [false, false, true]) port2.postMessage(isLast);
  return new Promise(resolve => (port1.onmessage = ({ data }) => (probe("message"), data && resolve(port1.close()))));
}
/** Input has arrived when a timeout is due. */
async function inputBefore(startTimer) {
  const socket = dgram.createSocket("udp4");
  await once(socket.bind(0, hostname), "listening");
  await new Promise(resolve => socket.connect(socket.address().port, hostname, resolve));
  await new Promise(resolve => setTimeout(resolve));
  const all = [listen(socket, "socket", "message"), callback(startTimer)()];
  (socket.send("a"), socket.send("b"), Bun.sleepSync(5));
  (await Promise.all([...all, messages()]), socket.close());
}
const inContext = f =>
  runInThisContext(`f => new (process.getBuiltinModule("node:async_hooks").AsyncLocalStorage)().run(1, f)`)(f);

const SOURCES = {
  /** The only one that has a caller. */
  async drained() {
    const [has] = await new Promise(resolve => setImmediate(() => resolve([hasCaller(), drain()])));
    found.set("call", (await has) ? ["call"] : []);
  },
  top: () => probe("top"),
  timeout: () => Promise.all([1, 2].map(callback(setTimeout))),
  immediate: () => Promise.all([1, 2].map(callback(setImmediate))),
  sleep: promise(() => Bun.sleep(1)),
  abort: callback(f => (AbortSignal.timeout(1).onabort = f)),
  lateTimeout: () => inputBefore(setTimeout),
  sentTimeout: () => inputBefore(f => runInThisContext("timer => {}")(setTimeout(f))),
  timeoutInContext: () => inputBefore(f => inContext(() => void setTimeout(f))),
  port: messages,
  portInContext: () => inContext(messages),
  broadcast() {
    const [a, b] = [new BroadcastChannel("a"), new BroadcastChannel("a")];
    (a.postMessage(false), a.postMessage(true), a.close());
    return new Promise(resolve => (b.onmessage = ({ data }) => (probe("message"), data && resolve(b.close()))));
  },
  stat: callback(f => fs.stat("/", f)),
  readFile: promise(() => fs.promises.readFile("/etc/passwd")),
  file: promise(() => Bun.file("/etc/passwd").text()),
  readStream: () => listen(fs.createReadStream("/etc/passwd"), "stream", "data", "end", "close"),
  async watch() {
    const directory = fs.mkdtempSync(`${process.env.DIRECTORY}/watched-`);
    const watcher = fs.watch(directory);
    (fs.mkdirSync(`${directory}/a`), await listen(watcher, "watcher", "change"), watcher.close());
  },
  gzip: callback(f => zlib.gzip(Buffer.alloc(1e6), f)),
  pbkdf2: callback(f => pbkdf2("a", "b", 10000, 8, "sha1", f)),
  digest: promise(() => crypto.subtle.digest("SHA-256", new Uint8Array(1e6))),
  lookup: callback(f => dns.lookup("localhost", f)),
  wasm: promise(() => WebAssembly.instantiate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))),
  signal: callback(f => (process.once("SIGUSR2", f), process.kill(process.pid, "SIGUSR2"))),
  execFile: callback(f => execFile("echo", f)),
  child: () => listen(spawn("true"), "child", "exit", "close"),
  async spawn() {
    const child = Bun.spawn(["echo"]);
    await Promise.all([child.exited.then(() => probe("exited")), child.stdout.text().then(() => probe("stdout"))]);
    await callback(onExit => Bun.spawn(["true"], { onExit }))();
  },
  net: () => sockets(net, {}),
  tls: () => sockets(tls, JSON.parse(process.env.KEYS)),
  async listen() {
    const done = [Promise.withResolvers(), Promise.withResolvers()];
    const handlers = (side, { resolve }) => ({
      open: socket => (probe(`${side} open`), socket.write("a")),
      data: socket => (probe(`${side} data`), side === "client" && socket.end()),
      close: () => resolve(side === "server" && probe("server close")),
    });
    const server = Bun.listen({ hostname, port: 0, socket: handlers("server", done[0]) });
    await Bun.connect({ hostname, port: server.port, socket: handlers("client", done[1]) });
    (await done[0].promise, await done[1].promise, server.stop());
  },
  async serve() {
    const server = Bun.serve({
      hostname,
      port: 0,
      async fetch(request) {
        (probe("request"), await request.text(), probe("request body"));
        return new Response(Buffer.alloc(1e6));
      },
    });
    async function get() {
      const response = await fetch(server.url, { method: "POST", body: Buffer.alloc(1e6) });
      return (probe("fetch"), response);
    }
    await Promise.all([1, 2].map(async () => (await (await get()).text(), probe("body"))));
    for await (const _ of (await get()).body) probe("chunk");
    await server.stop(true);
  },
  async webSocket() {
    const server = Bun.serve({
      hostname,
      port: 0,
      fetch: request => void server.upgrade(request),
      websocket: { message: (socket, text) => (probe("server message"), socket.send(text)) },
    });
    const socket = new WebSocket(`ws://${hostname}:${server.port}`);
    socket.onopen = () => (socket.send("a"), socket.send("b"));
    socket.onmessage = ({ data }) => (probe("client message"), data === "b" && socket.close());
    (await callback(f => (socket.onclose = f))(), server.stop(true));
  },
  async http() {
    const server = http.createServer((request, response) => {
      (probe("request"), response.flushHeaders());
      listen(request, "server", "data", "end").then(() => response.end("a"));
    });
    const request = http.request({ port: await portOf(server), host: hostname, method: "POST", agent: false });
    request.on("response", () => (probe("response"), request.end("b"))).flushHeaders();
    await listen((await once(request, "response"))[0], "client", "data", "end");
    await closed(server);
  },
  async http2() {
    const server = http2.createServer((request, response) => (probe("request"), response.end("a")));
    const session = http2.connect(`http://${hostname}:${await portOf(server)}`);
    await listen(session.request(), "client", "response", "data", "end");
    (session.close(), await closed(server));
  },
};

if (!start) console.log(Object.keys(SOURCES).join("\n"));
if (start === "first") (await hasCaller(), await new Promise(setImmediate));
for (const name of names) {
  (await SOURCES[name](), await Promise.all(pending));
  for (const event of [...found.keys()].sort()) console.log(`${name}, ${event}:`, ...[...found.get(event)].sort());
  found.clear();
}
