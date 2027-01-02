// Only a job, a queue, a loop or the engine has these bytes while their like are collected and made again.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import { promisify } from "node:util";
import zlib from "node:zlib";

const size = +process.argv[2];
const make = () => Buffer.alloc(size + 9, "some bytes ").subarray(9);
function churn() {
  Bun.gc(true);
  for (let n = 0; n < 6; n++) globalThis.garbage = [Buffer.alloc(size + 9, 255), Buffer.alloc(size, 254)];
}
const gather = async stream => Buffer.concat(await Array.fromAsync(stream));
const inEngine = text => new Function("x", "churn", text + " ".repeat(size % 2));
const uses = {
  write: () => fs.promises.writeFile("file", make()).then(() => fs.readFileSync("file")),
  read: () => new Promise(done => fs.read(fs.openSync("file"), make().fill(0), 0, size, 0, (_, __, x) => done(x))),
  writev: () => promisify(fs.writev)(fs.openSync("file", "w"), [make(), make()]).then(() => fs.readFileSync("file")),
  bunWrite: () => Bun.write("file", make()).then(() => Bun.file("file").bytes()),
  gzip: () => promisify(zlib.gzip)(make()).then(zlib.gunzipSync),
  dictionary: () => promisify(zlib.deflateRaw)(make(), { dictionary: make() }),
  brotli: () => gather(zlib.createBrotliCompress({ params: { 1: 2 } }).end(make())),
  pbkdf2: () => promisify(crypto.pbkdf2)(make(), make(), 2000, 32, "sha256"),
  digest: () => crypto.subtle.digest("SHA-256", make()),
  blob: () => new Blob([make(), make()]).slice(3).bytes(),
  response: () => new Response(make()).bytes(),
  child: () => new Promise(done => execFile("cat", { maxBuffer: 1e9 }, (_, out) => done(out)).stdin.end(make())),
  spawn: () => Bun.spawn(["cat"], { stdin: make() }).stdout.bytes(),
  socket: () =>
    new Promise(done => {
      const server = net.createServer(socket => (server.close(), churn(), done(gather(socket))));
      server.listen(0, "127.0.0.1", () => net.connect(server.address().port, "127.0.0.1").end(make()));
    }),
  async served() {
    const answer = async request => (setImmediate(churn), new Response(await request.bytes()));
    using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: answer });
    return await (await fetch(server.url, { method: "POST", body: make() })).bytes();
  },
  transfer: () => new Uint8Array(make().buffer.transfer(), 9),
  map: () => make().map((x, n) => (n === 5 && churn(), x + 1)),
  loop() {
    let sum = 0;
    for (let n = 0, bytes = make(), { length } = bytes; n < length; n++)
      ((sum += bytes[n]), n === length - 2 && churn());
    return String(sum);
  },
  parse: () => JSON.parse(Buffer.from(JSON.stringify([0, String(make())])).toString(), (_, x) => (churn(), x))[1],
  kept: () => inEngine("x = new DataView(x.buffer, 9); return Bun.sleep(1).then(() => (churn(), x))")(make(), churn),
  cloned: () => inEngine("x = structuredClone(x, { transfer: [x.buffer] }); return churn(), x")(make(), churn),
};
for (const [name, use] of Object.entries(uses)) {
  const pending = use();
  const result = (churn(), await pending);
  console.log(name, (churn(), Bun.hash.crc32(result)));
}
