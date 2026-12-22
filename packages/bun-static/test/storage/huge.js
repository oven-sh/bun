// More bytes than a static buffer can have.
import fs from "node:fs";
import { promisify } from "node:util";
import zlib from "node:zlib";

const SIZE = 2 ** 29 + 6;
const [half, whole, text] = [Buffer.alloc(SIZE / 2, "a"), Buffer.alloc(SIZE, "b"), "é".repeat(SIZE / 2)];
const streamOf = chunk => new ReadableStream({ start: c => (c.enqueue(chunk), c.close()) });
function toSink(chunk) {
  const sink = Bun.file("file").writer();
  return [sink.write(chunk), sink.end()];
}
function toDescriptor(write, data) {
  const fd = fs.openSync("file", "w");
  return [write(fd, data), fs.closeSync(fd)];
}
const BODIES = { bytes: () => whole, text: () => text, blob: () => new Blob([half, half], { type: "a/b" }) };
using server = Bun.serve({
  port: 0,
  maxRequestBodySize: 2 * SIZE,
  idleTimeout: 0,
  async fetch(request) {
    if (request.method === "POST") return new Response(`${await Bun.write("file", await request.blob())}`);
    return new Response(BODIES[new URL(request.url).pathname.slice(1)]());
  },
});
const WRITES = {
  bytes: () => Bun.write("file", whole),
  text: () => Bun.write("file", text),
  halves: () => Bun.write("file", [half, half]),
  blobOfHalves: () => Bun.write("file", new Blob([half, half])),
  list: () => Bun.write("file", [whole]),
  blob: () => Bun.write("file", new Blob([whole])),
  response: () => Bun.write("file", new Response(whole)),
  responseOfText: () => Bun.write("file", new Response(text)),
  async form() {
    const head = '--x\r\nContent-Disposition: form-data; name="a"; filename="a"\r\n\r\n';
    const body = new Blob([head, half, half, "\r\n--x--\r\n"]);
    const form = await new Response(body, {
      headers: { "content-type": "multipart/form-data; boundary=x" },
    }).formData();
    return [form instanceof FormData, await Bun.write("file", form.get("a"))];
  },
  stream: () => Bun.write("file", streamOf(whole)),
  streamOfText: () => Bun.write("file", streamOf(text)),
  sink: () => toSink(whole),
  sinkOfText: () => toSink(text),
  writeFile: () => fs.writeFileSync("file", whole),
  writeFileOfText: () => fs.promises.writeFile("file", text),
  write: () => toDescriptor(fs.writeSync, whole),
  writev: () => toDescriptor(fs.writevSync, [half, half]),
};
for (const [name, body] of Object.entries(BODIES)) {
  WRITES[`upload of ${name}`] = async () => (await fetch(server.url, { method: "POST", body: body() })).text();
  WRITES[`download of ${name}`] = async () => {
    const [head, response] = [await fetch(server.url + name, { method: "HEAD" }), await fetch(server.url + name)];
    const types = [head, response].map(({ headers }) => headers.get("content-type"));
    return [head.headers.get("content-length"), ...types, await Bun.write("file", await response.blob())].join();
  };
}
for (const [name, write] of Object.entries(WRITES)) {
  try {
    console.log(
      name,
      await write(),
      fs.statSync("file").size,
      await Bun.file("file")
        .slice(SIZE - 2)
        .text(),
    );
  } catch (error) {
    console.log(name, error.stack);
  }
  fs.rmSync("file", { force: true });
  Bun.gc(true);
}

// Neither of these starts over when it is read again.
Bun.spawnSync(["mkfifo", "fifo"]);
fs.writeFileSync("file", whole);
const SOURCES = [() => (Bun.spawn(["sh", "-c", "cat file > fifo"]), "fifo"), () => fs.openSync("file")];
for (const read of [fs.readFileSync, promisify(fs.readFile), file => Bun.file(file).bytes()])
  for (const source of SOURCES) (console.log(whole.equals(await read(source()))), Bun.gc(true));

const descriptors = () =>
  fs
    .readdirSync("/proc/self/fd")
    .filter(fd => fs.statSync("/proc/self/fd/" + fd, { throwIfNoEntry: false })?.size === SIZE).length;
const [before, controller] = [descriptors(), new AbortController()];
const aborted = fs.promises.readFile(SOURCES[0](), { signal: controller.signal });
setTimeout(() => controller.abort(), 10);
console.log(await aborted.catch(error => error.name), descriptors() - before);
Bun.spawnSync(["mkfifo", "temporary"]);
Bun.spawn(["sh", "-c", "exec > temporary; rm temporary; cat file"]);
console.log(whole.equals(await Bun.file("temporary").bytes()));
Bun.gc(true);

console.log(zlib.zstdDecompressSync(zlib.zstdCompressSync(whole)).equals(whole));
console.log(zlib.gunzipSync(await promisify(zlib.gzip)(whole, { level: 1 })).equals(whole));
console.log(+Bun.spawnSync(["wc", "-c"], { stdin: whole }).stdout, zlib.crc32(text));

// These may fail, but neither take the bytes for none nor end the process.
try {
  console.log(!zlib.deflateSync("bbbb", { dictionary: whole }).equals(zlib.deflateSync("bbbb")));
} catch (error) {
  console.log(error.message === "Out of memory");
}
const { promise, resolve } = Promise.withResolvers();
using peer = Bun.serve({
  port: 0,
  fetch: (request, server) => void server.upgrade(request),
  websocket: {
    maxPayloadLength: 2 * SIZE,
    message: (_, data) => resolve(data.length === SIZE),
    close: () => resolve(true),
  },
});
const socket = new WebSocket(peer.url.href.replace("http", "ws"));
socket.onopen = () => socket.send(whole);
console.log(await promise);
socket.terminate();
