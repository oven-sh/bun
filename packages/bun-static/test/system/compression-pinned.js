// A transfer in the engine only copies a buffer that an unfinished call has.
import fs from "node:fs";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { log, needEngine } from "./common.js";

needEngine();
const transfer = new Function("view", "/* bun:jsc */ return view.buffer.transfer().byteLength");
const cross = new Function("x", "/* bun:jsc */ return x");
const makers = [
  () => Buffer.alloc(64),
  () => cross(Buffer.alloc(64)),
  new Function("/* bun:jsc */ return Buffer.alloc(64)"),
];
for (const make of makers) {
  const [stream, out] = [zlib.createBrotliCompress({ chunkSize: 64 }), make()];
  stream._outBuffer = out;
  const written = new Promise(resolve => stream._processChunk(Buffer.from("text"), 2, resolve));
  log(transfer(out), out.length);
  await written;
  log(`${zlib.brotliDecompressSync(stream.read())}`, transfer(out), out.length);
}
const codecs = [
  [promisify(zlib.gzip), zlib.gunzipSync],
  [async input => zlib.createGzip().end(input).toArray().then(Buffer.concat), zlib.gunzipSync],
  [Bun.zstdCompress, zlib.zstdDecompressSync],
];
const resizable = () => Buffer.from(new ArrayBuffer(64, { maxByteLength: 128 }));
for (const [compress, expand] of codecs) {
  for (const make of makers) {
    const input = make().fill("a");
    const packed = compress(input);
    log(transfer(input), input.length, `${expand(await packed)}`, transfer(input), input.length);
  }
  log(
    await compress(resizable()).then(
      packed => expand(packed).length,
      error => error.code,
    ),
  );
}
const fd = fs.openSync("/dev/zero");
for (const make of makers) {
  const out = make().fill(1);
  const read = new Promise(resolve => fs.read(fd, out, resolve));
  log(transfer(out), out.length, await read, out[0], transfer(out), out.length);
}
