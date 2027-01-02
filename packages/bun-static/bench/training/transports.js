// Requests and answers over node:tls, node:dgram and Bun.listen.

import dgram from "node:dgram";
import { once } from "node:events";
import tls from "node:tls";

const hostname = "127.0.0.1";
async function overTLS() {
  const [psk, options] = [Buffer.alloc(32, 1), { ciphers: "PSK-AES128-CBC-SHA", maxVersion: "TLSv1.2" }];
  const server = tls.createServer({ ...options, pskCallback: () => psk }, socket => socket.pipe(socket));
  await once(server.listen(0, hostname), "listening");
  const ofClient = { ...options, pskCallback: () => ({ psk, identity: "a" }), checkServerIdentity() {} };
  for (let round = 0; round < 150; round++) {
    const client = tls.connect(server.address().port, hostname, ofClient);
    for (let n = 0; n < 20; n++) (client.write(`line ${n}\n`), await once(client, "data"));
    await once(client.end(), "close");
  }
  server.close();
}
async function overUDP() {
  const [server, client] = [dgram.createSocket("udp4"), dgram.createSocket("udp4")];
  server.on("message", (bytes, from) => server.send(bytes, from.port, from.address));
  await once(server.bind(0, hostname), "listening");
  const { port } = server.address();
  for (let n = 0; n < 3000; n++) (client.send(`count:${n}|c`, port, hostname), await once(client, "message"));
  (client.close(), server.close());
}
async function overTCP() {
  const server = Bun.listen({ hostname, port: 0, socket: { data: (socket, bytes) => void socket.write(bytes) } });
  const ask = socket => void (socket.data++ < 4000 ? socket.write("PING\r\n") : socket.end());
  const socket = { open: ask, data: ask, close: () => server.stop() };
  await Bun.connect({ hostname, port: server.port, data: 0, socket });
}
await overTLS();
await overUDP();
await overTCP();
