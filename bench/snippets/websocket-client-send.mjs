// The cost of `WebSocket.prototype.send(string)` on a client: the text becomes UTF-8 in the frame and is masked.
// The peer is a TCP socket that answers the upgrade and then only counts bytes, so its work stays out of the numbers.
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { bench, group, run } from "../runner.mjs";

const BATCH = 16;

// After the upgrade: an unmasked text frame "k" for every `expected` bytes that arrive.
let expected = Infinity;
const done = Buffer.from([0x81, 0x01, 0x6b]);
const sink = createServer(socket => {
  let head = "";
  let received = 0;
  socket.on("data", chunk => {
    if (head !== null) {
      head += chunk.toString("latin1");
      const end = head.indexOf("\r\n\r\n");
      if (end === -1) return;
      const key = /sec-websocket-key: *([^\r\n]+)/i.exec(head)[1];
      const accept = createHash("sha1")
        .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
        .digest("base64");
      socket.write(
        `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
      );
      chunk = Buffer.from(head.slice(end + 4), "latin1");
      head = null;
    }
    received += chunk.length;
    while (received >= expected) {
      received -= expected;
      socket.write(done);
    }
  });
});
await once(sink.listen(0, "127.0.0.1"), "listening");

const ws = new WebSocket(`ws://127.0.0.1:${sink.address().port}/`);
await once(ws, "open");

const frameSize = payload => (payload < 126 ? 2 : payload < 65536 ? 4 : 10) + 4 + payload;

const kinds = {
  "ascii": length => Buffer.alloc(length, "abcdefg").toString("latin1"),
  "latin1": length => Buffer.alloc(length, "\xe9abcdefg", "latin1").toString("latin1"),
  "utf16": length => Buffer.alloc(length * 2, "\u2603abcdefg", "utf16le").toString("utf16le"),
};

for (const length of [16, 125, 1024, 4096, 65536]) {
  group(`${length} code units x ${BATCH}`, () => {
    for (const [kind, make] of Object.entries(kinds)) {
      const text = make(length);
      const batchBytes = BATCH * frameSize(Buffer.byteLength(text));
      bench(kind, async () => {
        expected = batchBytes;
        const { promise, resolve } = Promise.withResolvers();
        ws.onmessage = resolve;
        for (let i = 0; i < BATCH; i++) ws.send(text);
        await promise;
      });
    }
  });
}

await run();
ws.close();
sink.close();
