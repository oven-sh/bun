// A server of node:http takes the same path through Bun's module as in plain Bun, which a program can see.
import http from "node:http";
import net from "node:net";
import { checkpoint, log } from "./common.js";

const event = (o, name) => new Promise(resolve => o.once(name, resolve));
const heard = [];
process.exitCode = 1;
process.on("uncaughtException", error => heard.push(error.code ?? error.name));
const head = (path, more = "") => `POST ${path} HTTP/1.1\r\nHost: h\r\n${more}\r\n`;
const [CLOSE, CHUNKED] = ["Connection: close\r\n", "Transfer-Encoding: chunked\r\n"];
const LAST = head("/last", CLOSE);

async function scene(name, input, listener, options = {}) {
  const server = http.createServer(options, (request, response) =>
    request.url === "/last" ? response.end("last") : listener(request, response, client),
  );
  server.on("upgrade", (_, socket, rest) => socket.end(`upgraded ${rest}`));
  await event(server.listen(0, "127.0.0.1"), "listening");
  const client = net.connect(server.address().port, "127.0.0.1").setEncoding("latin1");
  let output = "";
  client.on("data", text => (output += text)).write(input, "latin1");
  await event(client, "close");
  server.close();
  log(
    name,
    output.replace(/Date: .*\r\n/g, "").replace(/x{99,}/g, all => all.length),
    heard.splice(0),
  );
}

await scene("immediates come before the answer", head("/", CLOSE), (_, response, client) => {
  client.once("data", () => heard.push("answer"));
  (response.end(), setImmediate(() => heard.push("immediate")));
});
checkpoint();

const echo = (request, response) => request.pipe(response);
for (const line of ["GET  / HTTP/1.1", " GET / HTTP/1.1", "GET / RTSP/1.0", "GET /\xc3\xa9 HTTP/1.0"])
  await scene(line, `${line}\r\nHost: h\r\n${CLOSE}\r\n`, (request, response) => response.end(request.url));
await scene("two lengths", `${head("/", CHUNKED + "Content-Length: 5\r\n")}0\r\n\r\n${LAST}`, echo);
await scene("padding", head("/", `A:${" ".repeat(9000)}b\r\n${CLOSE}`), echo, { maxHeaderSize: 1024 });
await scene("trailers", `${head("/", CHUNKED)}1\r\na\r\n0\r\nT: 1\r\n\r\n${LAST}`, (request, response) =>
  echo(
    request.on("end", () => response.addTrailers(request.trailers)),
    response,
  ),
);
await scene("out of order", head("/20") + head("/1") + LAST, (request, response) => {
  const bytes = Buffer.alloc(3 << 20, "x");
  response.writeContinue();
  setTimeout(() => (response.write("é"), response.end(bytes)), +request.url.slice(1));
});
await scene("upgrade", `${head("/")}${head("/", "Connection: upgrade\r\nUpgrade: raw\r\n")}rest`, (_, response) =>
  response.end(),
);

for (const [name, respond] of Object.entries({
  accessors(request, response) {
    for (const key of ["statusCode", "sendDate", "finished"]) {
      let value = response[key];
      Object.defineProperty(response, key, { get: () => (heard.push(key), value), set: x => void (value = x) });
    }
    response.end("a");
  },
  "a line feed in disguise"(request, response) {
    let reads = 0;
    response.setHeader("A", { toString: () => (reads++ ? "\u010d\u010aB: 1" : "a") }).end();
  },
  "a late strict length"(request, response) {
    response.setHeader("Content-Length", 2).write("a");
    Object.assign(response, { strictContentLength: true }).end("b");
  },
  "no socket": (request, response) => Object.assign(response, { socket: null }).end("a"),
  "a late framing": (request, response) => (
    response.write("a"),
    Object.assign(response, { chunkedEncoding: false }).end("b")
  ),
  "until the end": (request, response) => (
    response.removeHeader("Transfer-Encoding"),
    response.write("a"),
    response.end()
  ),
  destroyed: (request, response) => setImmediate(() => (response.write("a"), response.destroy())),
}))
  await scene(name, head("/", CLOSE), respond);

// The second response moves the timeout on.
await scene(
  "kept alive",
  head("/first"),
  (request, response, client) => {
    response.end(request.url);
    if (request.url === "/first") setTimeout(() => client.write(head("/second")), 5);
  },
  { keepAliveTimeout: 500, keepAliveTimeoutBuffer: 0 },
);
process.exitCode = 0;
