import { once } from "node:events";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { pipeline } from "node:stream";
import { createWebSocketStream, WebSocket, WebSocketServer } from "ws";
import { checkpoint, log } from "./common.js";
import { key, leaf, middle, root } from "./peers/network.json";

const event = (o, name) => new Promise(resolve => o.once(name, (...values) => resolve(values)));
const shown = x =>
  Buffer.isBuffer(x)
    ? `${x.length}: ${x.subarray(0, 9)}`
    : x instanceof Error
      ? [x.code, x.message.replace(/:\d+/, "")]
      : x;
const next = async (o, name) => log(name, (await event(o, name)).map(shown));
const LONG = "long text é ".repeat(300_000);

for (const [scheme, server, perMessageDeflate] of [
  ["ws", http.createServer(), false],
  ["wss", https.createServer({ key, cert: leaf + middle }), { threshold: 0 }],
]) {
  const verifyClient = ({ req }, done) => setImmediate(done, req.url !== "/refused", 403, "Not you");
  const sockets = new WebSocketServer({ server, perMessageDeflate, verifyClient, maxPayload: 5e6 });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const url = `${scheme}://127.0.0.1:${server.address().port}`;
  async function pair(options) {
    const client = new WebSocket(`${url}/a?b`, ["one", "two"], { ca: root, headers: { Name: "value" }, ...options });
    const [[served, request]] = await Promise.all([once(sockets, "connection"), once(client, "open")]);
    log(
      request.url,
      request.headers.name,
      [client, served].map(s => [s.protocol, s.extensions, s.readyState]),
    );
    return [client, served];
  }
  const ends = await pair();
  if (!perMessageDeflate) checkpoint();
  for (const [from, to] of [ends, ends.toReversed()]) {
    for (const data of [
      "",
      "text €",
      5,
      Buffer.from("bytes"),
      new Uint16Array([97]),
      new ArrayBuffer(1),
      new Blob(["blob"]),
      LONG,
    ])
      (from.send(data), await next(to, "message"));
    (from.send("in ", { fin: false }), from.send("parts"), await next(to, "message"));
    log(await Promise.all([new Promise(resolve => from.send("sent", resolve)), next(to, "message")]));
    (from.ping("there?"), await Promise.all([next(to, "ping"), next(from, "pong")]));
    (to.pause(), from.send("paused"), setTimeout(() => to.resume(), 5), await next(to, "message"));
  }
  ends[0].close(4000, "enough");
  log((await Promise.all(ends.map(end => event(end, "close")))).flat().map(shown), sockets.clients.size);

  for (const misuse of [
    client => client.terminate(),
    (_, served) => served.terminate(),
    (_, served) => served.close(),
    client => client.send(Buffer.from([255]), { binary: false }),
    (_, served) => served.send(Buffer.from([255]), { binary: false }),
    (_, served) => served.send("x".repeat(101)),
  ]) {
    const [ends, errors] = [await pair({ maxPayload: 100 }), []];
    ends.forEach((end, n) => end.on("error", error => (errors[n] = shown(error))));
    misuse(...ends);
    log((await Promise.all(ends.map(end => event(end, "close")))).flat().map(shown), errors);
  }

  const [ours, theirs] = (await pair()).map(end => createWebSocketStream(end));
  (theirs.pipe(theirs), ours.write("through streams"), await next(ours, "data"));
  await once(ours.end(), "close");

  const proxy = http.createServer().on("connect", (request, socket) => {
    log(request.headers["proxy-authorization"]);
    if (!request.headers["proxy-authorization"]) return socket.end("HTTP/1.1 407 Who\r\n\r\n");
    const target = net.connect(server.address().port, "127.0.0.1", () => socket.write("HTTP/1.1 200 OK\r\n\r\n"));
    pipeline(socket, target, socket, () => {});
  });
  await once(proxy.listen(0, "127.0.0.1"), "listening");
  const place = `127.0.0.1:${proxy.address().port}`;
  const [near, far] = await pair({ proxy: `http://name:word@${place}` });
  (near.send("through a proxy"), await next(far, "message"), far.close(), await next(near, "close"));
  await next(new WebSocket(url, { proxy: `http://${place}` }), "error");
  await once(proxy.close(), "close");
  const [failure] = await event(new WebSocket(url, { proxy: `http://${place}` }), "error");
  log(failure.message === `connect ECONNREFUSED ${place}`);

  await next(new WebSocket(`${url}/refused`, { ca: root }), "error");
  const [, refusal] = await event(new WebSocket(`${url}/refused`, { ca: root }), "unexpected-response");
  log(refusal.statusCode, `${await refusal.toArray()}`);
  if (perMessageDeflate) await next(new WebSocket(url), "error");
  else
    for (const frame of ["8100", "c18000000000", "838000000000", "098000000000", "808000000000", "88820000000003e7"]) {
      const socket = net.connect(server.address().port, "127.0.0.1");
      const fields = "Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13";
      socket.write(`GET / HTTP/1.1\r\nHost: a\r\n${fields}\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`);
      const [served] = await once(sockets, "connection");
      (socket.write(frame, "hex"), await next(served, "error"));
      log(Buffer.concat(await socket.toArray()).toString("latin1"));
    }
  (sockets.close(), await once(server.close(), "close"));
  await next(new WebSocket(url), "error");
}
