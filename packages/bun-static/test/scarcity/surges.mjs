import { once } from "node:events";
import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import net from "node:net";
import { Readable } from "node:stream";
import tls from "node:tls";
import zlib from "node:zlib";
import { peak } from "./peak.mjs";

const [name, tier] = process.argv.slice(2);
const [keys, host, nothing] = [JSON.parse(process.env.KEYS), "127.0.0.1", () => {}];
if (tier === "engine") new Function("/* bun:jsc */ " + tier);

const times = (count, make) => Promise.all(Array.from({ length: count }, (_, n) => make(n)));
const closed = socket => new Promise(resolve => socket.on("error", nothing).on("close", resolve));
async function listen(server) {
  await once(server.listen(0, host).unref(), "listening");
  return { port: server.address().port, host, rejectUnauthorized: false };
}

/** The most handshakes that fail between two immediates, when all get their input at once. */
async function mostInTurn(areOfServer) {
  const [server, accepted] = [areOfServer ? tls.createServer(keys) : net.createServer(), []];
  let [failures, most] = [0, 0];
  server.on("connection", socket => accepted.push(socket)).on("tlsClientError", () => failures++);
  const place = await listen(server);
  const made = await times(200, () =>
    areOfServer ? net.connect(place) : tls.connect(place).once("error", () => failures++),
  );
  while (accepted.length < 200 || made.some(socket => socket.connecting)) await new Promise(setImmediate);
  for (const socket of areOfServer ? made : accepted) socket.on("error", nothing).resume().end("not a record");
  for (let before; (before = failures) < 200; most = Math.max(most, failures - before)) await new Promise(setImmediate);
  return most;
}

const bytes = Buffer.alloc(1_500_000, "abc");
/** The largest heap in megabytes, if the loop is busy while the threads work. */
async function heapBeside(count, work, stall = () => Bun.sleepSync(500)) {
  function look(result) {
    if (result.byteLength < bytes.length) throw new Error("too short");
    return process.memoryUsage().heapUsed >> 20;
  }
  const sizes = times(count, () => work().then(look));
  return (stall(), Math.max(...(await sizes)));
}
async function readForClient(count, stall) {
  const server = net.createServer(socket => socket.end());
  const place = await listen(server);
  writeFileSync(name, bytes);
  await closed(net.connect(place).resume());
  return heapBeside(count, () => readFile(name), stall);
}

const [SIZED, CHUNKED] = ["Content-Length: 9000000\r\n\r\n", "Transfer-Encoding: chunked\r\n\r\nfffff\r\n"];
const readers = [];
/** How many of 300 requests are sent while no body ends. */
async function downloads(rest, least, use) {
  const [accepted, kept] = [[], []];
  const server = net.createServer(socket => {
    accepted.push(socket.on("error", nothing).once("data", () => socket.write("HTTP/1.1 200 OK\r\n" + rest)));
  });
  const url = `http://${host}:${(await listen(server)).port}`;
  const send = () =>
    fetch(url)
      .then(
        response => (kept.push(name === "abandoned" || response), use(response)),
        error => kept.push(error),
      )
      .catch(nothing);
  times(300, send);
  while (kept.length < least) await new Promise(setImmediate);
  for (let turns = 0; turns < 100; turns++) await new Promise(setImmediate);
  const count = accepted.length;
  for (const socket of accepted) socket.destroy();
  for (const reader of readers) reader.cancel().catch(nothing);
  while (kept.length < 300) await new Promise(setImmediate);
  for (const socket of accepted) socket.destroy();
  return count;
}
const drain = response => response.body.pipeTo(new WritableStream());
const peek = response => response.body.getReader().read();
/** The URL of a server that calls that for each request. */
async function serving(answer) {
  const server = net.createServer(socket =>
    socket
      .unref()
      .on("error", nothing)
      .on("data", () => answer(socket)),
  );
  return `http://${host}:${(await listen(server)).port}`;
}
/** The milliseconds until so many readers have a chunk, if they then stall. */
async function stalling(rest, count = 280, size = 2_000_000) {
  const url = await serving(socket => (socket.write("HTTP/1.1 200 OK\r\n" + rest), socket.write(body)));
  const [body, start] = [Buffer.alloc(size), performance.now()];
  await times(count, async n => (readers[n] = (await fetch(url)).body.getReader()).read());
  return (await times(count, n => readers[n].cancel()), performance.now() - start);
}

const cases = {
  "stalling sized": () => stalling("Content-Length: 2000000\r\n\r\n"),
  "stalling chunked": () => stalling("Transfer-Encoding: chunked\r\n\r\n1e8480\r\n"),
  /** More than can give up their turns, so the others have to be read ahead. */
  "stalling short": () => stalling("Content-Length: 600000\r\n\r\n", 420, 600_000),
  whole: () => downloads(SIZED + "x", 256, response => response.bytes()),
  chunked: () => downloads(CHUNKED, 256, response => response.json()),
  piped: () => downloads(SIZED, 256, drain),
  unread: () => downloads(SIZED + "x", 300, nothing),
  released: () =>
    downloads(SIZED + "x", 300, async response => {
      const reader = response.body.getReader();
      (await reader.read(), reader.releaseLock());
    }),
  cancelled: () =>
    downloads(SIZED + "x", 300, async response => {
      for await (const _ of response.body) break;
    }),
  abandoned: () => downloads(SIZED + bytes, 300, peek),
  lagging: () =>
    downloads("Connection: close\r\nContent-Length: 900000\r\n\r\n" + bytes.subarray(0, 900000), 300, peek),
  wrapped: () => downloads(SIZED + "x", 300, response => Readable.fromWeb(response.body).on("error", nothing)),
  stalled: () =>
    downloads(SIZED + bytes + bytes, 256, ({ body }) => (readers.push(body.getReader()), readers.at(-1).read())),
  events: () => downloads(CHUNKED + "x", 256, drain),
  /** How many of 300 loops get one of the first 900 responses. */
  async fair() {
    const answer = socket =>
      socket.on("error", nothing).once("data", () => socket.write("HTTP/1.1 200 OK\r\n" + SIZED));
    const url = `http://${host}:${(await listen(net.createServer(answer))).port}`;
    const served = [];
    await times(300, async n => {
      for (let next = fetch(url); next;) {
        const { body } = await next;
        next = served.push(n) < 900 && fetch(url);
        body.cancel();
      }
    });
    return new Set(served.slice(0, 900)).size;
  },
  servers: () => mostInTurn(true),
  clients: () => mostInTurn(false),
  /** How many events a busy connection has during 600 steps of handshakes, while a timer is always due. */
  async beside() {
    const plain = net.createServer();
    const writer = net.connect({ ...(await listen(plain)), noDelay: true });
    const [reader] = await once(plain, "connection");
    let [events, left] = [0, 200];
    reader.on("data", () => (left ? (events++, Bun.sleepSync(1), writer.write("x")) : writer.end()));
    const place = await listen(tls.createServer(keys, socket => (socket.unref(), left--)));
    (writer.write("x"), setInterval(nothing, 1).unref());
    await times(left, () => tls.connect(place).unref());
    await closed(reader);
    return events;
  },
  async leaving() {
    const server = tls.createServer(keys, socket => socket.on("error", nothing).pipe(socket));
    const place = await listen(server);
    let echoes = 0;
    await times(300, async n => {
      const raw = net.connect(place).on("error", nothing);
      const socket = tls.connect({ ...place, socket: raw }).resume();
      const end = closed(socket);
      if (n % 3 === 0) return (socket.on("data", () => (echoes++, socket.end())).write("x"), end);
      await once(raw, "connect");
      for (let turns = n % 20; turns--;) await new Promise(setImmediate);
      if (n % 3 === 1) raw.resetAndDestroy();
      return (socket.destroy(), end);
    });
    return (await once(server.close(), "close"), echoes);
  },
  async idle() {
    const place = await listen(tls.createServer(keys, socket => socket.unref().write(bytes)));
    for (let n = 0; n < 400; n++) {
      const socket = tls.connect(place);
      let left = bytes.length;
      await new Promise(resolve => socket.on("data", chunk => (left -= chunk.length) || resolve()));
      socket.unref();
    }
    return peak();
  },
  async files() {
    // While the calls are being made, the loop lends room in the heap to the threads. Those results are never copied.
    let lent;
    const most = await readForClient(200, () => ((lent = process.memoryUsage().heapUsed >> 20), Bun.sleepSync(500)));
    return most - lent;
  },
  zlib() {
    const stored = zlib.gzipSync(bytes, { level: 0 });
    return heapBeside(200, () => new Promise(resolve => zlib.gunzip(stored, (_, result) => resolve(result))));
  },
  async crypto() {
    const key = await crypto.subtle.importKey("raw", new Uint8Array(16), "AES-GCM", false, ["encrypt"]);
    return heapBeside(200, () => crypto.subtle.encrypt({ name: "AES-GCM", iv: new Uint8Array(12) }, key, bytes));
  },
  async overtaking() {
    let isWritten;
    await readForClient(300, () => (writeFile("soon", ""), Bun.sleepSync(700), (isWritten = existsSync("soon"))));
    return isWritten && peak();
  },
  removed: () => readForClient(300, () => (Bun.sleepSync(700), unlinkSync(name))),
  rewritten: () => readForClient(300, () => (Bun.sleepSync(700), writeFile(name, ""))),
  ahead: () => readForClient(300, () => Bun.sleepSync(300)).then(peak),
  behind: () =>
    readForClient(300, () => {
      for (writeFile("later", ""); !existsSync("later");) Bun.sleepSync(1);
    }),
};
console.log(await cases[name]());
