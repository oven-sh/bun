"use on demand";
import type { XxHash64 } from "../../hash/xxhash.ts";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { addToXxHash64, byteBitsAt, digestXxHash64, markStops, newXxHash64, oddBlocksAt, wordAt } from "../../rust/highway.ts";
import { divCeil, toDigit } from "../../rust/integers.ts";
import { jsonIndex, xmlIndex, xmlIndex16 } from "../../rust/structure.ts";
import { Vec, pinned, roomy } from "../../rust/vec.ts";
import { addressOfBytes, ctz64, subarray, u64, wrapU64 } from "dough";
import { filled256Boolean } from "../common/members.ts";
import { Room256Boolean } from "../common/records.ts";
import type { BorrowedBuf } from "./core/io/borrowed-buf.ts";

function copied256Boolean(x: Lasting<boolean[]>): Lasting<boolean[]> {
  "use inline";
  return pinned(new Room256Boolean(x.slice())).all;
}

export class ScannerStopsBuffer implements Value {
  constructor(
    readonly planes: Inline<Pinned<Buf>>,
    public filledFor: [usize, usize] | null,
  ) {}

  swapWith(this: Pinned<ScannerStopsBuffer>, other: Pinned<ScannerStopsBuffer>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  moved(): ScannerStopsBuffer {
    return new ScannerStopsBuffer(this.planes.moved(), this.filledFor);
  }

  become(this: Pinned<ScannerStopsBuffer>, other: ScannerStopsBuffer): void {
    this.planes.become(other.planes);
    this.filledFor = other.filledFor;
  }

  static default(): ScannerStopsBuffer {
    return new ScannerStopsBuffer(new Buf(), null);
  }

  find(this: Pinned<ScannerStopsBuffer>, text: Bytes): ScannerStops {
    "use inline";
    this.forget();
    return this.findAgain(text);
  }

  findAgain(this: Pinned<ScannerStopsBuffer>, text: Bytes): ScannerStops {
    const len = divCeil(text.length, 64) * 8 + 8;
    if (!(this.filledFor !== null && this.filledFor[0] === addressOfBytes(text) && this.filledFor[1] === text.length)) {
      this.planes.resize(3 * len, 0);
      markStops(text, this.planes.bytes(), len);
      this.filledFor = [addressOfBytes(text), text.length];
    }
    return new ScannerStops(
      this.planes.room.subarray(0, len),
      this.planes.room.subarray(len, 2 * len),
      this.planes.room.subarray(2 * len, this.planes.length),
    );
  }

  forget(this: Pinned<ScannerStopsBuffer>): void {
    this.filledFor = null;
  }
}

export class ScannerStops implements Value {
  constructor(
    readonly afterName: Bytes,
    readonly afterBlanks: Bytes,
    readonly inString: Bytes,
  ) {}
}

export function stopsBlock(self: Bytes, index: usize): u64 {
  "use inline";
  return wordAt(self, Math.imul(index >>> 0, 8) >>> 0);
}

export function stopsRun(self: Bytes, at: usize): u32 {
  "use inline";
  return ctz64(wordAt(self, at >>> 3) >> u64(at & 7));
}

export function stopsNext(self: Bytes, at: usize): usize {
  "use inline";
  while (stopsRun(self, at) === 64) at += 56;
  return at + stopsRun(self, at);
}

export function lineStarts(text: Bytes): Vec<u32> {
  const starts = pinned(roomy<u32>(Math.trunc(text.length / 24) + 1));
  starts.push(0);
  const end = text.length;
  for (let at = 0; at < end; at += 64) {
    let bits = byteBitsAt(text, at, 10);
    while (bits !== 0n) {
      starts.push(((((at >>> 0) + ctz64(bits)) >>> 0) + 1) >>> 0);
      bits &= wrapU64(bits - 1n);
    }
  }
  return starts.moved();
}

export function oddBlocks(text: Bytes, out: Pinned<Vec<u64>>): void {
  "use inline";
  out.length = 0;
  const end = text.length;
  for (let i = 0; i < end; i += 0x1000) out.push(oddBlocksAt(text, i));
}

export class ParseMappingsState implements Value {
  constructor(
    readonly genLine: i32,
    readonly genCol: i32,
    readonly origLine: i32,
    readonly origCol: i32,
    readonly srcIdx: i32,
    readonly nameIdx: i32,
    readonly needsSort: i32,
  ) {}

  static default(): ParseMappingsState {
    "use inline";
    return new ParseMappingsState(
      /* genLine */ 0,
      /* genCol */ 0,
      /* origLine */ 0,
      /* origCol */ 0,
      /* srcIdx */ 0,
      /* nameIdx */ 0,
      /* needsSort */ 0,
    );
  }
}

export function newByteSet(ranges: Lasting<[u8, u8][]>): Lasting<boolean[]> {
  const all = filled256Boolean(false);
  let i: usize = 0;
  while (i < ranges.length) {
    let byte: usize = ranges[i][0];
    for (;;) {
      const range = ranges[i];
      if (byte > range[1]) break;
      all[byte] = true;
      byte++;
    }
    i++;
  }
  return copied256Boolean(all);
}

export function byteSetContains(self: Lasting<boolean[]>, byte: u8): boolean {
  return self[byte];
}

export function byteSetPrefixLen(self: Lasting<boolean[]>, text: Bytes): usize {
  "use inline";
  let count = 0;
  for (const item of text) {
    if (!byteSetContains(self, item)) break;
    count++;
  }
  return count;
}

export function jsonStructuralIndexChunk(
  chunk: Bytes,
  base: usize,
  out: Pinned<BorrowedBuf<u32, Lasting<u32[]>>>,
  dirty: Lasting<u64[]>,
  state: Lasting<u64[]>,
): u32 {
  "use inline";
  const [count, flags]: [usize, u32] = jsonIndex(chunk, base, subarray(out.buf, out.filled), dirty, state);
  out.filled += count;
  return flags;
}

export function xmlStructuralIndexChunk(
  chunk: Bytes,
  base: usize,
  out: Pinned<BorrowedBuf<u32, Lasting<u32[]>>>,
  state: Lasting<u64[]>,
): void {
  "use inline";
  const count = xmlIndex(chunk, base, subarray(out.buf, out.filled), state);
  out.filled += count;
}

export function xmlStructuralIndex16Chunk(
  chunk: Lasting<u16[]>,
  base: usize,
  out: Pinned<BorrowedBuf<u32, Lasting<u32[]>>>,
  state: Lasting<u64[]>,
): void {
  "use inline";
  const count = xmlIndex16(chunk, base, subarray(out.buf, out.filled), state);
  out.filled += count;
}

export function decodeHex(src: Bytes, dst: Bytes): usize {
  const digit = (c: u8): u32 | null => toDigit(c, 16);
  const count = Math.trunc(src.length / 2);
  let count2 = 0;
  let count3 = 0;
  for (let i = 0; i < count; i++) {
    if (count3 >= dst.length) break;
    const f = (it: Bytes): u8 | null => {
      const digit2 = digit(it[0]);
      if (digit2 === null) return null;
      const x = (digit2 << 4) >>> 0;
      const digit3 = digit(it[1]);
      if (digit3 === null) return null;
      return (x | digit3) & 255;
    };
    const byte = f(src.subarray(i * 2, i * 2 + 2));
    if (byte === null) break;
    const i2 = count3++;
    dst[i2] = byte;
    count2++;
  }
  return count2;
}

export function byteBits(text: Bytes, byte: u8, out: Pinned<Vec<u64>>): void {
  "use inline";
  out.length = 0;
  const end = text.length;
  for (let i = 0; i < end; i += 64) out.push(byteBitsAt(text, i, byte));
}

export function newXxHash64State(seed: u64): XxHash64 {
  return newXxHash64(seed);
}

export function xxHash64StateUpdate(self: Ref<XxHash64>, input: Bytes): void {
  addToXxHash64(self.value, input);
}

export function xxHash64StateDigest(self: XxHash64): u64 {
  return digestXxHash64(self);
}
