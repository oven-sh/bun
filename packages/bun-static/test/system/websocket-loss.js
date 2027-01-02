// What a broken connection has not sent stays in bufferedAmount.
import { createHash } from "node:crypto";
import { once } from "node:events";
import net from "node:net";
import tls from "node:tls";
import OfPackage from "ws";
import { checkpoint, log } from "./common.js";
import { key, leaf, middle, root } from "./peers/network.json";

let peer, below;
function accept(socket) {
  socket
    .on("error", () => {})
    .once("data", bytes => {
      const text = `${/Key: (.*)/i.exec(bytes)[1]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`;
      const head = "HTTP/1.1 101 OK\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ";
      (peer = socket.pause()).write(`${head}${createHash("sha1").update(text).digest("base64")}\r\n\r\n`);
    });
}
const [MUCH, CHUNK, CLOSE] = [4e6, new Uint8Array(65536), Buffer.from("880203e8", "hex")];
function fill(socket) {
  for (let n = 0; n < 1000 && socket.bufferedAmount < 2 * MUCH; n++) socket.send(CHUNK);
}
async function resetUnseen(socket, last = "") {
  socket.pause();
  await new Promise(resolve => peer.write(last, resolve));
  await once(below.resetAndDestroy(), "close");
}
const ENDINGS = {
  reset: socket => (fill(socket), below.resetAndDestroy()),
  end: socket => (fill(socket), peer.end()),
  close: socket => (fill(socket), peer.end(CLOSE)),
  // Without the count, a loop like that of "fill" would never end.
  unseen: async socket => (await resetUnseen(socket), fill(socket), socket.resume()),
};
for (const server of [net.createServer(accept), tls.createServer({ key, cert: leaf + middle }, accept)]) {
  await once(server.on("connection", socket => (below = socket)).listen(0, "127.0.0.1"), "listening");
  const isSecure = server instanceof tls.Server;
  const url = `${isSecure ? "wss" : "ws"}://localhost:${server.address().port}`;
  for (const Class of [WebSocket, OfPackage])
    for (const [name, end] of Object.entries(ENDINGS)) {
      const socket = new Class(url, { tls: { ca: root }, ca: root });
      const closed = new Promise(resolve => (socket.onclose = resolve));
      await new Promise(resolve => (socket.onopen = resolve));
      await end(socket);
      const { code, wasClean } = await closed;
      log(isSecure, name, code, wasClean, socket.bufferedAmount > (name === "unseen" ? CHUNK.length : MUCH));
      peer.destroy();
    }
  server.close();
  checkpoint();
}
