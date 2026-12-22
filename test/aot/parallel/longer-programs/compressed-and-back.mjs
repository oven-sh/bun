// A program that runs for a while: packed and unpacked in four ways.
import zlib from "node:zlib";
import { promisify } from "node:util";
const text = Array.from({ length: 4000 }, (_, i) => `entry ${i % 50} of ${"lorem ipsum ".repeat(i % 4)}`).join("\n");
for (const [name, pack, unpack] of [
  ["gzip", zlib.gzipSync, zlib.gunzipSync],
  ["deflate", zlib.deflateSync, zlib.inflateSync],
  ["raw", zlib.deflateRawSync, zlib.inflateRawSync],
  [
    "brotli",
    b => zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }),
    zlib.brotliDecompressSync,
  ],
]) {
  const packed = pack(Buffer.from(text));
  console.log(name, unpack(packed).toString() === text, packed.length < text.length / 4);
}
let sum = 0;
for (let i = 0; i < 400; i++) {
  const part = text.slice(i * 50, i * 50 + 2000);
  const packed = zlib.gzipSync(part, { level: i % 9 });
  sum += zlib.gunzipSync(packed).length + (zlib.crc32(part) % 7);
}
console.log(sum);
const gunzip = promisify(zlib.gunzip);
console.log(
  (await Promise.all(Array.from({ length: 50 }, (_, i) => gunzip(Bun.gzipSync(Buffer.from("x".repeat(i))))))).reduce(
    (s, b) => s + b.length,
    0,
  ),
);
await gunzip(Buffer.from("not packed")).catch(e => console.log(e.code));
const stream = new Response(
  new Blob([text]).stream().pipeThrough(new CompressionStream("gzip")).pipeThrough(new DecompressionStream("gzip")),
);
console.log((await stream.text()).length === text.length);
