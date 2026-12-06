// Prints which writes are done when write() returns, while the pool starts no job.
import { holdWorkPool } from "bun:internal-for-testing";
import { once } from "node:events";
import zlib from "node:zlib";

holdWorkPool(true);

const text = Buffer.alloc(1 << 20, "ab");
const bomb = zlib.brotliCompressSync(text, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } });
const chunkSize = 1024;
const isDone = {};
const written = [];
for (const [name, stream, flush, input] of [
  ["short", zlib.createBrotliDecompress({ chunkSize }), 0, zlib.brotliCompressSync("short")],
  ["bomb", zlib.createBrotliDecompress({ chunkSize }), 0, bomb],
  ["brotli", zlib.createBrotliCompress({ chunkSize, dictionary: text }), 2, Buffer.from("a")],
  ["zstd", zlib.createZstdCompress({ chunkSize, dictionary: text }), 2, Buffer.alloc(0)],
]) {
  const out = (stream._outBuffer = Buffer.alloc(chunkSize));
  stream._processChunk(input, flush, () => {});
  isDone[name] = out[0] !== 0;
  written.push(once(stream, "data").then(() => stream.destroy()));
}

holdWorkPool(false);
await Promise.all(written);
console.log(JSON.stringify(isDone));
