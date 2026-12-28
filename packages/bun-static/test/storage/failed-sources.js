// Bun.write leaves its destination alone if its source has failed, even if no reader has come to the failure.

import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import tls from "node:tls";
import { key, leaf } from "../system/peers/network.json";
import { checkpoint } from "./common.js";

let reply, peer;
const answer = socket => socket.on("error", () => {}).once("data", () => (peer = socket).write(reply));
const servers = { http: net.createServer(answer), https: tls.createServer({ key, cert: leaf }, answer) };
for (const server of Object.values(servers)) await once(server.listen(0, "127.0.0.1"), "listening");
function download(fields, start = "", { protocol = "http", signal } = {}) {
  reply = Buffer.concat([Buffer.from(`HTTP/1.1 200 OK\r\nConnection: close\r\n${fields}\r\n\r\n`), Buffer.from(start)]);
  return fetch(`${protocol}://127.0.0.1:${servers[protocol].address().port}`, {
    signal,
    tls: { rejectUnauthorized: false },
  });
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
async function write(source, file = "file") {
  fs.writeFileSync(file, "precious");
  const result = await Bun.write(file, source).catch(error => error.code);
  return [result, fs.readFileSync(file, "latin1").slice(-20)];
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

// A download that is cut behind enough for a pause first gives all of that.
const long = Bun.gzipSync("a".repeat(2e6) + "end").subarray(0, -8);
for (const [fields, start] of [
  [coded("gzip", long.length + 8), long],
  ["Content-Length: 6000000", "a".repeat(2 ** 18)],
])
  for (const use of [write, read])
    for (const protocol in servers) {
      const [response, socket] = [await download(fields, start, { protocol }), peer];
      (await catchUp(), socket.end(), await catchUp());
      console.log("cut in a pause", protocol, ...(await use(response)));
    }
// A clone reads on, and finds the cut.
const short = Bun.gzipSync("a".repeat(3e5)).subarray(0, -8);
for (const protocol in servers) {
  const [response, socket] = [await download(coded("gzip", short.length + 8), short, { protocol }), peer];
  (await catchUp(), socket.end(), await catchUp());
  const clone = response.clone();
  await catchUp();
  console.log("cut before a clone", protocol, ...(await write(response)), await clone.text().catch(e => e.code));
}
async function read({ body }) {
  let size = 0;
  try {
    for await (const chunk of body) size += chunk.length;
  } catch (error) {
    return [error.code, size];
  }
}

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

// An abort comes too late for a body that has arrived, whether or not the loop has read it.
const gzipped = bytes => [coded("gzip", bytes.length), bytes];
const BODIES = {
  length: ["Content-Length: 30000", "a".repeat(3e4)],
  chunks: ["Transfer-Encoding: chunked", "3\r\nabc\r\n0\r\n\r\n"],
  gzip: gzipped(Bun.gzipSync("a".repeat(3e5))),
  part: ["Content-Length: 30001", "a".repeat(3e4)],
  "some chunks": ["Transfer-Encoding: chunked", "3\r\nabc\r\n"],
  "large gzip": gzipped(Bun.gzipSync("a".repeat(2e7))),
};
const moved = response =>
  process.env.ENGINE_AT ? (0, eval)(`/* bun:jsc ${process.pid} */ x => x`)(response) : response;
const cases = [];
for (const [name, [fields, body]] of Object.entries(BODIES))
  for (const [how, wrap] of Object.entries({ ...WRAPPERS, moved, new: response => new Response(response.body) })) {
    const controller = new AbortController();
    const source = wrap(await download(fields, "", controller));
    cases.push({ file: `${name} ${how}`, body, controller, source, socket: peer });
  }
for (const { socket, body } of cases) socket.setNoDelay().write(body);
Bun.sleepSync(500);
const results = cases.map(async ({ file, controller, source }) => {
  const written = write(source, file);
  controller.abort();
  const [result, end] = await written;
  return `abort ${file} ${result === DOMException.ABORT_ERR || [result, end]}`;
});
console.log((await Promise.all(results)).join("\n"));
process.exit();
