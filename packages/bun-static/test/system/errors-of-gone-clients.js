// How the streams of a server of HTTP/2 end if their client goes while its input is being read.
import { readSync } from "node:fs";
import http2 from "node:http2";
import net from "node:net";
import { PassThrough } from "node:stream";
import tls from "node:tls";
import { checkpoint, log } from "./common.js";
import { key, leaf } from "./peers/network.json";

const event = (o, name) => new Promise(resolve => o.once(name, resolve));
const ignore = () => {};
const frame = (type, flags, id, ...payload) => [0, 0, payload.length, type, flags, 0, 0, 0, id, ...payload];
const FRAMES = {
  get: frame(1, 5, 1, 0x82, 0x86, 0x84, 1, 1, 97),
  post: frame(1, 4, 1, 0x83, 0x86, 0x84, 1, 1, 97),
  end: frame(0, 1, 1, 97, 98),
  settings: frame(4, 0, 0),
  ping: frame(6, 0, 0, ...Buffer.alloc(8)),
  pong: frame(6, 1, 0, ...Buffer.alloc(8)),
  zero: frame(8, 0, 0, 0, 0, 0, 0),
};
/** With wide windows. */
const PREFACE = Buffer.from([
  ...Buffer.from("PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n"),
  ...frame(4, 0, 0, 0, 4, 1, 0, 0, 0),
  ...frame(8, 0, 0, 1, 0, 0, 0),
  ...frame(4, 1, 0),
]);

/** The handler also gets the ways for the client to go. Returns what it does, once the stream and the session have closed. */
async function serve(input, handler, isSecure) {
  const server = isSecure ? http2.createSecureServer({ key, cert: leaf }) : http2.createServer();
  await event(server.listen(0, "127.0.0.1"), "listening");
  const socket = net.connect(server.address().port, "127.0.0.1").setNoDelay().on("error", ignore);
  const client = isSecure ? tls.connect({ socket, ALPNProtocols: ["h2"], rejectUnauthorized: false }) : socket;
  const [session] = await Promise.all([event(server, "session"), event(client.on("error", ignore), "data")]);
  (client.write(PREFACE), await event(client, "data"), await new Promise(setImmediate));
  const ways = {
    reset: () => socket.resetAndDestroy(),
    close() {
      // With unread input, that would be a reset too.
      try {
        readSync(socket._handle.fd, Buffer.alloc(1000));
      } catch {}
      socket.destroy();
    },
  };
  let result;
  session.on("stream", stream => {
    result = Promise.all([handler(stream.on("error", ignore), ways), event(stream, "close")]);
  });
  client.write(Buffer.from(input.split(" ").flatMap(name => FRAMES[name])));
  await event(session, "close");
  (server.close(), socket.destroy());
  return (await result)[0];
}

checkpoint();
// The answers behind the request find the client gone, however many there have been before it.
for (const before of ["", "ping ", "ping settings ", "settings ping ping ping "])
  for (const way of ["reset", "close"])
    for (const last of ["pong", "zero"]) {
      const input = `${before}get ping ${way === "close" ? "settings " : ""}${last}`;
      const errors = [];
      await serve(input, (stream, ways) => (stream.on("error", error => errors.push(error.code)), ways[way]()));
      log(way, input, errors);
    }

/** Whether the stream has had an error that only the program's listeners have heard. */
async function isLeftToProgram(input, handler, isSecure) {
  let result = false;
  function onError() {
    // This one, and that of serve().
    result = this.listenerCount("error") === 2;
  }
  await serve(input, (stream, ways) => void handler(stream.on("error", onError), ways), isSecure);
  return result;
}
const USES = {
  "waits": ignore,
  "reads": stream => stream.resume(),
  "is piped to": stream => new PassThrough().pipe(stream),
  "echoes": stream => stream.pipe(stream),
};
for (const isSecure of [false, true])
  for (const last of ["pong", "zero", "end zero"])
    for (const [manner, use] of Object.entries(USES)) {
      const handler = (stream, ways) => (use(stream), ways.reset());
      log(isSecure, last, manner, await isLeftToProgram(`post ping ${last}`, handler, isSecure));
    }
// The program's own errors are its to handle.
log(await isLeftToProgram("post", stream => (stream.session.close(), stream.destroy(new Error("own")))));
log(await isLeftToProgram("post", stream => stream.session.destroy(new Error("own"))));
