"use dough";
// usage: codecs what file rounds [original]
import { readFileSync, writeFileSync } from "node:fs";
import { newBrotliPacking } from "../bun/brotli/context.ts";
import { Decoder as BrotliDecoder } from "../bun/brotli/decoder.ts";
import { Output } from "../bun/lz/output.ts";
import { Container, Deflater, Flush, Status } from "../bun/zlib/deflater.ts";
import { Inflater, Stop } from "../bun/zlib/inflater.ts";
import { Decoder } from "../bun/zstd/decoder.ts";
import { Encoder } from "../bun/zstd/encoder.ts";

const [what, file, rounds, original] = process.argv.slice(2);
const input = new Uint8Array(readFileSync(file));
let out: Uint8Array = new Uint8Array(1 << 22);
const packed = new Output();
const [level, strategy, piece] = (what + ",0,0,0")
  .split(",")
  .slice(1, 4)
  .map(x => Number(x) as int);
function keep(all: Own<Uint8Array>): void {
  packed.length = all.length;
  packed.bytes = all;
}
const room = new Uint8Array(16384);
let best = Infinity;
let size = 0;
for (let i = 0; i < Number(rounds); i++) {
  const start = performance.now();
  if (what === "inflate") {
    const it = new Inflater();
    if (it.run(input.subarray(10), out, 0, out.length) !== Stop.Done) throw new Error("failed " + it.problem);
    size = it.written;
  }
  if (what === "unzstd") {
    const it = new Decoder();
    const all = it.all(input, 1 << 30);
    if (all === null) throw new Error("failed " + it.problem);
    it.reset();
    size = all.length;
    out = all;
  }
  if (what === "unbrotli") {
    const it = new BrotliDecoder(new Uint8Array(0));
    const all = it.all(input, 1 << 30);
    if (all === null) throw new Error("failed " + it.problem);
    it.reset();
    size = all.length;
    out = all;
  }
  if (what.startsWith("deflate")) {
    packed.length = 0;
    const deflater = new Deflater(Container.Raw, 15, 8, level, strategy);
    if (piece === 0) deflater.packInto(input, packed, Flush.Finish);
    for (let at = 0, status = Status.NeedsInput; piece > 0 && status !== Status.Ended; at += deflater.read) {
      const part = input.subarray(at, at + piece);
      status = deflater.run(part, room, part.length === 0 ? Flush.Finish : Flush.None);
      packed.append(room.subarray(0, deflater.written));
    }
  }
  if (what.startsWith("zstd")) keep(new Encoder(level).pack(input)!.slice());
  if (what.startsWith("brotli")) {
    const it = newBrotliPacking();
    it.init(new Uint8Array(0));
    it.set(1, level);
    keep(it.all(input, 1 << 30)!);
    it.free();
  }
  best = Math.min(best, performance.now() - start);
}
if (process.argv.length > 6) writeFileSync(process.argv[6], packed.bytes.subarray(0, packed.length));
if (what.startsWith("deflate")) {
  const it = new Inflater();
  if (it.run(packed.bytes.subarray(0, packed.length), out, 0, out.length) !== Stop.Done) console.log("failed " + it.problem);
  size = it.written;
}
if (what.startsWith("zstd")) {
  const it = new Decoder();
  out = it.all(packed.bytes.subarray(0, packed.length), 1 << 30) ?? new Uint8Array(0);
  size = out.length;
}
if (what.startsWith("brotli")) {
  out = new BrotliDecoder(new Uint8Array(0)).all(packed.bytes.subarray(0, packed.length), 1 << 30) ?? new Uint8Array(0);
  size = out.length;
}
const expected = new Uint8Array(readFileSync(original));
let same = expected.length === size;
for (let i = 0; same && i < size; i++) same = expected[i] === out[i];
console.log(what, file.slice(file.lastIndexOf("/") + 1), size, packed.length, same ? "ok" : "WRONG", "best us", (best * 1000).toFixed(1));
