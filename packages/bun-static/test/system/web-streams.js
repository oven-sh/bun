import { Duplex, PassThrough, Readable, Writable } from "node:stream";
import { text } from "node:stream/consumers";
import { finished, pipeline } from "node:stream/promises";
import { inspect } from "node:util";
import { checkpoint } from "./common.js";
import { bytesOf, outcomes, streamOf, turn } from "./peers/outcomes.js";

const all = stream => Array.fromAsync(stream);
function counting(limit, autoAllocateChunkSize) {
  let count = 0;
  function pull(c) {
    if (count === limit) return (c.close(), c.byobRequest?.respond(0));
    if (!c.byobRequest) return c.enqueue(Uint8Array.of(++count));
    c.byobRequest.view[0] = ++count;
    c.byobRequest.respond(1);
  }
  return new ReadableStream({ type: "bytes", pull, autoAllocateChunkSize });
}
const direct = () =>
  new ReadableStream({
    type: "direct",
    async pull(c) {
      (c.write("[1,"), await c.flush(), await turn());
      (c.write(bytesOf("2]")), c.end());
    },
  });
const begun = streamOf(1, 2, 3).pipeThrough(new TransformStream()).getReader();
await begun.read();
checkpoint();

await outcomes({
  "iterating an iterator": () => Array.fromAsync(streamOf(1, 2).values()),
  "a direct stream whose close throws"() {
    function close() {
      throw new Error("close");
    }
    return new ReadableStream({ type: "direct", pull: c => (c.write("a"), c.close()), close }).getReader().read();
  },
  begun: () => Promise.all([begun.read(), begun.read(), begun.read()]),
  released: () => (begun.releaseLock(), begun.closed),
  "own buffers"() {
    const reader = counting(7).getReader({ mode: "byob" });
    return Promise.all([
      reader.read(new Uint16Array(2)),
      reader.read(new Uint8Array(4), { min: 3 }),
      reader.read(new Uint8Array(4), { min: 4 }),
    ]);
  },
  "half an element": () => counting(1).getReader({ mode: "byob" }).read(new Uint16Array(1)),
  allocated: () => all(counting(2, 16)),
  tees: () => Promise.all([...streamOf(1, 2).tee(), ...counting(2).tee(), ...direct().tee()].map(all)),
  async cancels() {
    const reasons = [];
    const make = () => new ReadableStream({ cancel: reason => void reasons.push(reason) });
    await Promise.all(
      make()
        .tee()
        .map((branch, n) => branch.cancel(n)),
    );
    await make().values().return("left");
    await make()
      .pipeTo(new WritableStream(), { signal: AbortSignal.abort("aborted") })
      .catch(error => reasons.push(error));
    return reasons;
  },
  async "order of a pipe"() {
    const steps = [];
    const pull = c => (steps.push("pull") > 12 ? c.close() : c.enqueue(steps.length));
    const sink = { write: x => void steps.push(x), close: () => void steps.push("close") };
    await new ReadableStream({ pull }, { highWaterMark: 3 }).pipeTo(new WritableStream(sink, { highWaterMark: 2 }));
    return steps;
  },
  from: () => all(ReadableStream.from([1, Promise.resolve(2)])),
  many: () => streamOf(1, 2).getReader().readMany(),
  direct: () => Promise.all([all(direct()), direct().text(), direct().json(), direct().bytes(), direct().blob()]),
  consumers: () =>
    Promise.all(
      [
        Bun.readableStreamToArray,
        Bun.readableStreamToArrayBuffer,
        Bun.readableStreamToBlob,
        Bun.readableStreamToBytes,
        Bun.readableStreamToFormData,
        Bun.readableStreamToJSON,
        Bun.readableStreamToText,
      ].map(f => f(streamOf("1", bytesOf("2")))),
    ),
  sink() {
    const sink = new Bun.ArrayBufferSink();
    sink.start({ stream: true, asUint8Array: true });
    return [sink.write("é"), sink.flush(), sink.write(new Uint16Array([1])), sink.end()];
  },
  encoded: () => all(streamOf("a\ud83d", "\ude00", "\ud83d").pipeThrough(new TextEncoderStream())),
  decoded: () =>
    all(streamOf(Uint8Array.of(0x82), Uint8Array.of(0xa0, 0x82)).pipeThrough(new TextDecoderStream("sjis"))),
  encodings: () =>
    ["latin1", "utf-16be", "UTF-16", "koi8-r", "gbk", "euc-kr"]
      .map(label => new TextDecoder(label))
      .map(d => [d.encoding, d.decode(Uint8Array.of(0xb0, 0xa1, 0x80))]),
  fatal: () => new TextDecoder("big5", { fatal: true }).decode(Uint8Array.of(0x81)),
  inspected: () =>
    [
      new ReadableStream(),
      new WritableStream(),
      new TransformStream(),
      new CountQueuingStrategy({ highWaterMark: 1 }),
    ].map(x => inspect(x)),
  "to the web": () => all(Readable.toWeb(Readable.from([Buffer.from("a")], { objectMode: false }))),
  "from the web": () => text(Readable.fromWeb(new Blob(["a"]).stream())),
  "through Node": () => streamOf(bytesOf("a")).pipeThrough(Duplex.toWeb(new PassThrough())).text(),
  async pipeline() {
    const [chunks, source] = [[], streamOf("a", "b")];
    await pipeline(
      source,
      new TransformStream(),
      Writable.fromWeb(new WritableStream({ write: x => void chunks.push(x) })),
    );
    return [chunks, await finished(source)];
  },
});

const long = "some text ".repeat(50000);
const formats = ["gzip", "deflate", "deflate-raw", "brotli", "zstd"];
const packed = formats.map(format => streamOf(long, bytesOf("end")).pipeThrough(new CompressionStream(format)));
checkpoint();
for (const format of formats) {
  const bytes = await packed.shift().bytes();
  const unpack = (...chunks) =>
    streamOf(...chunks)
      .pipeThrough(new DecompressionStream(format))
      .text();
  await outcomes({
    [format]: async () => [bytes.length, (await unpack(bytes.subarray(0, 9), bytes.subarray(9))) === `${long}end`],
    short: () => unpack(bytes.subarray(0, 20)),
    junk: () => unpack(bytes, bytesOf("junk")),
  });
}
