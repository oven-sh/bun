// A server reads a request that has a reset behind it, and its answer finds that.
import http2 from "node:http2";
import net from "node:net";
import { Writable, pipeline } from "node:stream";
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
  return [client, () => socket.resetAndDestroy(), () => socket.destroy()];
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

for (const [kind, input] of Object.entries({
  "only a ping": [...REQUEST.subarray(0, 33), ...frame(6, 0, 0, ...Buffer.alloc(8))],
  "a bad frame": [...REQUEST, ...frame(8, 0, 0, 0, 0, 0, 0)],
  "a bad frame over TLS": [...REQUEST, ...frame(8, 0, 0, 0, 0, 0, 0)],
})) {
  const [isSecure, seen] = [kind.endsWith("TLS"), []];
  const server = http2[isSecure ? "createSecureServer" : "createServer"]({ allowHalfOpen: true, key, cert: leaf });
  const closed = new Promise(resolve =>
    server.on("session", session => resolve(follow(session, "session", seen, "error", "close"))),
  );
  server.on("stream", stream => {
    follow(stream, `stream ${stream.id}`, seen, "error", "close");
  });
  const [client, reset] = await connect(server, isSecure);
  (client.write(Buffer.from(input)), reset());
  await Promise.race([closed, new Promise(resolve => setTimeout(resolve, 5000).unref())]);
  (server.close(), log(kind, seen));
}

const [PING, WINDOW] = [frame(6, 0, 0, ...Buffer.alloc(8)), frame(8, 0, 0, 1, 0, 0, 0)];
const POST = frame(1, 4, 1, 0x83, 0x86, 0x84, 1, 1, 97);
for (const [kind, input] of Object.entries({
  "frames without events": [...frame(4, 0, 0), ...POST, ...WINDOW, ...WINDOW],
  "half a body": [...PING, ...POST, ...frame(0, 0, 1, 97), ...frame(8, 0, 0, 0, 0, 0, 0)],
  "late trailers": [...REQUEST.subarray(33), ...PING],
})) {
  const [hasTrailers, seen, ends] = [kind === "late trailers", [], []];
  const server = http2[hasTrailers ? "createSecureServer" : "createServer"]({ allowHalfOpen: true, key, cert: leaf });
  server.on("stream", stream => {
    follow(stream, "stream", seen, "error", "close");
    if (kind !== "frames without events") stream.resume();
    stream.on("wantTrailers", () =>
      ends.push(
        new Promise(resolve => setTimeout(resolve, 25))
          .then(() => stream.sendTrailers({ a: "b" }))
          .catch(error => seen.push(error.code)),
      ),
    );
    stream.respond({}, { waitForTrailers: hasTrailers });
    stream.end(kind === "frames without events" ? Buffer.alloc(3e6) : "answer");
  });
  const [session, [client, reset, leave]] = await Promise.all([event(server, "session"), connect(server, hasTrailers)]);
  const closed = follow(session, "session", seen, "error", "close");
  // The windows are wide, and the settings have been exchanged.
  client.write(
    Buffer.from([...REQUEST.subarray(0, 24), ...frame(4, 0, 0, 0, 4, 1, 0, 0, 0), ...WINDOW, ...frame(4, 1, 0)]),
  );
  let size = 0;
  await new Promise(resolve => client.on("data", bytes => (size += bytes.length) >= 18 && setImmediate(resolve)));
  client.write(Buffer.from(input));
  kind === "frames without events" ? leave() : reset();
  await Promise.race([closed, new Promise(resolve => setTimeout(resolve, 5000).unref())]);
  await Promise.all(ends);
  (server.close(), log(kind, seen));
}

{
  // A complete body is on its way to a slow sink.
  const [server, { promise, resolve }] = [http2.createSecureServer({ key, cert: leaf }), Promise.withResolvers()];
  server.on("stream", stream => {
    pipeline(stream, new Writable({ highWaterMark: 1, write: (_, __, done) => setImmediate(done) }), resolve);
    (client.write(Buffer.from(PING)), reset());
  });
  const [client, reset] = await connect(server, true);
  await event(client, "data");
  await new Promise(setImmediate);
  const body = [...frame(0, 0, 1, 97), ...frame(0, 0, 1, 97), ...frame(0, 1, 1, 97)];
  const afterGoAway = [...frame(7, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0), ...frame(1, 5, 3, 0x82, 0x86, 0x84, 1, 1, 97)];
  client.write(
    Buffer.from([...REQUEST.subarray(0, 33), ...WINDOW, ...frame(4, 0, 0), ...POST, ...body, ...afterGoAway]),
  );
  setTimeout(resolve, 5000).unref();
  (log((await promise)?.code), server.close());
}

{
  // Half a body has no end, also if the listener of its error comes late.
  const [server, seen] = [http2.createServer(), []];
  server.on("stream", stream => {
    follow(stream.resume(), "stream", seen, "end", "close");
    stream.session.on("error", () => follow(stream, "stream", seen, "error"));
    (stream.respond(), stream.end("answer"));
  });
  const [session, [client, reset]] = await Promise.all([event(server, "session"), connect(server)]);
  const closed = follow(session, "session", seen, "error");
  client.write(Buffer.from([...REQUEST.subarray(0, 33), ...frame(4, 1, 0)]));
  let size = 0;
  await new Promise(resolve => client.on("data", bytes => (size += bytes.length) >= 18 && setImmediate(resolve)));
  (client.write(Buffer.from([...PING, ...POST, ...frame(0, 0, 1, 97), ...frame(8, 0, 0, 0, 0, 0, 0)])), reset());
  await closed;
  (server.close(), log("late listener", seen));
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
