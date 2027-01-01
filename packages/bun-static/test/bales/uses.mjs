// uses.mjs <directory> [<name>]: gives a buffer to something after a pause, in which stress makes bales of it. Without a name, it lists them.
import { Database } from "bun:sqlite";
import { spawn, spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import { once } from "node:events";
import * as fs from "node:fs";
import * as net from "node:net";
import { promisify } from "node:util";
import * as zlib from "node:zlib";

const [directory, name] = process.argv.slice(2);
const path = directory + "/" + process.pid;
const pattern = (size, first) => Buffer.alloc(size).map((_, n) => 97 + ((first + (n >> 9) + (n % 3)) % 26));
const pause = () => new Promise(resolve => setTimeout(resolve, 2));
const fileWith = bytes => (fs.writeFileSync(path, bytes), fs.openSync(path, "r+"));
const source = () => fileWith(pattern(250_000, 7));
const written = async write => [await write(fileWith("")), Bun.hash(fs.readFileSync(path))];
const hashOfAll = async stream => {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Bun.hash(Buffer.concat(chunks));
};
async function served(respond, body) {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: respond });
  const response = await fetch("http://127.0.0.1:" + server.port, { method: "POST", body });
  const hash = Bun.hash(await response.bytes());
  return (server.stop(true), hash);
}
// (module (memory (export "memory") 8) (func (export "load") (param i32) (result i32) local.get 0 i32.load))
const MODULE = "AGFzbQEAAAABBgFgAX8BfwMCAQAFAwEACAcRAgZtZW1vcnkCAARsb2FkAAAKCQEHACAAKAIACw==";

const USES = {
  element: bytes => bytes[140_000]++,
  across: bytes => Array.from({ length: 70 }, (_, n) => bytes.readUInt32LE(4096 * n + 4094)).join(),
  fill: bytes => bytes.fill(1, 5000, 200_000).length,
  copyWithin: bytes => bytes.copyWithin(3, 150_000).length,
  sort: bytes => bytes.sort()[0],
  text: bytes => Bun.hash(bytes.toString()),
  transfer: async bytes => {
    const [length, other] = [bytes.buffer.transfer(0).byteLength, pattern(300_000, 1)];
    return (Bun.gc(true), await pause(), length + Bun.hash.crc32(new Uint8Array(other.buffer.transfer(400_000))));
  },
  readSync: bytes => fs.readSync(source(), bytes, 9, 200_000, null),
  readSyncAt: bytes => fs.readSync(source(), new Uint32Array(bytes.buffer, 8192), { position: 5 }),
  readvSync: bytes => fs.readvSync(source(), [bytes.subarray(200_000), bytes.subarray(1, 9)]),
  read: bytes => new Promise(resolve => fs.read(source(), bytes, 9, 200_000, 3, (error, n) => resolve(error ?? n))),
  slowRead: async bytes => {
    spawnSync("mkfifo", [path]);
    const fd = fs.openSync(path, "r+");
    const count = new Promise(resolve => fs.read(fd, bytes, 9, 200_000, null, (error, n) => resolve(error ?? n)));
    for (let n = 0; n < 5; n++) await pause();
    return (fs.writeSync(fd, "late"), count);
  },
  writeSync: bytes => written(fd => fs.writeSync(fd, bytes, 9, 200_000)),
  writevSync: bytes => written(fd => fs.writevSync(fd, [bytes.subarray(200_000), bytes.subarray(1, 9)])),
  write: bytes => written(fd => new Promise(resolve => fs.write(fd, bytes, (error, n) => resolve(error ?? n)))),
  writeFileSync: bytes => written(() => fs.writeFileSync(path, bytes)),
  appendFileSync: bytes => written(() => fs.appendFileSync(path, new DataView(bytes.buffer))),
  writeFile: bytes => written(() => fs.promises.writeFile(path, bytes)),
  writeStream: bytes => written(() => once(fs.createWriteStream(path).end(bytes), "close")),
  bunWrite: bytes => written(() => Bun.write(path, bytes.buffer)),
  stdout: bytes => new Promise(resolve => process.stdout.write(bytes.subarray(130_000, 150_000), () => resolve())),
  spawnSync: bytes => Bun.hash(spawnSync("cat", { input: bytes }).stdout),
  spawn: bytes => {
    const child = spawn("cat");
    return (child.stdin.end(bytes), hashOfAll(child.stdout));
  },
  socket: async bytes => {
    const server = net.createServer(socket => (socket.end(bytes), server.close())).listen(0, "127.0.0.1");
    return (await once(server, "listening"), hashOfAll(net.connect(server.address().port, "127.0.0.1")));
  },
  request: bytes => served(async request => new Response(await request.bytes()), bytes),
  response: bytes => served(() => new Response(bytes)),
  gzipSync: bytes => Bun.hash(zlib.gunzipSync(zlib.gzipSync(bytes))),
  gzip: async bytes => Bun.hash(zlib.gunzipSync(await promisify(zlib.gzip)(bytes))),
  hash: bytes => crypto.createHash("sha1").update(bytes).digest("hex"),
  digest: async bytes => Bun.hash(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))),
  random: bytes => crypto.randomFillSync(bytes, 5, 200_000).fill(0, 5, 200_005).length,
  sqlite: bytes => Bun.hash(new Database(":memory:").query("select ? as bytes").get(bytes).bytes),
  signal: async bytes => (process.on("SIGSEGV", () => console.log("signal")), await pause(), bytes[5]),
  overflow: bytes => {
    const descend = () => {
      try {
        return descend() + 0;
      } catch {
        return bytes[5];
      }
    };
    return descend();
  },
  wasm: async bytes => {
    const { memory, load } = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(MODULE, "base64"))).exports;
    new Uint8Array(memory.buffer).set(bytes);
    await pause();
    return [load(140_000), await Promise.try(load, 1e6).catch(error => error.name)];
  },
  engine: async bytes => {
    // Its pages are given back while it has bales.
    const detached = pattern(300_000, 1);
    (await pause(), detached.buffer.transfer(0), Bun.gc(true));
    const { dlopen, ptr } = await import("bun:ffi");
    const { write } = dlopen("libc.so.6", { write: { args: ["int", "ptr", "usize"], returns: "int" } }).symbols;
    return (await pause(), written(fd => write(fd, ptr(bytes), 140_000) + detached.length));
  },
};

if (name) {
  // Or the build would make it.
  const bytes = pattern(300_000, name.length);
  await pause();
  console.log(await USES[name](bytes));
  await pause();
  console.log(bytes.length && Bun.hash(bytes));
} else console.log(Object.keys(USES).join());
