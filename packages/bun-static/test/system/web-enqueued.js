// A stream of bytes detaches the buffer of a chunk. That must not touch other chunks, or what they have come from.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import { Readable } from "node:stream";
import zlib from "node:zlib";
import { checkpoint, log } from "./common.js";

const text = Array.from({ length: 100_000 }, (_, n) => n).join();
fs.writeFileSync("file", text);
async function pass(name, chunks, waits) {
  let controller;
  const stream = new ReadableStream({ type: "bytes", start: c => void (controller = c) });
  const left = new Set();
  for await (const chunk of waits ? await Array.fromAsync(chunks) : chunks) {
    const other = chunk.subarray(1);
    controller.enqueue(chunk);
    left.add(`${[chunk.length, other.length, chunk.buffer.detached]}`);
  }
  controller.close();
  log(name, ...left, Bun.hash.crc32(await new Response(stream).bytes()));
}

using server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    if (server.upgrade(request)) return;
    if (request.body) await pass("request", request.body, request.url.endsWith("true"));
    return new Response(ReadableStream.from(text.match(/.{1,5000}/g)));
  },
  websocket: { open: socket => [1, 2, 3].forEach(n => socket.send(Buffer.alloc(300, n))), message() {} },
});
const raw = net.createServer(socket => socket.end(text));
await once(raw.listen(0, "127.0.0.1"), "listening");
function messages() {
  const [socket, all] = [new WebSocket(server.url), []];
  return new Promise(
    resolve => (socket.onmessage = ({ data }) => all.push(data) === 3 && resolve(all, socket.close())),
  );
}
const blob = new Blob([text]);
const twice = f => async () => [await f(), await f()];
const sources = {
  array: twice(() => new Uint8Array(300).fill(1).subarray(3, 200)),
  words: twice(() => new Uint32Array([1, 2, 3])),
  encoded: twice(() => new TextEncoder().encode("text")),
  buffer: twice(() => Buffer.from("text")),
  unsafe: twice(() => Buffer.allocUnsafe(300).fill(2)),
  joined: twice(() => Buffer.concat([Buffer.from("text")])),
  digest: twice(() => crypto.hash("sha1", "", "buffer")),
  read: twice(() => fs.readFileSync("file")),
  bytes: twice(() => blob.bytes()),
  blob: () => blob.stream(),
  body: () => new Response(Buffer.from(text)).body,
  file: () => Bun.file("file").stream(),
  fileOfNode: () => fs.createReadStream("file"),
  converted: () => Readable.toWeb(Readable.from([zlib.gzipSync(text)]).pipe(zlib.createGunzip())),
  encoder: () => ReadableStream.from(["a", "b"]).pipeThrough(new TextEncoderStream()),
  codec: () => blob.stream().pipeThrough(new CompressionStream("gzip")).pipeThrough(new DecompressionStream("gzip")),
  response: async waits => (await fetch(server.url + waits, { method: "POST", body: text })).body,
  child: () => Bun.spawn(["cat", "file"]).stdout,
  childOfNode: () => spawn("cat", ["file"]).stdout,
  socket: () => net.connect(raw.address().port, "127.0.0.1"),
  message: async () => (await once(http.get(server.url), "response"))[0],
  messages,
};
for (const waits of [false, true]) {
  for (const name in sources) await pass(name, await sources[name](waits), waits);
  checkpoint();
}
raw.close();

// Many buffers whose views are old, or have been added between two of the calls.
const views = Array.from({ length: 2e5 }, () => new Uint8Array(8)).map(view => [view, view.subarray(1)]);
let wrong = 0;
new ReadableStream({
  type: "bytes",
  start: controller =>
    views.forEach((own, n) => {
      views[n + 50]?.push(views[n + 50][0].subarray(7));
      if (own.some(view => !view.length)) wrong++;
      controller.enqueue(own[n % 2]);
      if (own.some(view => view.length)) wrong++;
    }),
});
log(wrong);

// The views that were made last do not stay for the next call.
const refs = Array.from({ length: 16 }, () => new WeakRef(new Uint8Array(new ArrayBuffer(8))));
for (let n = 0; n < 3; n++) (await new Promise(setImmediate), Bun.gc(true));
log(refs.filter(ref => ref.deref()).length < 8);
