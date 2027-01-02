// Output that waits for peers that do not read.

import { EventEmitter, once } from "node:events";
import http from "node:http";
import http2 from "node:http2";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { WebSocketServer } from "ws";
import { root as ca, key, leaf, middle } from "../../system/peers/network.json";

const identity = { key, cert: leaf + middle };
const trust = { ca, servername: "localhost" };
let servers = 0;
/** The kernel keeps less for a Unix socket than for TCP. */
async function pathOf(server) {
  const path = `\0slow-peers-${process.pid}-${servers++}`;
  return (await once(server.listen(path), "listening"), path);
}
const undated = serve => (_, response) => ((response.sendDate = false), serve(response));
const ask = (socket, ahead = 0) => {
  const start = "GET / HTTP/1.1\r\nHost: a\r\n";
  return (socket.write(`${start}\r\n`.repeat(ahead) + `${start}Connection: close\r\n\r\n`), socket);
};
/** How to make a server, how to make a peer, and how many bodies that gets. */
const KINDS = {
  net: [serve => net.createServer(serve), path => net.connect(path)],
  tls: [serve => tls.createServer(identity, serve), path => tls.connect({ path, ...trust })],
  http: [serve => http.createServer(undated(serve)), path => ask(net.connect(path))],
  https: [serve => https.createServer(identity, undated(serve)), path => ask(tls.connect({ path, ...trust }))],
  pipelined: [serve => http.createServer(undated(serve)), path => ask(net.connect(path), 2), 3],
  http2: [
    serve => http2.createServer(undated(serve)),
    path => http2.connect("http://a", { createConnection: () => net.connect(path) }).request(),
  ],
};
const UPGRADE = `GET / HTTP/1.1\r\nHost: a\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${"A".repeat(22)}==\r\n\r\n`;
/** The targets of the others only have "end". */
const ALL_KINDS = {
  ...KINDS,
  corked: [serve => net.createServer(socket => (socket.cork(), socket.write("head"), serve(socket))), KINDS.net[1]],
  ws: [
    serve => {
      const server = http.createServer();
      new WebSocketServer({ server }).on("connection", (socket, request) =>
        serve({ end: body => (socket.send(body), socket.send("last", () => request.socket.end())) }),
      );
      return server;
    },
    path =>
      net.connect(path, function () {
        this.write(UPGRADE);
      }),
  ],
  listener: [
    serve => ({
      listen(unix) {
        Bun.listen({ unix, socket: { open: serve, data() {} } });
        const events = new EventEmitter();
        return (setImmediate(() => events.emit("listening")), events);
      },
    }),
    KINDS.net[1],
  ],
};
/** Returns the peers once all have been written to. */
async function stall(kind, count, write) {
  const [newServer, connect, each = 1] = ALL_KINDS[kind];
  let [served, onServed] = [0];
  const path = await pathOf(newServer(target => (write(target, served), ++served % each || onServed())));
  const peers = [];
  while (served < count) await new Promise(resolve => ((onServed = resolve), peers.push(connect(path))));
  return peers;
}
async function logInput(kind, peers) {
  const all = await Promise.all(peers.map(async peer => Buffer.concat(await peer.toArray())));
  console.log(kind, all.map(bytes => `${bytes.length}:${Bun.hash.crc32(bytes)}`).join());
}
const numbered = size => Buffer.from(Uint32Array.from({ length: size / 4 }, (_, n) => n).buffer);
const EDGES = [0, 0, 1, 2 ** 16, 2 ** 16 + 1, 2 ** 17 - 1, 2 ** 17, 2 ** 17 + 1, 300001];

const CASES = {
  async memory() {
    const before = process.memoryUsage.rss();
    for (const body of [Buffer.alloc(2 ** 22, 1), "a".repeat(2 ** 22)])
      for (const kind of ["http", "https", "pipelined"]) {
        const peers = await stall(kind, 90, (target, n) => target.write(body.subarray?.(1000 * n) ?? body));
        console.log(kind, process.memoryUsage.rss() - before < 150e6);
        for (const peer of peers) peer.destroy();
      }
  },
  async texts() {
    const before = process.memoryUsage.rss();
    const list = Array.from({ length: 4e5 }, (_, n) => n);
    const page = list.join("\u00e9");
    let log = list.join();
    for (const textFor of [
      n => JSON.stringify({ n, list }),
      () => page,
      n => log.slice(99 * n, -1 - 1001 * n),
      n => (log += n),
    ]) {
      const peers = await stall("http", 90, (target, n) => target.end(textFor(n)));
      // Bun has a copy of these for each peer.
      console.log(!Bun.isStandaloneExecutable || process.memoryUsage.rss() - before < 150e6);
      await logInput("http", peers.slice(-3));
      for (const peer of peers) peer.destroy();
    }
  },
  async changes() {
    for (const kind in KINDS) {
      // Bun reads the buffer of such a response when its turn comes.
      if (kind === "pipelined") continue;
      const body = numbered(2 ** 21);
      const peers = await stall(kind, 27, (target, n) => {
        target.end(body.subarray(EDGES[n % 9], body.length - EDGES[n % 8]));
        if (n % 3) body[n % 2 ? body.length - 1 : n * 2 ** 16]++;
      });
      body.fill(0).buffer.transfer();
      await logInput(kind, peers);
    }
  },
  async mixtures() {
    const [body, text] = [numbered(2 ** 19), Array.from({ length: 1e5 }, (_, n) => n).join("")];
    for (const kind in KINDS) {
      const peers = await stall(kind, 9, (target, n) => {
        for (const encoding of [undefined, "latin1", "utf16le", "hex"])
          (target.write(text.slice(EDGES[n]), encoding), target.write(text + "\u00e9", encoding));
        for (const size of EDGES) (target.write(body.subarray(n, n + size)), target.write(text.slice(0, size)));
        target.end(text);
      });
      await logInput(kind, peers);
    }
  },
};
/** It is never touched. */
const ballast = (globalThis.ballast = []);
CASES.inLargeHeap = () => (ballast.push(new Uint8Array(2 ** 28 + 2 ** 24)), CASES.changes());
CASES.textsInLargeHeap = () => (ballast.push(new Uint8Array(2 ** 28 + 2 ** 24)), CASES.texts());
CASES.inLargeHeapWithOtherBuiltins = () => {
  WeakSet.prototype.add = function () {
    return this;
  };
  setInterval(() => Bun.gc(true), 20);
  return CASES.inLargeHeap();
};
CASES.pipelinedInLargeHeap = async () => {
  ballast.push(new Uint8Array(2 ** 28 + 2 ** 24));
  const [before, row] = [process.memoryUsage.rss(), numbered(15000)];
  let [served, onServed] = [0];
  const server = http.createServer((_, response) => {
    for (let n = 0; n < 40; n++) response.write(row);
    if (++served === 500) onServed();
  });
  ask(net.connect(await pathOf(server)), 499);
  await new Promise(resolve => (onServed = resolve));
  console.log(process.memoryUsage.rss() - before < 150e6);
};
CASES.moreThanTheHeapHolds = async () => {
  try {
    while (Bun.isStandaloneExecutable) ballast.push(new Uint8Array(2 ** 25));
  } catch {
    ballast.length -= 4;
  }
  Bun.gc(true);
  const [before, body] = [process.memoryUsage.rss(), numbered(2 ** 21)];
  const text = body.toString("latin1");
  function newBody(n) {
    const bytes = Buffer.from(body);
    for (let at = 0; at < bytes.length; at += 1000) bytes[at] = n;
    return bytes;
  }
  for (const kind in ALL_KINDS) {
    // Those keep the program's own chunks.
    if (kind === "pipelined") continue;
    const peers = await stall(
      kind,
      150,
      (target, n) => (target.on?.("error", () => {}), target.end(n % 2 ? text : newBody(n))),
    );
    for (const peer of [peers[0], ...peers.slice(-2)]) await logInput(kind, [peer]);
    for (const peer of peers) peer.destroy();
  }
  console.log(!Bun.isStandaloneExecutable || process.memoryUsage.rss() - before < 900e6);
};
CASES.withEngine = () => (new Function("/* bun:jsc */")(), CASES.changes());
CASES.withoutBuiltins = () => (
  delete globalThis.WeakRef,
  delete WeakMap.prototype.getOrInsertComputed,
  CASES.changes()
);
if (process.argv[2]) CASES[process.argv[2]]().then(() => process.exit());
else console.log(Object.keys(CASES).join());
