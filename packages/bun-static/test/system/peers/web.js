// Servers for web-fetch.js. "/raw?<JSON>" sends the listed pieces, and any other path the request itself.
import { connect, createServer } from "node:net";
import { createServer as createSecureServer } from "node:tls";
import zlib from "node:zlib";
import { tls } from "../../../../../test/harness";

const text = Array.from({ length: 2e5 }, (_, n) => n).join();
const CODED = {
  gzip: zlib.gzipSync,
  deflate: zlib.deflateSync,
  raw: zlib.deflateRawSync,
  zstd: zlib.zstdCompressSync,
  br: x => zlib.brotliCompressSync(x, { params: { 1: 1 } }),
  identity: Buffer.from,
};
let [tunnels, onClose] = [[], Promise.resolve()];
async function answer(socket, head, body, uses) {
  const [method, target] = head.split(" ");
  const send = (content, lines = "") =>
    socket.write(
      Buffer.concat([
        Buffer.from(`HTTP/1.1 200 OK\r\n${lines}Content-Length: ${Buffer.byteLength(content)}\r\n\r\n`),
        Buffer.from(method === "HEAD" ? "" : content),
      ]),
    );
  if (method === "CONNECT") {
    if (/^x-refuse/im.test(head)) return socket.end("HTTP/1.1 407 No\r\nProxy-Authenticate: Basic\r\n\r\n");
    tunnels.push(head);
    socket.removeAllListeners("data").write("HTTP/1.1 200 OK\r\n\r\n");
    return socket.pipe(connect(+target.split(":")[1], "127.0.0.1").on("error", () => {})).pipe(socket);
  }
  const [path, query] = target.split("?");
  if (path === "/upgrade") {
    socket.removeAllListeners("data").write(`HTTP/1.1 101 Switching\r\nUpgrade: echo\r\n\r\n${head}`);
    return socket.pipe(socket);
  }
  if (path === "/closed") return send(await onClose);
  if (path === "/fresh") return uses > 1 ? socket.destroy() : send("fresh");
  if (path === "/coded" || path === "/cut")
    return send(
      CODED[query](text).subarray(0, path === "/cut" ? 5000 : undefined),
      `Content-Encoding: ${query === "raw" ? "deflate" : query}\r\n`,
    );
  if (path !== "/raw") {
    const decode = {
      gzip: zlib.gunzipSync,
      deflate: zlib.inflateSync,
      zstd: zlib.zstdDecompressSync,
      br: zlib.brotliDecompressSync,
    }[/^content-encoding: (\w+)/im.exec(head)?.[1]];
    if (decode) [head, body] = [head.replace(/Length: \d+/, ""), `${decode(Buffer.from(body, "latin1"))}`];
    if (/chunked/.test(head)) body = body.replace(/[\da-f]+\r\n(.*)\r\n/g, "$1");
    return send(JSON.stringify([uses, ...tunnels.splice(0), head, body.length, body.slice(0, 40)]));
  }
  onClose = new Promise(resolve => socket.once("close", () => resolve("closed")));
  for (const piece of JSON.parse(decodeURIComponent(query)))
    piece === null ? socket.end() : (socket.write(piece, "latin1"), await Bun.sleep(2));
}
function serve(socket) {
  let [input, uses] = ["", 0];
  socket
    .setMaxListeners(0)
    .setNoDelay()
    .on("error", () => {});
  socket.on("data", bytes => {
    if (!input && bytes[0] === 22) return socket.end("HTTP/1.1 400 Bad\r\n\r\n");
    const end = (input += bytes.toString("latin1")).indexOf("\r\n\r\n");
    const [head, body] = [input.slice(0, end), input.slice(end + 4)];
    const isWhole = /^transfer-encoding/im.test(head)
      ? body.endsWith("0\r\n\r\n")
      : body.length >= (/^content-length: (\d+)/im.exec(head)?.[1] ?? 0);
    if (end >= 0 && isWhole) ((input = ""), answer(socket, head, body, ++uses));
  });
}
const listen = (server, ...where) =>
  new Promise(resolve => server.listen(...where, () => resolve(server.address().port)));
const servers = [
  createServer(serve),
  createServer(serve),
  createSecureServer(tls, serve),
  createSecureServer(tls, serve),
];
const ports = await Promise.all(servers.map(server => listen(server, 0, "127.0.0.1")));
await listen(createServer(serve), "web.sock");
console.log(JSON.stringify({ ports, ca: tls.cert }));
process.stdin.on("end", () => process.exit()).resume();
