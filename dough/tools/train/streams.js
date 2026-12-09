// Streams, files, events, timers and the small modules
const fs = require("node:fs"), zlib = require("node:zlib"), crypto = require("node:crypto"), util = require("node:util"), path = require("node:path");
const { Duplex, PassThrough, Readable, Transform, Writable, finished } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { EventEmitter, once } = require("node:events");
const { AsyncLocalStorage, AsyncResource } = require("node:async_hooks");
const { rounds } = require("./common.js");

const file = path.join(fs.mkdtempSync(path.join(require("node:os").tmpdir(), "train-")), "file");
const lines = Array.from({ length: 4000 }, (_, i) => `line ${i} of the text\n`).join(""), bytes = Buffer.from(lines);
const sink = options => new Writable({ ...options, write: (part, encoding, done) => done() });
const slowSink = () => new Writable({ highWaterMark: 1024, write: (part, encoding, done) => setImmediate(done) });
const pieces = () => Readable.from(Array.from({ length: 40 }, (_, i) => bytes.subarray(i * 1000, i * 1000 + 1000)));
class Upper extends Transform {
  _transform(part, encoding, done) {
    done(null, part.toString().toUpperCase());
  }
}

async function streams(i) {
  await pipeline(pieces(), new Upper(), new PassThrough(), i & 1 ? sink() : slowSink());
  await pipeline(Readable.from(lines.split("\n", 100)), new Transform({ objectMode: true, transform: (line, _, done) => done(null, { line }) }), sink({ objectMode: true }));
  await pipeline(pieces(), fs.createWriteStream(file));
  await pipeline(fs.createReadStream(file, { highWaterMark: 4096 }), zlib.createGzip(), zlib.createGunzip(), crypto.createHash("sha256"), sink());
  for await (const line of require("node:readline").createInterface({ input: fs.createReadStream(file, { end: 3000 }) })) line.length;
  const duplex = new Duplex({ read() {}, write(part, _, done) { this.push(part), done(); }, final(done) { this.push(null), done(); } });
  duplex.end(bytes);
  await new Promise(done => finished(duplex.resume(), done));
}

async function files() {
  fs.writeFileSync(file, bytes);
  fs.readFileSync(file, "utf8"), fs.statSync(file).isFile(), fs.existsSync(file), fs.readdirSync(path.dirname(file), { withFileTypes: true });
  await fs.promises.readFile(file), await fs.promises.stat(file), await fs.promises.writeFile(file, lines);
  await new Promise(done => fs.readFile(file, done)), await new Promise(done => fs.stat(file, done));
  await util.promisify(zlib.gzip)(bytes.subarray(0, 2000)), zlib.inflateSync(zlib.deflateSync(bytes.subarray(0, 2000)));
}

class Bus extends EventEmitter {}
const storage = new AsyncLocalStorage();
async function events(i) {
  const bus = i & 1 ? new Bus() : new EventEmitter(), hear = () => {};
  bus.on("a", hear).on("b", hear).on("b", () => {}).once("c", hear).prependListener("a", hear);
  bus.emit("a"), bus.emit("b", 1, 2), bus.emit("c", i), bus.emit("d", 1, 2, 3, 4), bus.listeners("b"), bus.listenerCount("a");
  bus.off("a", hear).removeAllListeners("b");
  process.nextTick(() => bus.emit("e", i));
  await storage.run(i, () => once(bus, "e").then(() => storage.getStore()));
  new AsyncResource("x").runInAsyncScope(hear);
  clearTimeout(setTimeout(hear, 1000).unref().refresh());
}

function small(i) {
  const about = { i, list: [1, "a", null], nested: { at: new Date(0), error: i % 50 ? null : new Error("x") } };
  util.inspect(about), util.format("%s %d %j %o", "a", i, about.list, about), util.isDeepStrictEqual(about, { ...about });
  path.join("/a", "b" + i, "../c.js"), path.resolve("x", "y"), path.relative("/a/b", "/a/c"), path.parse("/a/b.c"), path.extname("a.b"), path.normalize("a//b/..");
  require("node:querystring").stringify(require("node:querystring").parse(`a=${i}&b=c%20d&a=2`));
  require("node:url").format(require("node:url").parse(`http://host:80/p/${i}?q=1#h`, i & 1));
  new (require("node:string_decoder").StringDecoder)("utf8").write(bytes.subarray(0, 50));
  crypto.createHash("sha1").update("a" + i).digest("base64"), crypto.createHmac("sha256", "key").update(bytes.subarray(0, 50)).digest("hex");
  crypto.randomBytes(16).toString("hex"), crypto.randomUUID(), crypto.timingSafeEqual(bytes.subarray(0, 8), bytes.subarray(0, 8));
  Buffer.concat([Buffer.from("a" + i), Buffer.alloc(8), Buffer.allocUnsafe(8)]).toString("base64"), Buffer.byteLength("é" + i), bytes.readUInt32BE(i);
  require("node:assert").strictEqual(i, i), require("node:net").isIP("10.0.0." + (i & 255));
}

rounds(60, streams)
  .then(() => rounds(300, files))
  .then(() => rounds(3000, events))
  .then(() => rounds(3000, small))
  .then(() => fs.rmSync(path.dirname(file), { recursive: true }));
