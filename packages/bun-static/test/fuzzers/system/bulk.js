// Very many of one thing. What is quadratic or recursive here and not in Bun runs out of time or of stack.
import { spawn } from "node:child_process";
import { EventEmitter, on, once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import readline from "node:readline";
import { PassThrough, Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import tls from "node:tls";
import zlib from "node:zlib";
import { int, log, main, nothing, pick, sleep, times, turn } from "./kit.js";
import { listen, secured } from "./wire.js";

let reply;
const url = `http://127.0.0.1:${await listen(socket => socket.once("data", () => socket.end(reply)), "PORT")}`;
const echo = await listen(socket => socket.pipe(socket), "ECHO");
const secureEcho = await secured(echo);
const filled = n => new ReadableStream({ start: c => (times(n, () => c.enqueue(new Uint8Array(9))), c.close()) });
const fed = (input, n, output = input) => (times(n, () => input.write("line of text\n")), input.end(), buffer(output));
const fetched = (head, body) => (
  (reply = Buffer.concat([Buffer.from(`HTTP/1.1 200 OK\r\nConnection: close\r\n${head}\r\n\r\n`), Buffer.from(body)])),
  fetch(url)
);
const chunks = n => "3\r\nabc\r\n".repeat(n) + "0\r\n\r\n";
async function served(request) {
  const server = http
    .createServer(async (incoming, response) => response.end(`${(await buffer(incoming)).length}`))
    .listen(0, "127.0.0.1");
  await once(server, "listening");
  const socket = net.connect(server.address().port, "127.0.0.1");
  socket.write(request + "GET / HTTP/1.1\r\nHost: h\r\nConnection: close\r\n\r\n");
  return (await buffer(socket).finally(() => server.close())).length;
}
const LOADS = {
  queue: n => new Response(filled(n)).bytes(),
  tee: async n => (await Promise.all(filled(n).tee().map(buffer)))[1],
  pipe: n => buffer(filled(n).pipeThrough(new TransformStream())),
  reads(n, c, reader = new ReadableStream({ start: x => void (c = x) }).getReader()) {
    const all = times(n, () => reader.read());
    return (times(n, k => c.enqueue(k)), all.at(-1));
  },
  nexts: (n, items = filled(n).values()) => times(n, () => items.next()).at(-1),
  writes: (n, writer = new WritableStream().getWriter()) => (times(n, k => writer.write(k)), writer.close()),
  stages: n => buffer(times(n >> 5, nothing).reduce(s => s.pipeThrough(new TransformStream()), filled(2))),
  clones: n =>
    times(n >> 7, nothing)
      .reduce(r => r.clone(), new Response(filled(2)))
      .bytes(),
  blob: n => new Blob(times(n, k => pick(`${k}`, new Blob(["a"])))).text(),
  slices: (n, blob = new Blob([Buffer.alloc(3e6)])) => times(n >> 4, k => blob.slice(k).size).at(-1),
  // Cookies, and the listeners of a target, are known to be quadratic.
  cookies: (n, h = new Headers()) => (times(n >> 4, k => h.append("set-cookie", `${k}`)), h.getSetCookie().length),
  fields: (n, h = new Headers(times(n >> 6, k => [`x${k}`, "v"]))) => (
    h.forEach((_, name) => h.get(name)),
    [...h].length
  ),
  types: (n, t = new EventTarget()) => (
    times(n >> 5, k => t.addEventListener(`e${k}`, nothing)),
    times(n >> 5, k => t.dispatchEvent(new Event(`e${k}`))).length
  ),
  listeners: (n, c = new AbortController()) => (
    times(n >> 5, () => c.signal.addEventListener("abort", () => n--, { once: true })),
    c.abort(),
    n
  ),
  removals: (n, { signal } = new AbortController()) =>
    times(n >> 4, (_, f = () => n) => (signal.addEventListener("abort", f), f))
      .reverse()
      .forEach(f => signal.removeEventListener("abort", f)),
  dependents: (n, c = new AbortController()) => (
    times(n >> 1, () => (AbortSignal.any([c.signal]).onabort = () => n--)),
    c.abort(),
    n
  ),
  sources: n => AbortSignal.any(times(n >> 1, () => new AbortController().signal)).aborted,
  timeouts: n => (
    times(n, k => setTimeout(nothing, 1 + (k % 7))).forEach((t, k) => k % 2 && clearTimeout(t)),
    sleep(9)
  ),
  immediates: n => (times(n, () => (setImmediate(nothing), process.nextTick(nothing))), turn()),
  rejections: n =>
    times(n, k => Promise.reject(k))
      .map(p => p.catch(nothing))
      .at(-1),
  events: async (n, e = new EventEmitter(), all = on(e, "a", { close: ["z"] })) => (
    times(n, k => e.emit("a", k)),
    e.emit("z"),
    (await Array.fromAsync(all)).length
  ),
  marks: n => (
    times(n >> 2, k => (performance.mark(`m${k}`), performance.measure(`d${k}`, `m${k}`))),
    performance.clearMarks(),
    performance.clearMeasures()
  ),
  passThrough: n => fed(new PassThrough(), n),
  gzip: async n => zlib.gunzipSync(await fed(zlib.createGzip(), n >> 3)),
  members: async n =>
    (await fetched("Content-Encoding: gzip", Buffer.concat(Array(n).fill(zlib.gzipSync("a"))))).text(),
  lines: async n => (await Array.fromAsync(readline.createInterface(Readable.from(["a\n".repeat(n)])))).length,
  socket: n => fed(net.connect(echo, "127.0.0.1"), n),
  async secure(n) {
    const socket = tls.connect({ port: secureEcho, host: "127.0.0.1", rejectUnauthorized: false });
    times(n, () => socket.write("a"));
    for await (const x of socket) if (!(n -= x.length)) break;
  },
  child: (n, child = spawn("cat")) => fed(child.stdin, n, child.stdout),
  subprocess: (n, child = Bun.spawn(["cat"], { stdin: "pipe" })) => fed(child.stdin, n, child.stdout),
  words: async n =>
    (
      await buffer(
        spawn("echo", times(n >> 2, String), {
          env: Object.fromEntries([["PATH", "/bin"], ...times(n >> 4, k => [`V${k}`, "v"])]),
        }).stdout,
      )
    ).length,
  writeStream: async (n, s = fs.createWriteStream("a")) => (
    times(n, () => s.write("abc")),
    await once(s.end(), "close"),
    fs.readFileSync("a")
  ),
  stats: async n => (await Promise.all(times(n >> 1, () => fs.promises.stat(".")))).length,
  chunks: async n => (await fetched("Transfer-Encoding: chunked", chunks(3 * n))).text(),
  longField: async n => (await fetched(`A: ${" a".repeat(n)}`, "")).headers.get("a"),
  spaces: async n => (await fetched(`A: a${" ".repeat(2 * n)}b`, "")).headers.get("a"),
  interim: async n => (
    (reply = "HTTP/1.1 100 C\r\n\r\n".repeat(n >> 3) + "HTTP/1.1 200 OK\r\n\r\na"),
    (await fetch(url)).text()
  ),
  upload: n => served(`POST / HTTP/1.1\r\nHost: h\r\nTransfer-Encoding: chunked\r\n\r\n${chunks(n)}`),
  pipelined: n => served("GET / HTTP/1.1\r\nHost: h\r\n\r\n".repeat(n >> 4)),
};
main(async seed => {
  const names = Object.keys(LOADS);
  const [name, before] = [names[(seed + Math.floor(seed / 200) * 7) % names.length], process.cpuUsage()];
  const result = await Promise.try(LOADS[name], 1e5 + int(2e4)).catch(error => error);
  const { user } = process.cpuUsage(before);
  log(name, result, `⟦${user >> 10} ms⟧`);
  if (user > 500 * (process.env.PATIENCE ?? 4000)) log(`${name} is slow`);
});
