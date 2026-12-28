// A connection of HTTP/2 is reset in the middle of a body, and a send may be the first to find that.
import http2 from "node:http2";
import net from "node:net";
import { Writable, pipeline } from "node:stream";
import tls from "node:tls";
import { log } from "./common.js";
import { key, leaf } from "./peers/network.json";

const event = (o, name) => new Promise(resolve => o.once(name, resolve));
const ignore = () => {};
const frame = (type, flags, id, ...payload) => [0, 0, payload.length, type, flags, 0, 0, 0, id, ...payload];
const [SETTINGS, PING] = [frame(4, 0, 0), frame(6, 0, 0, ...Buffer.alloc(8))];
const PREFACE = Buffer.from([...Buffer.from("PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n"), ...SETTINGS]);
const CLIENT = { host: "127.0.0.1", ALPNProtocols: ["h2"], rejectUnauthorized: false };
const data = (id, flags) => frame(0, flags, id, 97);

// The response has ended. A reset behind a GOAWAY is no error, and a request without a listener keeps its end.
for (const goaway of [frame(7, 0, 0, ...Buffer.alloc(8)), []]) {
  const server = http2.createServer().on("sessionError", ignore);
  await event(server.listen(0, "127.0.0.1"), "listening");
  const client = net.connect(server.address().port, "127.0.0.1").setNoDelay().on("error", ignore);
  client.write(Buffer.from([...PREFACE, ...frame(1, 4, 1, 0x83, 0x86, 0x84, 1, 1, 97), ...data(1, 0)]));
  const stream = await event(server, "stream");
  if (goaway.length) stream.on("error", error => log(error.code));
  stream.resume().on("end", () => log("end", stream.rstCode));
  await event(stream.end("answer"), "finish");
  (client.write(Buffer.from([...PING, ...goaway])), client.resetAndDestroy());
  await event(stream, "close");
  server.close();
}

// The response ends while the server is still reading what has arrived of the request.
const server = http2.createSecureServer({ allowHalfOpen: true, key, cert: leaf }).on("sessionError", ignore);
server.on("stream", stream => {
  const slow = new Writable({ highWaterMark: 1, write: (_, __, done) => void setImmediate(done) });
  pipeline(stream, slow, error => error || log("stored"));
  stream.respondWithFile(process.execPath, {}, { length: 500_000, onError: ignore });
});
await event(server.listen(0, "127.0.0.1"), "listening");
for (let n = 0; n < 5; n++) {
  const socket = net.connect(server.address().port, "127.0.0.1").setNoDelay().on("error", ignore);
  const client = tls.connect({ ...CLIENT, socket }).on("error", ignore);
  const [session] = await Promise.all([event(server, "session"), event(client, "data")]);
  (client.write(PREFACE), await event(client, "data"));
  const body = [...data(1, 0), ...data(1, 0), ...data(1, 0)];
  client.write(Buffer.from([...frame(1, 4, 1, 0x83, 0x87, 0x84, 1, 1, 97), ...body, ...PING]));
  socket.resetAndDestroy();
  await Promise.all([event(session, "stream"), event(session, "close")]);
}
server.close();
