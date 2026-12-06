// Prints which writes are done when write() returns, while both threads of the pool (UV_THREADPOOL_SIZE=2) are stuck.
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import zlib from "node:zlib";

const ends = [];
const stuck = [];
for (const pipe of process.argv.slice(2)) {
  if (process.platform === "win32") {
    const server = net.createServer().listen(pipe);
    await once(server, "listening");
    stuck.push(fs.promises.readFile(pipe));
    const [socket] = await once(server, "connection");
    ends.push(() => (socket.end(), server.close()));
  } else {
    // More than fits. On macOS a read() that starts as the last writer closes never returns.
    stuck.push(fs.promises.writeFile(pipe, Buffer.alloc(2 << 20)).catch(() => {}));
    // Returns once the other end is open.
    const fd = fs.openSync(pipe, "r");
    ends.push(() => fs.closeSync(fd));
  }
}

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

for (const close of ends) close();
await Promise.all([...stuck, ...written]);
console.log(JSON.stringify(isDone));
