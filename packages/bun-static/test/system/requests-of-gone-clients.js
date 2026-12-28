// Which requests a server of HTTP/2 still gets from a client that has gone. That depends on when a write of it finds out.
import http2 from "node:http2";
import net from "node:net";
import { checkpoint, log } from "./common.js";

const event = (o, name) => new Promise(resolve => o.once(name, resolve));
const ignore = () => {};
const frame = (type, flags, id, ...payload) => [0, 0, payload.length, type, flags, 0, 0, 0, id, ...payload];
const head = (id, flags, method) => frame(1, flags, id, method, 0x86, 0x84, 1, 1, 97);
const get = id => head(id, 5, 0x82);
const post = id => [...head(id, 4, 0x83), ...frame(0, 1, id, 97, 98)];
const [PING, WINDOW] = [frame(6, 0, 0, ...Buffer.alloc(8)), frame(8, 0, 0, 1, 0, 0, 0)];
const PREFACE = [...Buffer.from("PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n")];
const NARROW = [...PREFACE, ...frame(4, 0, 0)];
const WIDE = [...PREFACE, ...frame(4, 0, 0, 0, 4, 1, 0, 0, 0), ...WINDOW];

/** What the server has answered, and what the client sends as it goes. */
const INPUTS = {
  "first flight": [[], [...NARROW, ...get(1), ...get(3), ...get(5)]],
  "first flight with windows": [[], [...WIDE, ...get(1), ...post(3)]],
  "requests": [NARROW, [...get(1), ...get(3), ...get(5), ...get(7)]],
  "bodies": [WIDE, [...get(1), ...head(3, 4, 0x83), ...get(5), ...frame(0, 1, 3), ...post(7)]],
  "a ping": [WIDE, [...PING, ...get(1), ...get(3), ...get(5)]],
  "a window": [WIDE, [...get(1), ...WINDOW, ...get(3), ...WINDOW, ...get(5)]],
};
const ANSWERS = {
  "at once": stream => (stream.respond(), stream.end("answer")),
  "without a body": stream => stream.respond({}, { endStream: true }),
  "in a tick": stream => process.nextTick(() => stream.closed || (stream.respond(), stream.end("answer"))),
  "in steps": async stream => {
    stream.respond();
    for (let n = 0; n < 3; n++) await new Promise(process.nextTick);
    stream.closed || stream.end("answer");
  },
  "several frames": stream => (stream.respond(), stream.end(Buffer.alloc(30_000))),
  "several batches": stream => (stream.respond(), stream.end(Buffer.alloc(300_000))),
  "behind a flush": stream => {
    (stream.respond(), stream.session.settings({}));
    stream.end(Buffer.alloc(30_000));
  },
};

async function leaveAfter(server, leave, [before, last], answer, reads) {
  const client = net.connect(server.address().port, "127.0.0.1").setNoDelay().on("error", ignore);
  const [session] = await Promise.all([event(server, "session"), event(client, "data")]);
  if (before.length) (client.write(Buffer.from(before)), await event(client, "data"));
  const seen = [];
  session.on("stream", stream => {
    seen.push(stream.id);
    if (reads) stream.on("data", bytes => seen.push(`${bytes}`));
    answer(stream.on("error", ignore));
  });
  (client.write(Buffer.from(last)), client[leave]());
  await event(session, "close");
  return seen.join();
}

checkpoint();
for (const allowHalfOpen of [false, true]) {
  const server = http2.createServer({ allowHalfOpen }).on("sessionError", ignore);
  await event(server.listen(0, "127.0.0.1"), "listening");
  for (const leave of ["resetAndDestroy", "destroy"])
    for (const [kind, input] of Object.entries(INPUTS))
      for (const [manner, answer] of Object.entries(ANSWERS))
        log(allowHalfOpen, leave, kind, manner, await leaveAfter(server, leave, input, answer, true));
  // The close waits for the end of the second frame.
  log(allowHalfOpen, await leaveAfter(server, "resetAndDestroy", INPUTS.requests, ANSWERS["without a body"]));
  // The session closes, though no callback follows the write.
  const upload = [WIDE, [...PING, ...head(1, 4, 0x83), ...WINDOW, ...WINDOW]];
  log(allowHalfOpen, await leaveAfter(server, "destroy", upload, ANSWERS["several batches"]));
  server.close();
}
