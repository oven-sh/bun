// Each of these would leave a connection of node:http waiting, or send other bytes.
import http from "node:http";
import net from "node:net";
import { checkpoint, log } from "./common.js";

const event = (o, name) => new Promise(resolve => o.once(name, resolve));
const heard = [];
// The listener would hide an error of the top level.
process.exitCode = 1;
process.on("uncaughtException", error => heard.push(error.code ?? error.message));
function fail() {
  throw new Error("thrown");
}
const head = (more = "", path = "/") => `POST ${path} HTTP/1.1\r\nHost: h\r\n${more}\r\n`;
const [LAST, UPGRADE] = [head("Connection: close\r\n", "/last"), "Connection: upgrade\r\nUpgrade: raw\r\n"];
const [MUCH, CHUNKED] = [Buffer.alloc(8 << 20), "Transfer-Encoding: chunked\r\n"];

/** Ends once the server has no connection. The client does not close by itself. */
async function scene(name, first, listener, options) {
  const marks = [];
  const server = http.createServer({ keepAliveTimeout: 0, ...options });
  for (const kind of ["request", "upgrade"])
    server.on(kind, (request, out) => (request.url === "/last" ? out.end("<last>") : listener(request, out, client)));
  await event(server.listen(0, "127.0.0.1"), "listening");
  const client = net.connect({ port: server.address().port, host: "127.0.0.1", allowHalfOpen: true });
  const isOver = Promise.race([event(client, "end"), event(client, "close")]);
  client.on("error", () => {}).on("data", bytes => marks.push(bytes));
  client.write(first);
  await new Promise(resolve => server.once("connection", socket => socket.once("close", resolve)));
  await isOver;
  await event(server.close(), "close");
  client.destroy();
  log(name, Buffer.concat(marks).toString("latin1").match(/<\w+>/g), heard.splice(0).sort());
}

const encode = text => new TextEncoder().encode(text);
for (const [name, respond] of Object.entries({
  reused(response) {
    const bytes = Buffer.alloc(3);
    for (const text of ["<a>", "<b>"]) response.write(bytes.fill(text));
    response.end(bytes.fill("<c>"));
  },
  transferred(response) {
    const [first, second] = [encode("<a>"), encode("<b>")];
    (response.write(first), first.buffer.transfer());
    (response.write(MUCH), response.end(second), second.buffer.transfer());
  },
  proxy: response => new Proxy(response, {}).end("<a>"),
  heir: response => Object.create(response).end("<a>"),
  callback: response => (response.write("<a>", fail), response.end()),
  finish: response => response.prependListener("finish", fail).end("<a>"),
  removed: response => response.end("<a>").removeAllListeners(),
  refused(response, client) {
    try {
      Object.assign(response, { writeHead: fail }).end("<no>");
    } catch {
      delete response.writeHead;
      response.setHeader("Transfer-Encoding", "chunked");
      (response.write("<a>"), client.once("data", () => response.end()));
    }
  },
}))
  await scene(name, head(), (_, response, client) => {
    client.once("data", () => client.write(LAST));
    respond(response, client);
  });
await scene("readable", head(CHUNKED), (request, response, client) => {
  setImmediate(() => client.write("0\r\n\r\n"));
  client.once("data", () => client.write(LAST));
  request.once("readable", () => (response.end("<a>"), fail()));
});
await scene("undecided", head(UPGRADE), fail, { shouldUpgradeCallback: fail });

checkpoint();
await scene("tunnel", head(UPGRADE), (_, tunnel, client) => (tunnel.write(MUCH), client.resetAndDestroy()));
for (const [name, leave] of Object.entries({
  end: client => client.end(),
  reset: client => client.resetAndDestroy(),
  malformed: client => client.write("?\r\n"),
}))
  for (const reads of [false, true])
    await scene(name, head(UPGRADE + CHUNKED), (request, _, client) => {
      if (reads) request.resume().on("end", () => heard.push("end"));
      leave(client);
    });
await scene("once", head(UPGRADE + CHUNKED), (request, tunnel, client) => {
  request.socket.server.removeAllListeners("upgrade");
  (tunnel.pipe(tunnel), client.end("0\r\n\r\n<echo>"));
});

const upload = head(`Content-Length: ${MUCH.length}\r\n`);
await scene("unread", upload, ({ socket }, _, client) => (socket.end("<no>"), client.end(MUCH)));
await scene("paused", upload, ({ socket }, _, client) => {
  socket.once("pause", () => socket.end("<no>"));
  client.end(MUCH);
});
await scene("read", upload, (request, _, client) => {
  let size = 0;
  request.on("data", bytes => (size += bytes.length)).on("end", () => heard.push(size));
  request.once("data", () => request.socket.end("<no>"));
  client.end(MUCH);
});
await scene("queued", head() + head("", "/second"), (request, response, client) =>
  request.url === "/" ? response.end(MUCH) : (request.socket.end(), client.once("end", () => client.end())),
);
process.exitCode = 0;
