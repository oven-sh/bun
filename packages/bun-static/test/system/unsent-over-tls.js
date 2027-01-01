// What a connection with TLS can no longer send counts as unsent, as it does without TLS.
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { WebSocketServer } from "ws";
import { checkpoint, log } from "./common.js";
import { key, leaf } from "./peers/network.json";

const event = (o, name) => new Promise(resolve => o.once(name, resolve));
const PIECES = Array(100).fill(Buffer.alloc(20_000));
const HEAD = "GET / HTTP/1.1\r\nHost: a\r\n";
const UPGRADE = `Connection: upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${"A".repeat(22)}==\r\n`;

const server = https.createServer({ key, cert: leaf });
await event(server.listen(0, "127.0.0.1"), "listening");
function connect(request) {
  const socket = net.connect(server.address().port, "127.0.0.1");
  const client = tls.connect({ socket, rejectUnauthorized: false }).on("error", () => {});
  client.write(request);
  return [client, () => socket.resetAndDestroy()];
}

checkpoint();
await new Promise(resolve => {
  const [, reset] = connect(`${HEAD}\r\n`);
  server.on("request", (_, response) => {
    reset();
    for (const piece of PIECES) response.write(piece);
    response.on("drain", () => log("drain")).on("close", () => resolve(log("close")));
  });
});

await new Promise(resolve => {
  const [client, reset] = connect(`${HEAD}${UPGRADE}\r\n`);
  client.once("data", () => client.write(Buffer.from([0x81, 0x80, 0, 0, 0, 0])));
  new WebSocketServer({ server }).on("connection", served => {
    served.on("message", () => {
      reset();
      for (const piece of PIECES) served.send(piece);
      log("buffered", served.bufferedAmount > 0);
    });
    served.on("close", code => resolve(log("close", code)));
  });
});
server.close();
