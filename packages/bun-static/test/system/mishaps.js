import { AsyncLocalStorage } from "node:async_hooks";
import http from "node:http";
import net from "node:net";
import timers from "node:timers";
import promises from "node:timers/promises";
import { gzipSync } from "node:zlib";
import { checkpoint, log } from "./common.js";

const event = (o, name) => new Promise(resolve => o.once(name, resolve));
const heard = [];
// The listener would hide an error of the top level.
process.exitCode = 1;
process.on("uncaughtException", (error, origin) => log(error.message, origin));
process.removeAllListeners("warning").on("warning", ({ name, message }) => heard.push(name, message));
for (const delay of ["soon", -1, -2, NaN, NaN, 2 ** 31, Infinity])
  await new Promise(resolve => setTimeout(resolve, delay));
log(heard.splice(0), console._stdout === process.stdout);

const late = Promise.reject("late");
log(await event(process, "unhandledRejection"));
late.catch(() => {});
log(await new Promise(resolve => process.once("rejectionHandled", promise => resolve(promise === late))));

const storage = new AsyncLocalStorage();
async function* entering() {
  for (const name of ["a", "b"]) yield (await null, storage.enterWith(name));
  (await null, storage.enterWith("end"));
}
for (const source of [entering(), { [Symbol.asyncIterator]: entering }])
  await storage.run("outer", async () => {
    for await (const _ of source) heard.push(storage.getStore());
    log(heard.splice(0), storage.getStore());
  });

/** Sends each piece after an answer, or after the listener has asked for it. Returns once the server has closed the connection. */
async function talk(listener, ...pieces) {
  let text = "";
  const next = () => pieces.length && socket.write(pieces.shift());
  const server = http.createServer({ keepAliveTimeout: 0 }, (request, response) =>
    listener(request, response, server, next),
  );
  await event(server.listen(0, "127.0.0.1"), "listening");
  const socket = net.connect(server.address().port, "127.0.0.1", next).on("data", bytes => ((text += bytes), next()));
  await event(socket, "close");
  server.close();
  log(text.replace(/Date: .*\r\n/g, ""), heard.splice(0));
}
const head = (more = "") => "POST / HTTP/1.1\r\nHost: h\r\n" + more + "\r\n";
const LAST = "Connection: close\r\n";
function fail(message) {
  throw new Error(message);
}
await talk((_, response, server) => (response.end("bye"), server.close()), head());
await talk(() => fail("at once"), head());
await talk((_, response) => (response.write("a"), fail("midway")), head());
checkpoint();
await talk((_, response) => (response.end("a"), fail("at the end")), head(), head(LAST));
await talk(
  (request, response, _, next) => (
    request.on("data", bytes => fail((next(), bytes))).on("end", () => response.end()),
    next()
  ),
  head(LAST + "Content-Length: 2\r\n"),
  "a",
  "b",
);
await talk((request, response) => {
  request.on("end", () => heard.push("end"));
  response
    .setHeader("Content-Length", 0)
    .on("close", () => heard.push("close"))
    .end();
}, "GET / HTTP/1.0\r\nConnection: keep-alive\r\n\r\n");

await talk(
  (_, response) => response.setHeader("Name", "\xe9").setHeader("Content-Disposition", "\xe5\xb9\xb4").end("\xe9"),
  head(LAST),
);
const wide = new Blob([Buffer.from('\ufeff"wide"', "utf16le")]);
log(await wide.text(), await wide.json());

const answer = ({ method }) =>
  method === "HEAD" ? new Response(null, { headers: { "Content-Length": "9" } }) : new Response(new ReadableStream({}));
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: answer });
for (const method of ["HEAD", "GET"]) {
  const { headers, body } = await fetch(server.url, { method });
  log(headers.get("content-length"), await body?.cancel());
}
server.stop(true);

const echo = async request =>
  Response.json([request.method, request.headers.get("content-length"), await request.text()]);
const closing = request => (request.body ? echo(request) : new Response("", { headers: { connection: "keep-alive" } }));
const second = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: closing });
const { href } = second.url;
// A polyfill may lack what the library uses.
const realURL = URL;
globalThis.URL = class {};
const original = new Request("http://h/", { method: "PUT", body: "text" });
log(await (await fetch(new Request(href, original))).json(), original.bodyUsed);
log(await (await fetch(href, original)).json(), original.bodyUsed);
globalThis.URL = realURL;
const asking = net.connect(second.port, "127.0.0.1").resume();
(asking.write(head(LAST)), await event(asking, "close"), second.stop(true));

/** The second piece comes when the first has been read. */
async function receive(fields, first, last, init) {
  const origin = net.createServer().listen(0, "127.0.0.1");
  await event(origin, "listening");
  const asked = fetch("http://127.0.0.1:" + origin.address().port, init);
  const socket = await event(origin, "connection");
  await event(
    socket.on("error", () => {}),
    "data",
  );
  socket.write(Buffer.concat([Buffer.from("HTTP/1.1 200 OK\r\n" + fields + "\r\n\r\n"), Buffer.from(first)]));
  const read = (await asked).blob().then(
    ({ type, size }) => [type, size],
    error => error.code,
  );
  await new Promise(setImmediate);
  (socket.end(last), origin.close(), log(await read));
}
const [zipped, ZIPPED] = [gzipSync("text"), "Content-Type: application/json\r\nContent-Encoding: gzip"];
await receive(ZIPPED, Buffer.concat([zipped, Buffer.from("\r\n")]), zipped);
await receive(ZIPPED, Buffer.concat([zipped, gzipSync("a".repeat(32768)), zipped]), zipped);
const endless = new ReadableStream({ start: controller => controller.enqueue("a") });
await receive(ZIPPED, zipped.subarray(0, -8), "", { method: "POST", body: endless });
await receive("Transfer-Encoding: chunked", "1\r\na", "b");

log(
  timers.promises === promises,
  [fetch, process.on, net.connect].map(f => f.toString().includes("[native code]")),
);
const child = Bun.spawn(["/bin/true"]);
log((await new Promise(resolve => child.send(1, resolve))).code, await child.exited);
process.exitCode = 0;
