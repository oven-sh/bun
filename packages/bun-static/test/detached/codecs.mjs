// A transfer only copies a buffer that is being compressed or expanded.
import { deserialize, serialize } from "bun:jsc";
import { randomBytes } from "node:crypto";
import { promisify } from "node:util";
import zlib from "node:zlib";

const same = x => x;
function outputOf(stream, chunks = []) {
  stream.on("data", chunk => chunks.push(chunk));
  return new Promise(resolve => stream.on("end", () => resolve(Buffer.concat(chunks))));
}
const CODECS = {
  zstd: [same, Bun.zstdCompress, Bun.zstdDecompressSync],
  unzstd: [Bun.zstdCompressSync, Bun.zstdDecompress, same],
  zstdOfNode: [same, promisify(zlib.zstdCompress), zlib.zstdDecompressSync],
  gunzip: [zlib.gzipSync, promisify(zlib.gunzip), same],
  gzipStream: [same, view => outputOf(zlib.createGzip().end(view)), zlib.gunzipSync],
  gunzipStream: [zlib.gzipSync, view => outputOf(zlib.createGunzip().end(view)), same],
};
for (const data of [Buffer.alloc(1000, 1), Buffer.alloc(1e5, 1), randomBytes(1e5), Buffer.alloc(12 << 20, 1)])
  for (const [name, [before, convert, after]] of Object.entries(CODECS)) {
    const input = before(data);
    const view = new Uint8Array(input.length);
    view.set(input);
    const detaches = () => view.buffer.detached || (view.buffer.transfer(), view.buffer.detached);
    const output = convert(view);
    console.log(data.length, name, detaches(), data.equals(after(await output)), detaches());
  }

// The engine makes these views. The call has a copy of their bytes.
for (const [name, [before, convert, after]] of Object.entries(CODECS)) {
  const data = Buffer.alloc(12 << 20, 1);
  const view = deserialize(serialize(new Uint8Array(before(data))));
  const output = convert(view);
  view.buffer.transfer();
  console.log(name, data.equals(after(await output)));
}
