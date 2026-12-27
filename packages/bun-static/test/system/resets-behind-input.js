// A server reads a request that has a reset behind it, and its answer finds that.
import http2 from "node:http2";
import net from "node:net";
import tls from "node:tls";
import { log } from "./common.js";
import { key, leaf } from "./peers/network.json";

const event = (o, name) => new Promise(resolve => o.once(name, resolve));
const frame = (type, flags, id, ...payload) => [0, 0, payload.length, type, flags, 0, 0, 0, id, ...payload];
const REQUEST = Buffer.from([
  ...Buffer.from("PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n"),
  ...frame(4, 0, 0),
  ...frame(1, 5, 1, 0x82, 0x86, 0x84, 1, 9, ...Buffer.from("localhost")),
]);
async function connect(server, isSecure) {
  await event(server.listen(0, "127.0.0.1"), "listening");
  const socket = net.connect(server.address().port, "127.0.0.1").setNoDelay();
  const client = isSecure ? tls.connect({ socket, ALPNProtocols: ["h2"], rejectUnauthorized: false }) : socket;
  for (const layer of [socket, client]) layer.on("error", () => {});
  await event(client, isSecure ? "secureConnect" : "connect");
  return [client, () => socket.resetAndDestroy()];
}
function follow(emitter, title, seen, ...names) {
  for (const name of names) emitter.on(name, error => seen.push(`${title} ${error?.code ?? name}`));
  return event(emitter, "close");
}

for (const allowHalfOpen of [false, true])
  for (const kind of ["at once", "in the handler", "over TLS"]) {
    const [isSecure, seen] = [kind === "over TLS", []];
    const server = http2[isSecure ? "createSecureServer" : "createServer"]({ allowHalfOpen, key, cert: leaf });
    const closed = new Promise(resolve =>
      server.on("session", session => resolve(follow(session, "session", seen, "error", "close"))),
    );
    server.on("stream", stream => {
      follow(stream, "stream", seen, "error", "aborted", "finish", "close");
      if (kind === "in the handler") reset();
      const answer = () => stream.destroyed || (stream.respond(), stream.end("answer"));
      isSecure ? setImmediate(answer) : answer();
    });
    const [client, reset] = await connect(server, isSecure);
    client.write(REQUEST);
    if (kind !== "in the handler") reset();
    await closed;
    await new Promise(resolve => server.close(resolve));
    log(allowHalfOpen, kind, seen);
  }

{
  // The write fails before the input seems to end.
  const [server, seen] = [tls.createServer({ key, cert: leaf }), []];
  const [served, [client, reset]] = await Promise.all([event(server, "secureConnection"), connect(server, true)]);
  served.write("greeting");
  await event(client, "data");
  served.on("data", () => served.write("answer"));
  await new Promise(setImmediate);
  (client.write("request"), reset());
  await follow(served, "socket", seen, "error", "end", "close");
  (server.close(), log(seen));
}
