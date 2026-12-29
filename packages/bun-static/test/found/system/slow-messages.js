// The socket of a server of "ws" does not time out while a long message is leaving, unless its peer stops reading.

import { once } from "node:events";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { WebSocketServer } from "ws";
import { checkpoint } from "../../system/common.js";
import { key, leaf as cert } from "../../system/peers/network.json";

const [TIMEOUT, DURATION, PAUSE, SIZE] = [2000, 4000, 100, 2 ** 24];
const UPGRADE = `GET / HTTP/1.1\r\nHost: a\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${"A".repeat(22)}==\r\n\r\n`;
async function send(isSecure, reads) {
  const server = isSecure ? https.createServer({ key, cert }) : http.createServer();
  // The kernel keeps less for a Unix socket than for TCP.
  const path = `\0slow-messages-${process.pid}-${isSecure}-${reads}`;
  await once(server.listen(path), "listening");
  const peer = (isSecure ? tls : net).connect({ path, rejectUnauthorized: false });
  peer.write(UPGRADE);
  const [ws, { socket }] = await once(new WebSocketServer({ server }), "connection");
  const [events, end] = [new Set(), performance.now() + DURATION];
  let count = 0;
  peer.on("data", bytes => {
    if (performance.now() > end || (count += bytes.length) < 2 ** 17) return;
    count = 0;
    setTimeout(() => peer.resume(), reads ? PAUSE : DURATION);
    peer.pause();
  });
  socket.setTimeout(TIMEOUT).on("timeout", () => events.add("timeout"));
  ws.send(Buffer.alloc(SIZE), () => events.add("sent"));
  await once(socket, "drain");
  return [isSecure, reads, ...events, ws.bufferedAmount].join(" ");
}
checkpoint();
const all = [false, true].flatMap(isSecure => [true, false].map(reads => send(isSecure, reads)));
console.log((await Promise.all(all)).join("\n"));
process.exit();
