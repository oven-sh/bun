import fs from "node:fs";
import { checkpoint, show, showLater } from "./common.js";

function contents(path) {
  const stats = fs.existsSync(path) && fs.statSync(path);
  return stats && stats.isFile() && [stats.size, stats.mode.toString(8), fs.readFileSync(path, "utf8").slice(0, 20)];
}
const streamOf = (...chunks) =>
  new ReadableStream({
    async pull(controller) {
      if (chunks[0] instanceof Error) throw chunks[0];
      chunks.length ? controller.enqueue(chunks.shift()) : controller.close();
    },
  });
const used = response => (response.text(), response);
process.umask(0);
fs.writeFileSync("source", "0123456789");
fs.mkdirSync("directory");

// prettier-ignore
const SOURCES = [
  () => "", () => "é\ud800", () => "x".repeat(3e5), () => Buffer.alloc(2e6, 97), () => new Uint16Array([0x6261]),
  () => new ArrayBuffer(2), () => 12, () => ["a", new Blob(["b"])], () => new Blob([]), () => new Blob(["abcd"]).slice(1, 3),
  () => Bun.file("source"), () => Bun.file("source").slice(2, 5), () => Bun.file("missing"), () => Bun.file("directory"),
  () => new Response(), () => new Response("text"), () => new Response(Bun.file("source")), () => used(new Response("a")),
  () => new Request("http://a/", { method: "POST", body: Buffer.from("bytes") }), () => new Response(streamOf("a", "é")),
  () => streamOf(), () => streamOf("a", Buffer.alloc(1e5, 98), "c"), () => streamOf(new Error("broken")),
  () => new Blob(["abc"]).stream(), () => Bun.file("source").stream(),
  () => new Response((async function* () { yield "a"; yield "b"; })()),
  () => new ReadableStream({ type: "direct", async pull(sink) { sink.write("a"); await sink.flush(); sink.write("b"); sink.end(); } }),
];
const withDescriptor = async (flags, f) => {
  const fd = fs.openSync("old", flags);
  try {
    return await f(fd);
  } finally {
    fs.closeSync(fd);
  }
};
const WRITES = [
  ["new", data => Bun.write("new", data)],
  ["new", data => Bun.write(new URL(`file://${process.cwd()}/new`), data, { mode: 0o640 })],
  ["old", data => Bun.file("old").write(data)],
  ["old", data => Bun.write(Bun.file("old").slice(1, 3), data)],
  ["old", data => withDescriptor("a", fd => Bun.write(fd, data))],
  ["new/a/b", data => Bun.write("new/a/b", data, { mode: 0o600 })],
  ["new/a", data => Bun.write("new/a", data, { createPath: false })],
  ["old", data => Bun.write("old/a", data)],
  ["old", data => Bun.write("directory", data)],
];
for (const [n, source] of SOURCES.entries()) {
  if (n === 5) checkpoint();
  for (const [at, [path, write]] of WRITES.entries()) {
    fs.rmSync("new", { recursive: true, force: true });
    fs.writeFileSync("old", "what was there");
    await showLater(async () => [n, at, await write(source()).catch(error => error), contents(path)]);
  }
}

const file = Bun.file("kept");
const bytes = Buffer.alloc(2e6, 97);
await showLater(
  () => [Bun.peek.status(file.write("at once", { type: "text/HTML" })), contents("kept"), file.type].join(),
  () => Promise.all([Bun.write(file, bytes), bytes.fill(98).length]).then(() => contents("kept")),
  () => file.delete(),
  () => file.unlink(),
  () => Bun.write(Bun.stdout, "text\n"),
  () => Bun.stdout.write(new Blob(["blob\n"])),
  () => Bun.write(Bun.stdout, Bun.file("source")),
  () => Bun.write(Bun.stdout, streamOf("stream\n")),
  () => Bun.write("/dev/null", "a"),
  ...["a", new Blob(["a"]), streamOf("a"), streamOf(bytes, "a")].map(data => () => Bun.write("/dev/full", data)),
);

// FileSink

const sink = Bun.file("sink").writer({ highWaterMark: 2 });
const prototype = Object.getPrototypeOf(sink);
show(
  () => [`${sink}`, sink.sinkId, Reflect.ownKeys(prototype).map(String).sort(), { ...prototype }],
  () => [sink.write(""), sink.write("é"), sink.write(new Uint16Array(1)), contents("sink")],
);
await null;
show(() => contents("sink"));
checkpoint();
await new Promise(setImmediate);
show(
  () => contents("sink"),
  () => [sink.write("a"), sink.flush(), sink.flush(), sink.write("b"), sink.write(bytes.buffer), contents("sink")],
  () => [sink.ref(), sink.unref(), sink.write("c"), sink.end(), sink.end(), sink.write("d"), sink.flush()],
  () => [sink.start({ path: "source" }), sink.write("over"), sink.close(), contents("source")],
  () => sink.write("a"),
  () => new sink.constructor(),
  () => Bun.file("missing/a").writer(),
  () => Bun.file("directory").writer(),
  () => Bun.file(999).writer(),
  () => Bun.file("sink").writer({ fd: "a" }),
);
const full = Bun.file("/dev/full").writer();
await showLater(
  () => [full.write("a"), full.flush()],
  () => full.write(bytes),
);
// The error of the flush at the end of the turn is kept for one call.
for (const method of ["flush", "end", "close"]) {
  const sink = Bun.file("/dev/full").writer();
  sink.write("a");
  await new Promise(setImmediate);
  const call = () => sink[method]();
  show(() => sink.write("b"), call, call);
}
const out = Bun.stdout.writer();
out.write("second\n");
console.log("first");
await out.flush();

// A reader that lags.
Bun.spawnSync(["mkfifo", "fifo"]);
const reading = fs.openSync("fifo", fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
const pipe = Bun.file("fifo").writer();
const results = [pipe.write("a"), pipe.write(bytes), pipe.write("c"), pipe.flush(), pipe.end()];
bytes.fill(0);
checkpoint();
const text = await Bun.file(reading).text();
await showLater(async () => [new Set(results).size, await Promise.all(results), text.length, /^ab+c$/.test(text)]);
const slowly = Bun.write("fifo", new Blob(["b".repeat(2e6)]));
// It goes on while the program is busy.
await showLater(async () => [Bun.spawnSync(["head", "-c2000000", "fifo"]).stdout.length, await slowly]);
// A reader that has left is no such error.
const unread = Bun.file("fifo").writer();
(unread.write("a"), fs.closeSync(reading));
await new Promise(setImmediate);
show(() => unread.end());

// A call does not wait for the end of the turn because a sink does.
await showLater(async () => {
  const sink = Bun.file("kept").writer();
  sink.write("ab");
  const [read, written] = [fs.promises.stat("kept"), fs.promises.writeFile("meanwhile", "c")];
  const deadline = Date.now() + 10_000;
  while (!fs.existsSync("meanwhile") && Date.now() < deadline);
  const outcome = [fs.existsSync("meanwhile"), sink.write("d"), sink.flush(), sink.end()];
  return (await Promise.all([read, written]), [outcome, contents("kept")]);
});
await showLater(async () => [
  await Bun.write(Bun.file(fs.openSync("kept", "a")), Bun.file("kept").stream()),
  contents("kept"),
]);

const memory = new WebAssembly.Memory({ initial: 1 });
// Without a module for it, it would be the engine's.
const importer = new WebAssembly.Module(Buffer.from("0061736d01000000020801016d016d020000", "hex"));
new WebAssembly.Instance(importer, { m: { m: memory } });
fs.writeFileSync("forms", "0123456789");
const views = [new Uint8Array(memory.buffer, 2, 4), Buffer.alloc(2), new Uint8Array(memory.buffer, 8, 8)];
const scattered = new Promise(resolve => fs.readv(fs.openSync("forms"), views, (error, n) => resolve(error ?? n)));
memory.grow(1);
await showLater(async () => [await scattered, views[1], new Uint8Array(memory.buffer, 0, 16)]);

const fd = fs.openSync("forms", "w");
show(
  () => [fs.writeSync(fd, "a", "utf8"), fs.writeSync(fd, "b", 0n), fs.writeSync(fd, Buffer.from("c"), 0, 1, -5)],
  () => [fs.closeSync(fd), contents("forms")],
  () => fs.fdatasyncSync(999),
  () => console.write("a", Buffer.from("b\n")),
);
const [both, room] = [fs.openSync("ranges", "w+"), Buffer.alloc(8, 46).subarray(1, 7)];
for (const file of [both, fs.openSync("directory"), fs.openSync("/dev/full", "w"), 999])
  for (const f of [
    () => ["ab", "é", "日本", "a".repeat(40) + file * 0, room].map(data => fs.writeSync(file, data)),
    () => [fs.writeSync(file, Buffer.from("wxyz"), 1, 2, 1), fs.writeSync(file, new Uint16Array([0x6261]), 1, 1)],
    () => [room[1], fs.readSync(file, room, 1, 5, 0), room[1], new Uint8Array(room.buffer)],
    () => [fs.readSync(file, room), fs.readSync(file, room, 0, 1, 2 ** 40), fs.readSync(file, room, 6, 0, 0)],
    () => new Promise((resolve, reject) => fs.write(file, "é", 3, (error, n) => (error ? reject(error) : resolve(n)))),
    () => new Promise((resolve, reject) => fs.read(file, (error, n) => (error ? reject(error) : resolve(n)))),
  ])
    await showLater(() => Promise.try(f).catch(error => [error.message, Object.keys(error), error.fd === file]));
show(() => [room[0], fs.readSync(fs.openSync("ranges"), room), room[0], contents("ranges")]);
for (const last of ["stop", "é"]) for await (const line of console) if ((show(() => line), line === last)) break;

out.write("at the end\n");
process.on("exit", () => out.write("behind it\n"));
