// Peers that send or read less than they should, and what a server logs about them.
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { inspect } from "node:util";
import { crc32 } from "node:zlib";
import WebSocket, { WebSocketServer } from "ws";
import { checkpoint, log } from "./common.js";
import { key, leaf, middle, root } from "./peers/network.json";

const [host, cert] = ["127.0.0.1", leaf + middle];
const event = (o, name) => new Promise(resolve => o.once(name, resolve));
const portOf = async server => (await event(server.listen(0, host), "listening"), server.address().port);
async function lengthOf(stream) {
  let length = 0;
  stream.on("data", bytes => (length += bytes.length));
  return (await event(stream, "close"), length);
}

// Streams wait for their own window, for that of the connection, or for both.
for (const initialWindowSize of [0, 700, 1e6]) {
  const server = http2.createServer().on("stream", (stream, { ":path": path }) => {
    stream.on("error", error => log(error.code));
    if (path === "/missing") return stream.respondWithFile("/missing/file");
    (stream.respond(), stream.end(Buffer.alloc(+path.slice(1))));
  });
  const session = http2.connect(`http://${host}:${await portOf(server)}`, { settings: { initialWindowSize } });
  const streams = Array.from({ length: 150 }, (_, n) => session.request({ ":path": `/${2000 + n}` }));
  const lengths = streams.map(lengthOf).toSpliced(100, 20);
  await event(streams.at(-1), "response");
  for (const stream of streams.slice(100, 120)) stream.destroy();
  log(await lengthOf(session.request({ ":path": "/0" })));
  if (!initialWindowSize) (checkpoint(), session.settings({ initialWindowSize: 900 }));
  log(crc32((await Promise.all(lengths)).join()));
  log((await event(session.request({ ":path": "/missing" }), "error")).code);
  (session.close(), await new Promise(resolve => server.close(resolve)));
}

// Small writes keep their order while they wait.
for (const module of [net, tls]) {
  const server = module.createServer({ key, cert });
  const client = module.connect({ host, port: await portOf(server), ca: root, servername: "localhost" });
  const socket = await event(server, module === net ? "connection" : "secureConnection");
  log([server, socket, client].map(x => [typeof JSON.stringify(x), typeof inspect(x), typeof Bun.inspect(x)]));
  (client.destroy(), socket.destroy(), server.close());

  const web = module === net ? http.createServer() : https.createServer({ key, cert });
  const connected = event(new WebSocketServer({ server: web }), "connection");
  const reader = new WebSocket(`ws${module === net ? "" : "s"}://localhost:${await portOf(web)}`, { ca: root });
  const [sender] = await Promise.all([connected, event(reader, "open")]);
  let [sum, count] = [0, 0];
  reader.on("message", bytes => ((sum = crc32(bytes, sum)), count++));
  sender.send(Buffer.alloc(8e6));
  for (let n = 0; n < 3000; n++) sender.send(n % 1300 ? `${n}` : Buffer.alloc(600, n));
  (checkpoint(), sender.close(), await event(reader, "close"));
  (log(sum, count), web.close());
}

for (const module of [tls, https])
  for (const junk of ["GET / HTTP/1.1\r\n\r\n", "\x16\x03\x01\x02\x00\x01", "\x15\x03\x03\x00\x02\x02\x28"]) {
    const server = module.createServer({ key, cert });
    server.on("tlsClientError", (error, socket) => log(error.code, socket.remoteAddress));
    const client = net.connect(await portOf(server), host).on("error", () => {});
    (client.end(junk, "latin1").resume(), await event(server, "tlsClientError"));
    await new Promise(resolve => server.close(resolve));
  }

{
  const storage = new AsyncLocalStorage();
  fs.writeFileSync("key.pem", key);
  const server = tls.createServer({ key: Bun.file(fs.openSync("key.pem")), cert, passphrase: "a\0b" }, socket => {
    storage.enterWith("of the listener");
    socket.on("data", () => (log(storage.getStore()), socket.end()));
  });
  const options = { host, port: await portOf(server), ca: root, servername: "localhost" };
  await event(tls.connect(options).end("text").resume(), "close");
  (server.close(), fs.rmSync("key.pem"));
  console.log(tls.createSecureContext(), inspect(tls.createSecureContext()));
  const late = Object.assign(tls.createServer({ key, cert }), { requestCert: true, _requestCert: true });
  log((await event(late.listen(0, host), "error")).message);
  const web = Object.assign(https.createServer({ key, cert }), { requestCert: true, _requestCert: true });
  (await portOf(web), web.close());
}
// An end in the middle of the handshake stops it, but not one that comes with its outcome.
for (const isEarly of [true, false]) {
  function ALPNCallback() {
    return (isEarly && this.end(), "a");
  }
  const server = tls.createServer({ key, cert, ALPNCallback });
  const client = tls.connect({ host, port: await portOf(server), rejectUnauthorized: false, ALPNProtocols: ["a"] });
  client.on("secureConnect", () => client.end()).on("error", error => log(error.code));
  await Promise.all([event(server, isEarly ? "tlsClientError" : "secureConnection"), event(client.resume(), "close")]);
  server.close();
}
{
  const server = new WebSocketServer({ host, port: 0 }).on("connection", (_, request) => request.socket.destroy());
  await event(server, "listening");
  log(await event(new WebSocket(`ws://${host}:${server.address().port}`), "close"));
  server.close();
}
{
  const server = net.createServer();
  const client = tls.connect({ host, port: await portOf(server), rejectUnauthorized: false, allowHalfOpen: true });
  const socket = await event(server, "connection");
  new tls.TLSSocket(socket, { isServer: true, key, cert }).on("error", () => {}).write("text");
  await event(
    client.on("error", error => log(error.code)),
    "data",
  );
  (client.end(), socket.resetAndDestroy());
  (log(await event(client, "close")), server.close());
}
for (const name of ["a b", "a..b", "127.0.0.1:80"])
  log((await event(http.createServer().listen(0, name), "error")).message);

// Nothing on Object.prototype turns the check of a certificate off.
const server = https.createServer({ key, cert }, (_, response) => response.end());
const port = await portOf(server);
Object.defineProperty(Object.prototype, "rejectUnauthorized", { value: false, writable: true, configurable: true });
log(await fetch(`https://localhost:${port}`, { tls: {} }).catch(error => error.code));
log((await event(new WebSocket(`wss://localhost:${port}`), "error")).code);
server.close();
