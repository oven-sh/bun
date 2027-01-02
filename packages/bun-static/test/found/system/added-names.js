// The network works after something has been added to Object.prototype.

import dgram from "node:dgram";
import http from "node:http";
import http2 from "node:http2";
import https from "node:https";
import net from "node:net";
import { Duplex, PassThrough } from "node:stream";
import tls from "node:tls";
import { WebSocket as Client, WebSocketServer } from "ws";
import { root as ca, key, leaf, middle } from "../../system/peers/network.json";

const NAMES = `0 1 length make get set value ref newListener removeListener secure keylog response
  ERR_STREAM_WRITE_AFTER_END stopWaiting onRecords onLoss onEarlyEnd onEstablished onDestroy finishEvent destroySoon retry
  takeOver end write uncork isHttp`.split(/\s+/);

const [host, identity] = ["127.0.0.1", { key, cert: leaf + middle }];
const portOf = server => new Promise(resolve => server.listen(0, host, () => resolve(server.address().port)));
function textOf(stream) {
  let text = "";
  return new Promise(resolve => stream.on("data", bytes => (text += bytes)).on("end", () => resolve(text)));
}
const answer = async (request, response) => response.end(request.method + (await textOf(request)));
async function exchange(module, options) {
  const port = await portOf(module.createServer(options, answer));
  return textOf(await new Promise(resolve => module.request({ host, port, ca, method: "PUT" }, resolve).end("text")));
}

const USES = {
  http: () => exchange(http, {}),
  https: () => exchange(https, identity),
  async untrusted() {
    const request = https.get({ host, port: await portOf(https.createServer(identity, answer)) });
    return new Promise(resolve => request.on("error", error => resolve(error.code)));
  },
  async upgrade() {
    const server = http.createServer();
    server.on("upgrade", (_, socket, rest) => socket.end(rest));
    const socket = net.connect(await portOf(server), "localhost");
    socket.write("GET / HTTP/1.1\r\nHost: a\r\nConnection: Upgrade\r\nUpgrade: a\r\n\r\ntext");
    return textOf(socket);
  },
  async tlsOverStream() {
    const port = await portOf(tls.createServer(identity, socket => socket.end("text")));
    const raw = net.connect(port, host);
    const socket = new Duplex({ read() {}, write: (bytes, _, done) => raw.write(bytes, () => done()) });
    raw.on("data", bytes => socket.push(bytes)).on("error", () => {});
    return textOf(tls.connect({ socket, ca, servername: "localhost" }));
  },
  async http2() {
    const session = http2.connect(`http://${host}:${await portOf(http2.createServer(answer))}`);
    const text = await textOf(session.request({ ":method": "PUT" }).end("text"));
    return new Promise(resolve => session.close(() => resolve(text)));
  },
  async ws() {
    const server = http.createServer();
    new WebSocketServer({ server }).on("connection", socket => socket.send("text"));
    const socket = new Client(`ws://${host}:${await portOf(server)}`);
    return new Promise(resolve => socket.on("message", resolve));
  },
  async secureWs() {
    const server = https.createServer(identity);
    new WebSocketServer({ server }).on("connection", socket => {
      for (let n = 0; n < 3; n++) socket.send(Buffer.alloc(1 << 22));
      socket.send("text");
    });
    const socket = new Client(`wss://${host}:${await portOf(server)}`, { ca });
    return new Promise(resolve => socket.on("message", (data, isBinary) => isBinary || resolve(data)));
  },
  async secureFetch() {
    const server = tls.createServer(identity, x => x.once("data", () => x.end("HTTP/1.0 200 OK\r\n\r\ntext")));
    return (await fetch(`https://${host}:${await portOf(server)}`, { tls: { ca } })).text();
  },
  async serve() {
    const { url } = Bun.serve({ hostname: host, port: 0, fetch: request => new Response(request.body) });
    return (await fetch(url, { method: "PUT", body: "text" })).text();
  },
  webSocket() {
    const fetch = (request, server) => void server.upgrade(request);
    const { url } = Bun.serve({
      hostname: host,
      port: 0,
      fetch,
      websocket: { open: x => x.send("text"), message() {} },
    });
    return new Promise(resolve => (new WebSocket(url).onmessage = event => resolve(event.data)));
  },
  listen() {
    const { port } = Bun.listen({ hostname: host, port: 0, socket: { open: x => void x.end("text"), data() {} } });
    return new Promise(resolve => Bun.connect({ hostname: host, port, socket: { data: (_, x) => resolve(x) } }));
  },
  datagram() {
    const socket = dgram.createSocket("udp4");
    socket.bind(0, host, () => socket.send("text", socket.address().port, host));
    return new Promise(resolve => socket.on("message", resolve));
  },
  writeAfterEnd() {
    const stream = new PassThrough();
    return new Promise(resolve => stream.on("error", resolve).end().write("text"));
  },
  listeners() {
    const stream = new PassThrough().on("data", () => {});
    return stream.removeAllListeners().listenerCount("data");
  },
};

async function main(name) {
  // A server of TLS listens for that event itself.
  if (name === "newListener")
    for (const title of ["https", "untrusted", "tlsOverStream", "secureWs", "secureFetch"]) delete USES[title];
  Object.prototype[name] = 1;
  for (const [title, use] of Object.entries(USES)) console.log(`${title} ${await use()}`);
  process.exit();
}
process.argv[2] ? main(process.argv[2]) : console.log(NAMES.join());
