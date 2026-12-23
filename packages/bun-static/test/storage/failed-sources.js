// Bun.write leaves its destination alone if its source has failed, even if no reader has come to the failure.

import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import { checkpoint } from "./common.js";

let reply, peer;
const server = net.createServer(socket =>
  socket.on("error", () => {}).once("data", () => (peer = socket).write(reply)),
);
await once(server.listen(0, "127.0.0.1"), "listening");
function download(fields, start = "") {
  reply = Buffer.concat([Buffer.from(`HTTP/1.1 200 OK\r\nConnection: close\r\n${fields}\r\n\r\n`), Buffer.from(start)]);
  return fetch(`http://127.0.0.1:${server.address().port}`);
}
/** What has been sent before this has arrived after it. */
async function catchUp() {
  for (let n = 0; n < 4; n++) await download("Content-Length: 0");
}
const coded = (name, length) => `Content-Encoding: ${name}\r\nContent-Length: ${length}`;
const garbage = socket => socket.write("x".repeat(30));
const FAILURES = {
  end: ["Content-Length: 60", "abc", socket => socket.end()],
  reset: ["Content-Length: 60", "abc", socket => socket.resetAndDestroy()],
  "reset in a pause": ["Content-Length: 6000000", "a".repeat(3e5), socket => socket.resetAndDestroy()],
  chunk: ["Transfer-Encoding: chunked", "3\r\nabc\r\n", socket => socket.write("zz\r\n")],
  gzip: [coded("gzip", 30), "", garbage],
  "start of gzip": [coded("gzip", 300), "", garbage],
  br: [coded("br", 30), "", garbage],
  zstd: [coded("zstd", 30), "", garbage],
};
const released = stream => (stream.getReader().releaseLock(), stream);
const WRAPPERS = {
  response: response => response,
  released: response => released(response.body),
  clone: response => response.clone(),
  branch: response => response.body.tee()[0].tee()[1],
};
async function write(source) {
  fs.writeFileSync("file", "precious");
  const result = await Bun.write("file", source).catch(error => error.code);
  return [result, fs.readFileSync("file", "latin1").slice(-20)];
}

checkpoint();
for (const [name, [fields, start, fail]] of Object.entries(FAILURES))
  for (const [how, wrap] of Object.entries(WRAPPERS)) {
    // A fork reads on, so the connection may not be paused.
    if (start.length > 1e5 && (how === "clone" || how === "branch")) continue;
    const [source, socket] = [wrap(await download(fields, start)), peer];
    (await catchUp(), fail(socket), await catchUp());
    console.log(name, how, ...(await write(source)));
  }
const unreadable = released(Bun.file(fs.openSync("other", "w")).stream());
await catchUp();
console.log(...(await write(unreadable)));

// What has been decoded in the search for a failure is not lost.
for (const count of [10, 1e5]) {
  const bytes = Bun.gzipSync(Array.from({ length: count }, (_, n) => n).join());
  for (const first of [0, 5, bytes.length >> 1, bytes.length])
    for (const [how, wrap] of Object.entries(WRAPPERS)) {
      const [response, socket] = [await download(coded("gzip", bytes.length), bytes.subarray(0, first)), peer];
      await catchUp();
      const written = write(wrap(response));
      socket.write(bytes.subarray(first));
      console.log(count, first, how, ...(await written));
    }
}
process.exit();
