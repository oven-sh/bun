// A server of the given kind, whose clients may be silent for so many milliseconds once it has grown to 360 MB.
import { readFileSync } from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import net from "node:net";
import { peak } from "./peak.mjs";

const [kind, timeout, hostname] = [process.argv[2], +process.argv[3], "127.0.0.1"];
const kept = [];
const megabytes = count => new Uint8Array(count << 20).fill(1);
const size = () => parseInt(readFileSync("/proc/" + process.pid + "/status", "utf8").split("RssAnon:")[1]) >> 10;
let port = 0;

async function answer(path, startTimeout) {
  const [, name, value] = path.split("/");
  if (name === "fill") {
    while (size() < +value) kept.push(megabytes(1));
    if (+value >= 360 && timeout) await startTimeout();
  }
  if (name === "within") return peak() <= +value ? "ok" : "no";
  if (name !== "nest" || !+value) return "ok";
  const bytes = megabytes(4);
  const inner = await (await fetch("http://" + hostname + ":" + port + "/nest/" + (value - 1))).text();
  return bytes.at(-1) ? inner : "wrong";
}
const reply = async (socket, head, startTimeout) =>
  socket.write("HTTP/1.1 200 OK\r\n\r\n" + (await answer(String(head).split(" ")[1], startTimeout)));
const listen = server => server.listen(0, hostname, () => console.log((port = server.address().port)));

if (kind === "serve") {
  const fetch = async request => (await request.bytes(), new Response(await answer(new URL(request.url).pathname)));
  console.log((port = Bun.serve({ port, hostname, idleTimeout: 100, fetch }).port));
} else if (kind === "listen") {
  const data = (socket, head) => void reply(socket, head, () => (socket.timeout(1), Bun.sleep(1000 - timeout)));
  console.log(Bun.listen({ port, hostname, socket: { data, timeout: socket => void socket.end() } }).port);
} else if (kind === "net") {
  const accept = socket =>
    socket.on("data", head => reply(socket, head, () => socket.setTimeout(timeout, () => socket.destroy())));
  listen(net.createServer(accept));
} else if (kind === "http2") {
  const respond = async ({ url, stream: { session } }, response) =>
    response.end(await answer(url, () => session.setTimeout(timeout / 2, () => session.destroy())));
  // If it filled the memory during the read, the pause would begin before the next request.
  listen(http2.createServer((request, response) => setImmediate(respond, request, response)));
} else {
  const options = { keepAliveTimeout: 0, keepAliveTimeoutBuffer: 0, connectionsCheckingInterval: 20 };
  const server = http.createServer(options, async (request, response) => {
    await request.toArray();
    response.end(await answer(request.url, () => (server[kind] = timeout)));
  });
  listen(server);
}
