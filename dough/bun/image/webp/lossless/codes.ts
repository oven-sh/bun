"use dough";
// Bits and prefix codes, from webp/lossless/decoder/{bit_reader,huffman,groups}.rs
import * as V from "dough";
import { int, load64, u64, wrapU64 } from "dough";
import { fail, newBytes, roomFor } from "../../picture.ts";
import { CODE_LENGTH_ORDER, DISTANCES, LENGTHS, LITERALS } from "./shared.ts";

/** The lowest bit of a byte comes first. Behind the end are zeros. */
export class BitReader {
  /** With 8 zeros behind them */
  readonly bytes: Lasting<Uint8Array>;
  bits: u64 = 0n;
  count: Int<0, 63> = 0;

  constructor(
    data: Uint8Array,
    /** How many bytes have been put in `bits`, made up ones too */
    public next: usize,
  ) {
    const bytes = newBytes(data.length + 8);
    bytes.set(data);
    this.bytes = bytes;
  }

  /** To 56 bits or more */
  refill(): void {
    this.bits |= wrapU64(load64(this.bytes, Math.min(this.next, this.bytes.length - 8)) << u64(this.count));
    this.next += (63 - this.count) >> 3;
    this.count |= 56;
  }

  skip(count: Int<0, 32>): void {
    this.bits >>= u64(count);
    this.count = (this.count - count) & 63;
  }

  read(count: Int<0, 16>): u16 {
    if (this.count < count) this.refill();
    const value = int(this.bits & 0xffffn) & ((1 << count) - 1);
    this.skip(count);
    return value;
  }

  /** Fewer than 8 bytes are read as 8. */
  get isPastEnd(): boolean {
    return this.next - (this.count >> 3) > Math.max(this.bytes.length - 8, 8);
  }
}

/** The five codes of a group, in units of a root table */
export const enum Code {
  Green = 0,
  Red = 256,
  Blue = 512,
  Alpha = 768,
  Distance = 1024,
  All = 1280,
}

export const enum Shortcut {
  None,
  ConstantAlpha,
  GreenOnly,
  /** The next 6 bits tell all of a pixel. */
  Packed,
  Constant,
}

/** Adds one to the `length` bits of `key` written backwards */
function nextKey(key: u16, length: Int<1, 15>): u16 {
  const zeros = ~key & ((1 << length) - 1), highest = 1 << (31 - Math.clz32(zeros | 1));
  return zeros === 0 ? key : ((key & (highest - 1)) | highest) & 0xffff;
}

/**
 * An entry is a symbol above the 4 bits for the length of its code. In a root table, which is for 8 bits, a greater length is that of the
 * longest code that starts with these, and above it is where their table starts among those of the group.
 */
class Lengths {
  private readonly symbols: Inline<Uint16Array, 4096> = new Uint16Array(4096);
  private readonly sorted: Inline<Uint16Array, 4096> = new Uint16Array(4096);
  private readonly counts: Inline<Uint16Array, 16> = new Uint16Array(16);
  private readonly ofLengths: Inline<Uint16Array, 256> = new Uint16Array(256);
  private used: u16 = 0;
  seconds: Uint16Array = new Uint16Array(4096);
  secondsUsed: usize = 0;

  private clear(): void {
    this.used = 0;
    this.counts.fill(0);
  }

  private push(from: u16, to: u16, length: Int<0, 15>): void {
    if (length === 0) return;
    this.counts[length] += to - from;
    for (let symbol = from; symbol < to; symbol++) this.symbols[this.used++ & 4095] = (symbol << 4) | length;
  }

  private check(): void {
    let taken = 0;
    for (const count of this.counts) taken = 2 * taken + count;
    if (taken !== 1 << 15 && this.used !== 1) fail();
  }

  private readSimple(reader: BitReader, alphabet: u16): void {
    const hasTwo = reader.read(1) === 1, first = reader.read(reader.read(1) === 1 ? 8 : 1), second = hasTwo ? reader.read(8) : first;
    const low = Math.min(first, second), high = Math.max(first, second);
    this.clear();
    if (low < high && low < alphabet) this.push(low, low + 1, 1);
    if (high < alphabet) this.push(high & 255, (high & 255) + 1, 1);
  }

  private readNormal(reader: BitReader, alphabet: u16): void {
    const lengths: Inline<Uint8Array, 32> = new Uint8Array(32);
    for (let i = 0, stored = reader.read(4) + 4; i < stored; i++) lengths[CODE_LENGTH_ORDER[i] & 31] = reader.read(3);
    this.clear();
    for (let symbol = 0; symbol < 19; symbol++) this.push(symbol, symbol + 1, lengths[symbol] & 7);
    this.check();
    this.buildRoot(this.ofLengths);
    let left: int = alphabet, previous: Int<0, 15> = 8;
    if (reader.read(1) === 1) left = 2 + reader.read(2 + 2 * (reader.read(3) & 7));
    if (left > alphabet) fail();
    this.clear();
    for (let symbol: u16 = 0; left > 0 && symbol < alphabet; left--) {
      if (reader.count < 14) reader.refill();
      const entry = this.ofLengths[int(reader.bits & 255n)], code = entry >> 4;
      reader.skip(entry & 15);
      const end = symbol + (code < 16 ? 1 : code === 16 ? 3 + reader.read(2) : code === 17 ? 3 + reader.read(3) : 11 + reader.read(7));
      if (end > alphabet) fail();
      if (code > 0 && code < 16) previous = code;
      if (code > 0 && code <= 16) this.push(symbol, end, previous);
      symbol = end;
    }
  }

  read(reader: BitReader, alphabet: u16): void {
    if (reader.read(1) === 1) this.readSimple(reader, alphabet);
    else this.readNormal(reader, alphabet);
    this.check();
  }

  /** The bits of the first code that is too long for it, above the number of those that are not */
  private buildRoot(root: Uint16Array): u32 {
    const { counts, sorted, symbols } = this, next: Inline<Uint16Array, 16> = new Uint16Array(16);
    if (this.used === 1) return root.fill(symbols[0] & ~15), 1;
    for (let length = 1; length < 15; length++) next[length + 1] = next[length] + counts[length];
    for (let i = 0; i < this.used; i++) sorted[next[symbols[i & 4095] & 15]++ & 4095] = symbols[i & 4095];
    let key: u16 = 0, done: u16 = 0;
    for (let length = 1; length <= 8; length++) {
      root.copyWithin(1 << (length - 1), 0, 1 << (length - 1));
      for (let left = counts[length]; left > 0; left--) {
        root[key] = sorted[done++ & 4095];
        key = nextKey(key, length);
      }
    }
    return ((key << 16) | done) >>> 0;
  }

  private longestWithSameRoot(from: Int<9, 15>): Int<9, 15> {
    let length = from;
    for (let room = 1 << (from - 8); length < 15 && (room -= this.counts[length]) > 0; room *= 2) length++;
    return length;
  }

  private makeRoom(more: u8): void {
    if (this.secondsUsed + more <= this.seconds.length) return;
    const larger = new Uint16Array(roomFor(2 * this.seconds.length, 2));
    larger.set(this.seconds);
    this.seconds = larger;
  }

  /** The tables of the group start at `first`. The length of the longest code, which is 0 if there is one symbol */
  build(root: Uint16Array, first: usize): Int<0, 15> {
    let most: Int<0, 15> = this.used === 1 ? 0 : 15;
    while (most > 0 && this.counts[most] === 0) most--;
    const left = this.buildRoot(root);
    let key = left >>> 16, rootKey = -1, table = first;
    for (let i = left & 0xffff; i < this.used; i++) {
      const symbol = this.sorted[i & 4095], length = Math.max(symbol & 15, 9);
      if ((key & 255) !== rootKey) {
        const longest = this.longestWithSameRoot(length);
        rootKey = key & 255;
        table = this.secondsUsed;
        if (table - first >= 4096) fail();
        root[key & 255] = ((table - first) << 4) | longest;
        this.makeRoom(1 << (longest - 8));
        this.secondsUsed += 1 << (longest - 8);
      }
      for (let at = table + (key >> 8); at < this.secondsUsed; at += 1 << (length - 8)) this.seconds[at] = symbol;
      key = nextKey(key, length);
      this.counts[length]--;
    }
    return most;
  }
}

export class Groups {
  /** For each group the lengths of the entries of its root tables, then in two bytes what is above them. The next bits wait for less so. */
  readonly roots: Lasting<Uint8Array>;
  readonly seconds: Lasting<Uint16Array>;
  readonly firstSeconds: Lasting<Uint32Array>;
  readonly shortcuts: Lasting<Uint8Array>;
  /** With the channels that have one symbol, and zeros for the others */
  readonly constants: Lasting<Uint32Array>;
  /** For each group 64 pixels, then 64 entries whose symbol is 0 if there is a pixel */
  readonly packed: Lasting<Uint32Array>;

  /** `isUsed` says for each that is stored whether it is kept. */
  constructor(reader: BitReader, cacheBits: Int<0, 11>, isUsed: Uint8Array) {
    const alphabets = new Uint16Array([LITERALS + LENGTHS + (cacheBits > 0 ? 1 << cacheBits : 0), LITERALS, LITERALS, LITERALS, DISTANCES]);
    const lengths = new Lengths(), most: Inline<Uint8Array, 8> = new Uint8Array(8), roots = new Uint16Array(Code.All), d = V.simd128();
    let count = 0, group = 0;
    for (const yes of isUsed) count += yes;
    this.roots = newBytes(3 * Code.All * count);
    this.packed = new Uint32Array(roomFor(128 * count, 4));
    this.firstSeconds = new Uint32Array(count);
    this.constants = new Uint32Array(count);
    this.shortcuts = new Uint8Array(count);
    for (const yes of isUsed) {
      const first = lengths.secondsUsed, to = this.roots.subarray(3 * Code.All * group);
      for (let i = 0; i < 5; i++) {
        lengths.read(reader, alphabets[i]);
        if (yes !== 0) most[i] = lengths.build(roots.subarray(256 * i, 256 * (i + 1)), first);
      }
      if (yes === 0) continue;
      for (let i = 0; i < Code.All; i += 16) {
        const a = V.load(d, roots, i), b = V.load(d, roots, i + 8), low = V.splat16(d, 15);
        V.store(to, i, V.pack16(V.and(a, low), V.and(b, low)));
        V.store(to, Code.All + 2 * i, V.as8(V.shr(a, 4)));
        V.store(to, Code.All + 2 * i + 16, V.as8(V.shr(b, 4)));
      }
      this.firstSeconds[group] = first;
      this.findShortcut(group++, roots, most);
    }
    this.seconds = lengths.seconds.slice(0, lengths.secondsUsed);
  }

  private findShortcut(group: usize, roots: Uint16Array, most: Uint8Array): void {
    const total = most[0] + most[1] + most[2] + most[3], only = (i: u8): u8 => (most[i] === 0 ? (roots[256 * i] >> 4) & 255 : 0);
    this.constants[group] = only(1) | (only(0) << 8) | (only(2) << 16) | (only(3) << 24);
    if (total === 0 && roots[Code.Green] >> 4 < LITERALS) this.shortcuts[group] = Shortcut.Constant;
    else if (total === most[0]) this.shortcuts[group] = Shortcut.GreenOnly;
    else if (total > 6) this.shortcuts[group] = most[3] === 0 ? Shortcut.ConstantAlpha : Shortcut.None;
    else this.pack(group, roots);
  }

  private pack(group: usize, roots: Uint16Array): void {
    this.shortcuts[group] = Shortcut.Packed;
    for (let bits = 0; bits < 64; bits++) {
      const green = roots[bits], isLiteral = green >> 4 < LITERALS;
      let length = green & 15;
      const next = (code: Code): u16 => {
        const entry = roots[code + (bits >> length)];
        length = (length + (entry & 15)) & 15;
        return entry >> 4;
      };
      if (isLiteral)
        this.packed[128 * group + bits] = next(Code.Red) | ((green >> 4) << 8) | (next(Code.Blue) << 16) | (next(Code.Alpha) << 24);
      this.packed[128 * group + 64 + bits] = isLiteral ? length : green;
    }
  }
}
