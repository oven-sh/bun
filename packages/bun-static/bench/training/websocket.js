// The WebSocket client.

import { createServer } from "node:net";
import { chunk, repeat } from "./common.js";

// Bun.serve sends no fragments.
const server = createServer(socket =>
  socket.once("data", head => {
    const key = /key: (\S+)/i.exec(head)[1] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    const fields = `Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${Bun.SHA1.hash(key, "base64")}`;
    const message = "\x01\x01a" + "\x00\x02bc".repeat(6) + "\x80\x7e\x01\x00" + "d".repeat(256);
    socket.end(`HTTP/1.1 101 Switching Protocols\r\n${fields}\r\n\r\n${message.repeat(1000)}`, "latin1");
  }),
);
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
await new Promise(resolve => (new WebSocket(`ws://127.0.0.1:${server.address().port}/`).onclose = resolve));

const { port } = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request, server) => void server.upgrade(request),
  websocket: { message: (socket, data) => void socket.send(data) },
});
await repeat(200, async () => {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/`);
  await new Promise(resolve => (socket.onopen = resolve));
  for (let n = 0; n < 40; n++) {
    let left = 0;
    while (left <= n % 8) socket.send(chunk(n + left++));
    await new Promise(resolve => (socket.onmessage = ({ data }) => --left || resolve(data)));
  }
  await new Promise(resolve => ((socket.onclose = resolve), socket.close()));
});
