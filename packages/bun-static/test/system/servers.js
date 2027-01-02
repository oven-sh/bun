import http from "node:http";
import net from "node:net";
import { checkpoint, log } from "./common.js";

const event = (o, name) => new Promise(resolve => o.once(name, resolve));
/** Sends each piece in a turn of its own, and returns all that comes back. */
async function talk(place, ...pieces) {
  let text = "";
  const socket = net.connect(...place).on("data", bytes => (text += bytes.toString("latin1")));
  const closed = event(
    socket.on("error", () => {}),
    "close",
  );
  for (const piece of pieces) await new Promise(resolve => socket.write(piece, () => setImmediate(resolve)));
  return (await closed, text.replace(/Date: .*\r\n/g, ""));
}
const head = (line, more = "") => `${line} HTTP/1.1\r\nHost: h:1\r\n${more}\r\n`;
const last = (line, more = "") => head(line, `${more}Connection: close\r\n`);
const many = Array.from({ length: 70 }, (_, n) => `X-${n}: ${n}\r\n`).join("");
const HOSTILE = [
  last("POST /", "Content-Length: 1\r\nTransfer-Encoding: chunked\r\n") + "0\r\n\r\n",
  last("POST /", "Content-Length: 1\r\nContent-Length: 2\r\n") + "ab",
  last("POST /", "Content-Length: +1\r\n") + "a",
  last("POST /", "Transfer-Encoding : chunked\r\n") + "0\r\n\r\n",
  last("POST /", "Transfer-Encoding: chunked\r\n") + "1\na\n0\n\n",
  last("GET /", "A: b\r\n c\r\n"),
  last("GET /", "A: b\nB: c\r\n"),
  last("GET /", "A: \0\r\n"),
  last("GET *@other/"),
  last("GET ftp://other/"),
  last("GET /", `A: ${"a".repeat(20000)}\r\n`),
  "GET / HTTP/1.1\r\n\r\n",
];

const server = http.createServer((request, response) => {
  let body = "";
  request.on("data", bytes => (body += bytes));
  request.on("end", () => {
    const { method, url, httpVersion, rawHeaders, trailers, socket } = request;
    if (url === "/large") return response.end(body.repeat(3));
    if (url === "/moved") return response.writeHead(302, { "Location": "/", "Set-Cookie": ["a", "b"] }).end();
    if (url === "/pieces") response.write("first");
    const isOfModule = request instanceof http.IncomingMessage && response instanceof http.ServerResponse;
    response.end(
      JSON.stringify([method, url, httpVersion, rawHeaders.length, trailers, body, socket.remoteAddress, isOfModule]),
    );
  });
});
for (const name of ["connect", "upgrade"])
  server.on(name, (request, socket, rest) => socket.end(`${name} ${request.url} ${rest}`));
await event(server.listen(0, "127.0.0.1"), "listening");
const { port, ...address } = server.address();
// On a busy machine, the other requests may take that long too.
const hasty = http.createServer({ headersTimeout: 1500, connectionsCheckingInterval: 100 });
await event(hasty.listen(0, "127.0.0.1").unref(), "listening");
const slow = talk([hasty.address().port, "127.0.0.1"], "GET / HT");
log(address, server.listening, server instanceof http.Server);
checkpoint();
for (const pieces of [
  [head("GET /a?b") + head("HEAD /") + head("GET /moved") + last("DELETE /pieces")],
  last("GET /split/over/reads", many).match(/.{1,9}/gs),
  [last("PUT /", "Transfer-Encoding: chunked\r\n"), "2\r\nab\r\n1;x=y\r\nc\r\n0\r\nT: u\r\n\r\n"],
  [last("POST /", "Expect: 100-continue\r\nContent-Length: 2\r\n"), "ab"],
  ["GET http://other/ HTTP/1.0\r\n\r\n"],
  [head("CONNECT other:443") + "early"],
  [head("GET /", "Connection: Upgrade\r\nUpgrade: x\r\n") + "early"],
  ...HOSTILE.map(text => [text]),
])
  log(await talk([port, "127.0.0.1"], ...pieces));
log((await (await fetch(`http://127.0.0.1:${port}/large`, { method: "POST", body: "x".repeat(3e6) })).text()).length);
log(await talk([port, "127.0.0.1"], "GET /\r\n\r\n"));
log(await slow, (await event(http.createServer().listen(port, "127.0.0.1"), "error")).message.replace(port, ""));
await event(server.close(), "close");
await event(server.listen("socket"), "listening");
log(server.address(), await talk(["socket"], last("GET /")));
server.unref();

// Nothing is handed on behind a request that has ended the connection.
const ending = http.createServer(({ url, socket }, response) => {
  log(url);
  url === "/close" ? response.writeHead(403, { Connection: "close" }).end() : socket.destroy();
});
await event(ending.listen("ending").unref(), "listening");
for (const first of [head("GET /close"), head("GET /destroy"), HOSTILE.at(-1)])
  log((await talk(["ending"], first + head("GET /behind"))).slice(0, 12));

const [aborted, canceled] = [Promise.withResolvers(), Promise.withResolvers()];
const local = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request, given) {
    const { url, method, headers } = request;
    if (url.endsWith("/bytes")) return new Response(new Uint8Array([65]), { headers: { "content-length": "9" } });
    if (url.endsWith("/empty")) return new Response(null, { status: 202 });
    if (url.endsWith("/touched")) return [new Response("<b>")].find(response => response.body);
    if (url.endsWith("/queued"))
      return (await new Promise(setImmediate), new Response(`<${given.pendingRequests < 3}>`));
    if (url.endsWith("/echo")) return new Response(request.body);
    if (url.includes("/part")) {
      const reader = request.body.getReader();
      return (await reader.read(), url.endsWith("?") && (await reader.cancel()), new Response("enough"));
    }
    if (url.endsWith("/endless")) {
      request.signal.onabort = () => aborted.resolve(request.signal.reason.name);
      return new Response(
        new ReadableStream({ start: c => c.enqueue("one"), cancel: () => canceled.resolve("canceled") }),
      );
    }
    const facts = [url, method, headers.get("a"), !request.body, given === local, given.requestIP(request).address];
    return method === "PUT"
      ? Response.json(await request.json())
      : new Response(`${facts} ${await request.text().catch(() => {})}`);
  },
});
const sorted = text =>
  text
    .toLowerCase()
    .split("\r\n")
    .filter(line => line !== "connection: close")
    .sort();
log(local.hostname, local.url.href === `http://127.0.0.1:${local.port}/`, local.protocol, local.pendingRequests);
checkpoint();
for (const text of [
  ...["GET /a/../b?c", "HEAD /", "GET /bytes", "GET /empty", "PURGE //a", "GET http://other/x", "POST /"].map(line =>
    last(line, "A: 1\r\na: 2\r\n"),
  ),
  last("PUT /", "Content-Length: 4\r\n") + "[ 1]",
])
  log(sorted(await talk([local.port, "127.0.0.1"], text)));
for (const text of [
  ...HOSTILE,
  "POST / HTTP/1.0\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n",
  last("OPTIONS *"),
  last("GET /", "Host: other\r\n"),
  last("POST /", "Content-Length: 999999999\r\n"),
])
  log((await talk([local.port, "127.0.0.1"], text)).slice(0, 12));
log((await (await fetch(`${local.url}echo`, { method: "POST", body: "x".repeat(5e6) })).text()).length);
for (const line of ["POST /part", "POST /part?"]) {
  const pieces = [head(line, "Content-Length: 2000001\r\n") + "a", "a".repeat(2e6), last("GET /bytes")];
  log((await talk([local.port, "127.0.0.1"], ...pieces)).match(/200 OK/g));
}
log((await fetch(`${local.url}touched`)).headers.get("content-type"));
const queue = [head("GET /queued").repeat(9), head("GET /queued"), last("GET /queued")];
log((await talk([local.port, "127.0.0.1"], ...queue)).match(/<\w+>/g));
const leaver = net.connect(local.port, "127.0.0.1");
(leaver.write(head("GET /endless") + head("GET /empty")), await event(leaver, "data"), leaver.destroy());
log(await aborted.promise, await canceled.promise);
local.reload({
  fetch: () => new Response("again"),
  ...(process.env.ENGINE_AT && { routes: { "/": new Response("route") } }),
});
log(sorted(await talk([local.port, "127.0.0.1"], last("GET /")))[1]);
await local.stop(true);
Bun.serve({ hostname: "127.0.0.1", port: 0, fetch() {} }).unref();

if (process.env.ENGINE_AT) {
  const web = http.createServer().listen(0, "127.0.0.1");
  new (await import("ws")).WebSocketServer({ server: web }).on(
    "connection",
    socket => (socket.send("hello"), socket.close()),
  );
  log(
    await new Promise(
      resolve => (new WebSocket(`ws://127.0.0.1:${web.address().port}`).onmessage = e => resolve(e.data)),
    ),
  );
  web.close();
}
