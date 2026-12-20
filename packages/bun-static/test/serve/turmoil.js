// Handlers and clients do random things at random moments. Nothing may crash, hang or be left over.
import { readdirSync, writeFileSync } from "node:fs";
import { checkpoint, head, open, pattern, serve, show, until } from "./common.js";

let seed = +(process.env.SEED ?? 1);
const below = limit => Math.floor(((seed = (seed * 48271) % 2147483647) / 2147483647) * limit);
const pick = list => list[below(list.length)];
const nothing = () => {};
const pause = () => new Promise(pick([queueMicrotask, setImmediate, setImmediate, resolve => setTimeout(resolve)]));
const large = pattern(4e6);
const bytes = () => large.subarray(0, pick([0, 5, 5, 3e3, 3e3, 7e4, 7e4, 4e6]));
writeFileSync("large", large);

const pushed = {
  async pull(c) {
    await pause();
    pick([() => c.enqueue(bytes()), () => c.enqueue("é"), () => c.close(), () => c.error()])();
  },
};
const direct = {
  type: "direct",
  async pull(c) {
    while (below(4)) await pick([() => c.write(bytes()), () => c.flush(true), pause])();
    await c.end();
  },
};
const answers = [
  () => new Response(bytes()),
  () => new Response(Bun.file("large").slice(below(2) * 39e5)),
  () => new Response(new ReadableStream(pick([pushed, direct]))),
  request => new Response(request.body),
  request => request.bytes().then(body => new Response(body)),
  request => (request.body?.cancel().catch(nothing), new Response()),
  request => (request.clone().text().catch(nothing), new Response()),
  (request, server) => (server.upgrade(request, { data: server }), new Response()),
  (request, server) => (server.upgrade(request, { data: server }), new Response()),
];
function meddle(server) {
  const choice = below(150);
  if (choice < 2) server.stop(!choice);
  else if (choice < 10) server.reload(options());
  else if (choice < 15) server.closeIdleConnections();
  else if (choice < 35) server.publish("all", bytes());
}
function answer(request, server) {
  meddle(server);
  if (below(2)) request.signal.onabort = () => meddle(server);
  return below(2) ? pick(answers)(request, server) : pause().then(() => answer(request, server));
}
function onEvent(ws) {
  meddle(ws.data);
  pick([
    () => ws.send(bytes(), !below(9)),
    () => ws.subscribe("all"),
    () => ws.subscribe("all"),
    () => ws.publish("all", "text"),
    () => ws.cork(() => (ws.ping(), onEvent(ws))),
    () => ws.close(),
    () => ws.terminate(),
  ])();
}
const options = () => ({
  routes: { "/bytes": new Response(bytes()), "/file": Bun.file("large"), "/routed/:name": answer },
  fetch: answer,
  error: () => new Response(),
  websocket: { open: onEvent, message: onEvent, drain: onEvent, ping: onEvent, close: onEvent },
});

const UPGRADE = [
  "Upgrade: websocket",
  "Connection: Upgrade",
  "Sec-WebSocket-Version: 13",
  "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
];
const texts = [
  path => head(`GET ${path}`),
  path => head(`HEAD ${path}`, "Connection: close"),
  path => head(`GET ${path}`, ...UPGRADE),
  path => head(`GET ${path}`, ...UPGRADE) + "\x81\x81\0\0\0\0a\x89\x80\0\0\0\0".repeat(3),
  path => head(`POST ${path}`, "Content-Length: 2") + "ab",
  path => head(`POST ${path}`, "Content-Length: 2000000") + "a".repeat(2e6),
  path => head(`POST ${path}`, "Transfer-Encoding: chunked") + "1\r\na\r\n" + pick(["0\r\n\r\n", "x"]),
];
async function visit(server) {
  const { socket, send, closed } = open(server);
  socket.removeAllListeners("data");
  if (!below(4)) socket.pause();
  while (below(5)) {
    const text = pick(texts)(pick(["/", "/", "/", "/routed/a", "/bytes", "/file"]));
    const at = below(text.length);
    for (const piece of [text.slice(0, at), text.slice(at)]) {
      send(piece);
      while (below(3)) await pause();
    }
  }
  below(2) && !socket.pending ? socket.resetAndDestroy() : socket.destroy();
  await closed;
}
async function round() {
  const server = serve(options());
  await Promise.all(Array.from({ length: 12 }, () => visit(server)));
  await server.stop(!below(2));
  await until(() => !server.pendingRequests && !server.pendingWebSockets);
}

process.on("unhandledRejection", error => error.name === "AbortError" || show(`${error}`));
const descriptors = () => readdirSync("/proc/self/fd").length;
await Promise.all([round(), pause().then(checkpoint)]);
const before = descriptors();
for (let n = 0; n < (process.env.ROUNDS ?? 30); n++) await round();
await until(() => descriptors() <= before + 2);
show("done");
