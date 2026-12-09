"use dough";
// Literals, copies of earlier pixels and colors from the cache. From webp/lossless/decoder/{pixels,groups}.rs
import * as V from "dough";
import { int, load16, load32, load64, requires, rotl32, store32, swap32, u64, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { fail, roomToFill } from "../../picture.ts";
import { BitReader, Code, Groups, Shortcut } from "./codes.ts";
import { LENGTHS, LITERALS, NEIGHBORS, subsampled } from "./shared.ts";

/** How many pixels are read before the end of the data is looked for */
const STRETCH = 8192;
/** Bytes behind the image that may be scribbled on */
const SLACK = 32;

type Cache = Inline<Uint32Array, 2048>;

function remember(cache: Cache, mask: Int<0, 2047>, pixel: u32): void {
  "use inline";
  cache[(Math.imul(rotl32(swap32(pixel), 24), 0x1e35a7bd) >>> 21) & mask] = pixel;
}

function fill(pixels: Uint8Array, from: usize, to: usize, pixel: u32): void {
  const four = V.as8(V.splat32(V.simd128(), pixel));
  for (let at = from; at < to; at += 16) V.store(pixels, at, four);
}

/** The pixels from `from` to `to`, and a few more in front of them, which changes nothing. There is one to compare with before those. */
function rememberMany<W extends Width>(d: Cpu<W>, cache: Cache, mask: Int<0, 2047>, pixels: Uint8Array, from: usize, to: usize): void {
  "use noinline";
  const keys: Inline<Uint32Array, 8> = new Uint32Array(8);
  const argb = V.repeat(d, V.u8x16(2, 1, 0, 3, 6, 5, 4, 7, 10, 9, 8, 11, 14, 13, 12, 15));
  for (let at = to - ((to - from + d.bytes - 1) & -d.bytes); at + d.bytes <= pixels.length && at < to; at += d.bytes) {
    const some = V.load(d, pixels, at);
    if (V.isZero(V.xor(some, V.load(d, pixels, at - 4)))) continue;
    V.store(keys, 0, V.shr(V.mul(V.as32(V.shuffle(some, argb)), V.splat32(d, 0x1e35a7bd)), 21));
    for (let i = 0; i < d.bytes >> 2; i++) cache[keys[i] & mask] = load32(pixels, at + 4 * i);
  }
}

/** In bytes. It may repeat what it has just written. */
function copy(pixels: Uint8Array, at: usize, distance: usize, length: usize): void {
  if (distance === 4) return fill(pixels, at, at + length, load32(pixels, at - 4));
  const d = V.simd128(), end = at + length;
  let to = at, back = distance;
  for (; back < 16 && to < end; back *= 2) {
    V.store(pixels, to, V.load(d, pixels, to - back));
    to += back;
  }
  if (back >= length && length > 512) return void pixels.copyWithin(to, to - back, end - back);
  for (; to < end; to += 16) V.store(pixels, to, V.load(d, pixels, to - back));
}

class Coding {
  private readonly cache: Cache = new Uint32Array(2048);

  constructor(
    private readonly cacheBits: Int<0, 11>,
    private readonly groups: Groups,
    /** For each the index of its group, and above it up to where in a row of the image that goes on */
    private readonly tiles: Lasting<Uint8Array>,
    private readonly tileBits: Int<2, 14>,
  ) {}

  /**
   * The pixels from `from` to `to`, or more if a copy does not stop there. Where it got to. The reader has 8 bits at the start of a pixel.
   */
  private readRun<W extends Width, C extends Exact<boolean>>(
    d: Cpu<W>,
    caches: C,
    group: u16,
    roots: Uint8Array,
    packed: Uint32Array,
    reader: BitReader,
    pixels: Uint8Array,
    width: u16,
    from: usize,
    to: usize,
  ): usize {
    "use noinline";
    requires(roots.length >= 3 * Code.All && packed.length >= 128);
    const { cache, groups } = this, seconds = groups.seconds.subarray(groups.firstSeconds[group]), input = reader.bytes;
    requires(input.length >= 8);
    const shortcut = groups.shortcuts[group], constant = groups.constants[group], last = input.length - 8;
    const spare = 11 - this.cacheBits, mask = (2047 << spare) & 2047;
    let bits = reader.bits, count: u32 = reader.count, next: u32 = reader.next, at = from;
    const refill = (): void => {
      bits |= wrapU64(load64(input, Math.min(next, last)) << u64(count & 63));
      next = (next + ((63 - (count & 63)) >> 3)) >>> 0;
      count = (count | 56) >>> 0;
    };
    const skip = (some: Int<0, 31>): void => {
      bits >>= u64(some);
      count = (count - some) >>> 0;
    };
    const read = (code: Code, peeked: u64): u16 => {
      const at = code + int(peeked & 255n), length = roots[at], value = load16(roots, Code.All + 2 * at);
      if (length <= 8) return skip(length), value;
      const entry = seconds[value + ((int(bits & 0x7fffn) & ((1 << length) - 1)) >> 8)];
      skip(entry & 15);
      return entry >> 4;
    };
    const prefixed = (symbol: u8): u32 => {
      if (symbol < 4) return symbol + 1;
      const extra = ((symbol - 2) >> 1) & 31, value = ((2 + (symbol & 1)) << extra) + (int(bits & 0x7ffffn) & ((1 << extra) - 1)) + 1;
      skip(extra);
      return value >>> 0;
    };
    while (at < to) {
      const peeked = bits;
      let pixel = constant, symbol: u16 = 0;
      refill();
      if (shortcut === Shortcut.Packed) {
        const entry = packed[64 + int(peeked & 63n)];
        pixel = packed[int(peeked & 63n)];
        symbol = (entry >> 4) & 4095;
        skip(entry & 15);
      } else if ((symbol = read(Code.Green, peeked)) < LITERALS) {
        pixel = (pixel | (symbol << 8)) >>> 0;
        if (shortcut !== Shortcut.GreenOnly) {
          pixel = (pixel | read(Code.Red, bits)) >>> 0;
          pixel = (pixel | (read(Code.Blue, bits) << 16)) >>> 0;
          if (shortcut !== Shortcut.ConstantAlpha) {
            if (count < 23) refill();
            pixel = (pixel | (read(Code.Alpha, bits) << 24)) >>> 0;
          }
        }
      }
      if (symbol < LITERALS) {
        if (caches) remember(cache, mask, pixel);
      } else if (symbol >= LITERALS + LENGTHS) {
        pixel = cache[((symbol - LITERALS - LENGTHS) << spare) & 2047];
        // Only the zeros from the start are not where they belong.
        if (pixel === 0) cache[0] = 0;
      } else {
        const length = 4 * prefixed(symbol - LITERALS), prefix = read(Code.Distance, bits);
        if (count < 26) refill();
        const code = prefixed(prefix & 63), near = code <= 120 ? NEIGHBORS[code - 1] : 0;
        const distance = 4 * (code <= 120 ? Math.max((near >> 4) * width + 8 - (near & 15), 1) : code - 120);
        if (distance > at || at + length + SLACK > pixels.length) fail();
        if (distance < 32 || length > 128) copy(pixels, at, distance, length);
        else for (let i = at; i < at + length; i += d.bytes) V.store(pixels, i, V.load(d, pixels, i - distance));
        at += length;
        // The same pixels again leave the cache as it is, and what repeats counts the last time.
        const fresh = caches && distance > 4 ? Math.min(length >= distance ? length - distance : length, distance) : 0;
        if (fresh >= 32) rememberMany(d, cache, mask, pixels, at - fresh, at);
        else for (let i = at - fresh; i < at; i += 4) remember(cache, mask, load32(pixels, i));
        continue;
      }
      store32(pixels, at, pixel);
      at += 4;
    }
    reader.bits = bits;
    reader.count = count & 63;
    reader.next = next;
    return at;
  }

  read(reader: BitReader, width: u16, height: u16): Uint8Array {
    const wide = V.simd256();
    return wide !== null ? this.readWith(wide, reader, width, height) : this.readWith(V.simd128(), reader, width, height);
  }

  private readWith<W extends Width>(d: Cpu<W>, reader: BitReader, width: u16, height: u16): Uint8Array {
    const { groups, tileBits, tiles } = this, length = 4 * width * height, pixels = roomToFill(length + SLACK);
    const perRow = subsampled(width, tileBits);
    let x = 0, y = 0, at: usize = 0;
    reader.refill();
    while (at < length && !reader.isPastEnd) {
      for (const goal = Math.min(length, at + 4 * STRETCH); at < goal; ) {
        const row = y >> tileBits, tile = 4 * (row * perRow + (x >> tileBits)), group = load16(tiles, tile), start = at;
        const end = Math.min(goal, at + 4 * ((perRow === 1 ? (((row + 1) << tileBits) - y) * width : load16(tiles, tile + 2)) - x));
        const roots = groups.roots.subarray(3 * Code.All * group), packed = groups.packed.subarray(128 * group);
        if (groups.shortcuts[group] === Shortcut.Constant) {
          fill(pixels, at, (at = end), groups.constants[group]);
          remember(this.cache, (2047 << (11 - this.cacheBits)) & 2047, groups.constants[group]);
        } else if (this.cacheBits > 0) at = this.readRun(d, true, group, roots, packed, reader, pixels, width, at, end);
        else at = this.readRun(d, false, group, roots, packed, reader, pixels, width, at, end);
        for (x += (at - start) >>> 2; x >= width; x -= width) y++;
      }
    }
    return reader.isPastEnd ? fail() : pixels;
  }
}

function readCacheBits(reader: BitReader): Int<0, 11> {
  if (reader.read(1) === 0) return 0;
  const bits = reader.read(4);
  return bits >= 1 && bits <= 11 ? bits : fail();
}

function readWithOneGroup(reader: BitReader, cacheBits: Int<0, 11>, width: u16, height: u16): Uint8Array {
  return new Coding(cacheBits, new Groups(reader, cacheBits, new Uint8Array([1])), new Uint8Array(4), 14).read(reader, width, height);
}

/** The data of a transform, or the entropy image */
export function readSubimage(reader: BitReader, width: u16, height: u16): Uint8Array {
  return readWithOneGroup(reader, readCacheBits(reader), width, height);
}

/** There is some room behind the pixels. */
export function readImage(reader: BitReader, width: u16, height: u16): Uint8Array {
  const cacheBits = readCacheBits(reader);
  if (reader.read(1) === 0) return readWithOneGroup(reader, cacheBits, width, height);
  const bits = 2 + (reader.read(3) & 7), perRow = subsampled(width, bits), count = perRow * subsampled(height, bits);
  const tiles: Lasting<Uint8Array> = readSubimage(reader, perRow, subsampled(height, bits));
  const groupOf = (tile: int): u16 => tiles[4 * tile] * 256 + tiles[4 * tile + 1];
  let highest = 0;
  for (let i = 0; i < count; i++) highest = Math.max(highest, groupOf(i));
  const isUsed = new Uint8Array(highest + 1), kept = new Uint16Array(highest + 1);
  for (let i = 0; i < count; i++) isUsed[groupOf(i)] = 1;
  for (let group = 1; group <= highest; group++) kept[group] = kept[group - 1] + isUsed[group - 1];
  const groups = new Groups(reader, cacheBits, isUsed);
  for (let i = count - 1, column = perRow - 1, end = 0, after = -1; i >= 0; i--, column = column > 0 ? column - 1 : perRow - 1) {
    const group = groupOf(i);
    if (group !== after || column === perRow - 1) end = Math.min(width, (column + 1) << bits);
    after = group;
    store32(tiles, 4 * i, (kept[group] | (end << 16)) >>> 0);
  }
  return new Coding(cacheBits, groups, tiles, bits).read(reader, width, height);
}
