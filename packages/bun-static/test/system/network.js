import { AsyncLocalStorage } from "node:async_hooks";
import dns from "node:dns";
import http from "node:http";
import net from "node:net";
import { checkpoint, log } from "./common.js";

const event = (o, name) => new Promise(resolve => o.once(name, resolve));
async function serve(listener, options, place = { port: 0, host: "127.0.0.1" }) {
  const server = net.createServer(options, listener).listen(place);
  return (await event(server, "listening"), server);
}
const dial = (server, options) => net.connect({ port: server.address().port, host: "127.0.0.1", ...options });
async function history(socket) {
  const seen = [];
  for (const name of ["connect", "end", "finish", "timeout", "error"]) socket.on(name, x => seen.push(x?.code ?? name));
  return [await event(socket, "close"), seen];
}
const totalOf = async stream => (await stream.toArray()).reduce((n, part) => n + part.length, 0);

let seed = 1;
const pick = list => list[(seed = (seed * 48271) % 0x7fffffff) % list.length];
const PIECES = [
  "1:",
  "1:",
  "a:b:c:",
  "fFfF:",
  ":",
  "::",
  "0",
  "1",
  "1.2.3.4",
  "01.2.3.4",
  "255.0.0.256",
  "%eth0",
  "12345",
  " ",
];
log(
  Array.from({ length: 3000 }, (_, n) => net.isIP(Array.from({ length: n % 8 }, () => pick(PIECES)).join(""))).join(""),
);
const list = new net.BlockList();
console.log(JSON.stringify({ list }), String(list));
(list.addSubnet("10.1.2.3", 13),
  list.addSubnet("fc00::", 7, "ipv6"),
  list.addAddress("::1", "ipv6"),
  list.addRange("1.0.0.9", "1.0.2.0"));
const blocked = () =>
  "10.7.255.255 10.8.0.0 ::ffff:10.0.0.0 fdff::1 fe00:: ::1 ::2 1.0.1.1 1.0.2.1"
    .split(" ")
    .map(a => list.check(a, `ipv${net.isIP(a)}`));
log(
  blocked(),
  await dns.promises.lookup("localhost", 4),
  await dns.promises.lookup("a..b").catch(error => error.message),
);

// Both directions, with more than the kernel holds.
const storage = new AsyncLocalStorage();
let server = await serve(socket => socket.pipe(socket), { allowHalfOpen: true });
let socket = storage
  .run("mine", () => dial(server))
  .on("connect", () => log(storage.getStore(), socket.remoteFamily, socket.localAddress));
let seen = history(socket);
socket.end(Buffer.alloc(2e7));
setTimeout(() => checkpoint(), 5);
await new Promise(resolve => setTimeout(resolve, 20));
log(await totalOf(socket), await seen, socket.bytesRead, socket.bytesWritten);
const quiet = dial(server, { host: "localhost", timeout: 6e4 }).on("connect", () => quiet.setTimeout(50));
log(quiet.timeout, await history(quiet.on("timeout", net.Socket.prototype.destroy)));
const { port } = server.address();
log((await event(net.createServer().listen(port, "127.0.0.1"), "error")).message.replace(port, ""));
await event(server.close(), "close");
log(
  await history(net.connect(port, "127.0.0.1")),
  await history(net.connect("missing")),
  (await new Promise(f => server.close(f))).code,
);
server = await serve(socket => socket.once("data", () => socket.resetAndDestroy()));
(socket = dial(server)).write("a");
(log(await history(socket)), server.close());
for (const path of ["socket", "socket", `\0test${process.pid}`]) {
  server = await serve(socket => socket.end("é", "latin1"), {}, { path });
  (log(await net.connect(path).toArray(), server.address() === path), server.close());
}

// The client of HTTP, with answers that come whole and in pieces.
const HEAD = "HTTP/1.1 200 Fine\r\n";
const ANSWERS = [
  `${HEAD}Content-Length: 3\r\nSet-Cookie: a\r\nSet-Cookie: b\r\nEmpty:\r\nX: \xe9\r\n\r\nabc`,
  `${HEAD}Transfer-Encoding: chunked\r\n\r\n2;x=y\r\nab\r\n1\r\nc\r\n0\r\nLast: 1\r\n\r\n`,
  `HTTP/1.1 100 Go\r\n\r\nHTTP/1.1 204 None\r\n${Array.from({ length: 70 }, (_, n) => `H${n}: ${n}\r\n`).join("")}\r\n`,
  `HTTP/1.0 200 \r\n\r\nto the end|`,
  `${HEAD}Content-Length: 9\r\n\r\nshort|`,
  `${HEAD}Content-Length: 1\r\nTransfer-Encoding: chunked\r\n\r\n`,
  `${HEAD}Long: ${"x".repeat(2e4)}\r\n\r\n`,
  "HTTP/1.1 101 Up\r\nConnection: upgrade\r\nUpgrade: x\r\n\r\n",
  "nonsense",
  "|",
  "",
];
server = await serve(socket =>
  socket
    .on("error", () => {})
    .on("data", async bytes => {
      const [, n, parts] = /\/(\d+)\/(\d+)/.exec(bytes);
      const [text, ends] = ANSWERS[n].split("|");
      if (n === "0") log(`${bytes}`.replace(/:\d+/, ""));
      for (let at = 0, size = Math.ceil(text.length / parts); at < text.length; await new Promise(f => setTimeout(f)))
        socket.write(text.slice(at, (at += size)), "latin1");
      if (ends === "") socket.end();
    }),
);
async function ask(server, path, options) {
  const [seen, request] = [[], http.get({ host: "127.0.0.1", port: server.address().port, path, ...options })];
  const note = error => seen.push(error.code, error.message);
  let done;
  request
    .on("error", note)
    .on("timeout", () => request.destroy())
    .on("continue", () => seen.push(100));
  request.on("upgrade", (response, socket) => seen.push(response.statusCode, !socket.destroy()));
  request.on("response", response => {
    ask.response = response;
    delete response.headers.date;
    done = response
      .toArray()
      .then(
        parts =>
          seen.push(response.statusMessage, response.httpVersion, response.headers, response.trailers, parts.join("")),
        note,
      );
  });
  (await event(request, "close"), await done, log(seen, request.reusedSocket));
}
for (const parts of [1, 20])
  for (const [n, answer] of ANSWERS.entries()) await ask(server, `/${n}/${parts}`, answer ? {} : { timeout: 20 });
const controller = new AbortController();
setTimeout(() => (checkpoint(), controller.abort("stop")), 10);
await ask(server, "/10/1", { signal: controller.signal });
server.close();

if (process.env.ENGINE_AT) {
  (log(list.rules), list.addAddress("10.8.0.0"), log(blocked(), net.BlockList.isBlockList(list)));
  require("node:diagnostics_channel").subscribe("http.client.response.finish", ({ response }) =>
    log(response.statusCode),
  );
  const extended = Object.create(http.IncomingMessage.prototype, {
    agent: {
      get() {
        return this.headers.connection;
      },
    },
  });
  server = http.createServer((request, response) =>
    response.end(`${Object.setPrototypeOf(request, extended).agent} ${request.socket instanceof net.Socket}`),
  );
  await event(server.listen(0, "127.0.0.1"), "listening");
  await ask(server, "/", { agent: false });
  log(ask.response instanceof http.IncomingMessage, server instanceof http.Server);
  const front = await serve(socket => server.emit("connection", socket));
  (await ask(front, "/", { agent: false }), front.close(), server.close());

  const http2 = require("node:http2");
  server = http2.createServer((_, response) => response.end("two"));
  await event(server.listen(0, "127.0.0.1"), "listening");
  const session = http2.connect("http://localhost", { createConnection: () => dial(server) });
  (log(`${await session.request().end().toArray()}`), session.close(), server.close());
}
