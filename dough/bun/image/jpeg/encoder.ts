"use dough";
"use on demand";
// From jpeg/{encoder,segment_writer,bit_writer,strips,sequential_encoder}.rs
import * as V from "dough";
import { check, ctz64, int, load32, popcount64, simd512, staleBytes, store32, store64, swap64, u64, widest, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { Output } from "../../lz/output.ts";
import { ceilDiv, newBytes, Problem } from "../picture.ts";
import type { Picture } from "../picture.ts";
import { GROUP, rgbaToYcc } from "./colors.ts";
import { checkSize, ICC_PROFILE, JFIF } from "./header.ts";
import type { Grid } from "./header.ts";
import { standardAc, standardDc } from "./huffman.ts";
import type { Spec } from "./huffman.ts";
import { Marker, NATURAL_ORDER, placeOf } from "./input.ts";
import { writeScans } from "./progressive-encoder.ts";
import { divisorsFor, forwardTransform } from "./transforms.ts";
import type { Divisors } from "./transforms.ts";

/** For luma, then chroma, row by row */
const STANDARD_QUANT = new Uint8Array([
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
]);
const ICC_SEGMENT = 65535 - 2 - 12 - 2;
const MCUS_IN_BATCH = 16;
export const AC_CLASS = 0x10;

function writeSegment(out: Output, marker: u8, head: u8[], rest: Uint8Array): void {
  const length = 2 + head.length + rest.length;
  out.append(new Uint8Array([0xff, marker, length >> 8, length & 255, ...head]));
  out.append(rest);
}

export function writeHuffmanTable(out: Output, number: u8, spec: Spec): void {
  writeSegment(out, Marker.Dht, [number, ...spec.counts], spec.symbols.subarray(0, spec.length));
}

/** An id and the numbers of the tables for each component */
export function writeScanHeader(out: Output, components: u8[], ss: u8, se: u8, ahAl: u8): void {
  writeSegment(out, Marker.Sos, [components.length >> 1, ...components], new Uint8Array([ss, se, ahAl]));
}

/** So many bytes may be stored between two calls of `makeRoom`. */
export const ROOM = 256 * 6 * MCUS_IN_BATCH;
export const MARGIN = 8;

export class BitWriter {
  /** What has not been stuffed yet. A store writes the 8 bytes that end with the last bit, so the first ones start before the data. */
  readonly bytes: Lasting<Uint8Array> = staleBytes(32768 + MARGIN);
  /** The last 64, the newest lowest */
  bits: u64 = 0n;
  /** Their number plus 7 */
  end: Int<0, 262143> = 7;

  constructor(private readonly out: Output) {}

  private flush(): void {
    const whole = (this.end - 7) >> 3;
    let rest = this.bytes.subarray(MARGIN, MARGIN + whole);
    for (let at = rest.indexOf(0xff); at >= 0; at = rest.indexOf(0xff)) {
      this.out.append(rest.subarray(0, at + 1));
      this.out.makeRoom(1);
      this.out.bytes[this.out.length++] = 0;
      rest = rest.subarray(at + 1);
    }
    this.out.append(rest);
    this.end -= 8 * whole;
  }

  /** At most 56 */
  put(bits: u64, count: u8): void {
    "use inline";
    this.bits = wrapU64(this.bits << u64(count & 63)) | bits;
    this.end = (this.end + count) & 0x3ffff;
    store64(this.bytes, this.end >> 3, swap64(wrapU64(this.bits << u64(~this.end & 7))));
  }

  makeRoom(): void {
    "use inline";
    if (this.end >= 8 * (32768 - ROOM)) this.flush();
  }

  /** Fills the last byte with ones. */
  finish(): void {
    this.put(0x7fn, 7);
    this.flush();
  }
}

/** How many extra bits it takes */
export function sizeOf(value: i16): Int<0, 31> {
  "use inline";
  return (32 - Math.clz32(Math.abs(value))) & 31;
}

export function extraBits(value: i16, size: Int<0, 31>): u16 {
  "use inline";
  return (value + (value >> 31)) & ~(-1 << size) & 0xffff;
}

/** From pixels to quantized blocks, one row of MCUs at a time */
export class Strips {
  readonly mcus: Grid;
  /** Without those that only pad MCUs */
  readonly lumaBlocks: Grid;
  private readonly stride: u32;
  private readonly planes: Lasting<Uint8Array>[];
  private readonly edge: Inline<Uint8Array, 512> = new Uint8Array(2 * 4 * GROUP);
  private readonly forLuma: Divisors;
  private readonly forChroma: Divisors;

  constructor(
    private readonly picture: Picture,
    quant: Uint8Array,
  ) {
    this.mcus = { wide: ceilDiv(picture.width, 16), high: ceilDiv(picture.height, 16) };
    this.lumaBlocks = { wide: ceilDiv(picture.width, 8), high: ceilDiv(picture.height, 8) };
    this.stride = (picture.width + GROUP - 1 - ((picture.width + GROUP - 1) % GROUP)) >>> 1;
    this.planes = [newBytes(32 * this.stride + 8), newBytes(8 * this.stride + 8), newBytes(8 * this.stride + 8)];
    this.forLuma = divisorsFor(quant.subarray(0, 64));
    this.forChroma = divisorsFor(quant.subarray(64));
  }

  /** Pads to whole MCUs by repeating the last pixel of each row and the last row of samples. */
  convert(mcuRow: u32): void {
    const { rgba, width, height } = this.picture, { stride, edge } = this;
    const top = 16 * mcuRow, rows = Math.min(16, height - top), pairs = (rows + 1) >> 1, whole = width - (width % GROUP);
    for (let pair = 0; pair < pairs; pair++) {
      const upper = rgba.subarray(4 * width * (top + 2 * pair));
      const lower = rgba.subarray(4 * width * Math.min(top + 2 * pair + 1, height - 1));
      const y = this.planes[0].subarray(4 * pair * stride);
      const cb = this.planes[1].subarray(pair * stride), cr = this.planes[2].subarray(pair * stride);
      rgbaToYcc(upper, lower, whole, y, 2 * stride, cb, cr);
      if (whole === width) continue;
      edge.set(upper.subarray(4 * whole, 4 * width));
      edge.set(lower.subarray(4 * whole, 4 * width), 4 * GROUP);
      for (let x = width - whole; x % 16 !== 0; x++) {
        store32(edge, 4 * x, load32(upper, 4 * width - 4));
        store32(edge, 4 * (GROUP + x), load32(lower, 4 * width - 4));
      }
      rgbaToYcc(edge, edge.subarray(4 * GROUP), GROUP, y.subarray(whole), 2 * stride, cb.subarray(whole >>> 1), cr.subarray(whole >>> 1));
    }
    for (const [i, plane] of this.planes.entries()) {
      const scale = i === 0 ? 2 : 1, length = scale * stride, filled = scale * pairs;
      for (let row = filled; row < 8 * scale; row++) plane.copyWithin(row * length, (filled - 1) * length, filled * length);
    }
  }

  /** The blocks from `x` on in row `y` of the strip */
  transform(component: Int<0, 2>, x: u32, y: Int<0, 1>, count: u32, blocks: Int16Array, masks: BigUint64Array, inPlanes: boolean): void {
    const stride = component === 0 ? 2 * this.stride : this.stride, samples = this.planes[component].subarray(8 * (y * stride + x));
    if (component === 0) forwardTransform(samples, stride, count, this.forLuma, blocks, masks, inPlanes);
    else forwardTransform(samples, stride, count, this.forChroma, blocks, masks, inPlanes);
  }
}

/** For each symbol: the code with room for the extra bits, above five bits for the length of both. AC, then DC, for luma, then chroma */
function spacedCodes(): Inline<Uint32Array, 1024> {
  const codes: Inline<Uint32Array, 1024> = new Uint32Array(1024);
  const put = (at: u16, size: u8, code: u32, length: u8): void => void (codes[at] = (code << (size + 5)) | (length + size));
  for (const number of [0, 1] as const) {
    standardAc(number).forEachCode((symbol, code, length) => put(512 * number + symbol, symbol & 15, code, length));
    standardDc(number).forEachCode((symbol, code, length) => put(512 * number + 256 + (symbol & 15), symbol & 15, code, length));
  }
  return codes;
}

const BLOCKS_IN_BATCH = 6 * MCUS_IN_BATCH;

/** By position in zigzag order: itself, the one before, and where its first byte is. Then what spreads 16 bytes over as many lanes */
const ORDERS: Inline<Uint8Array, 256> = new Uint8Array(256);
for (let k = 0; k < 64; k++) [ORDERS[k], ORDERS[64 + k], ORDERS[128 + k], ORDERS[192 + k]] = [k, (k + 63) & 63, 2 * placeOf(k), k >> 2];
/** It has no bits. */
const NO_CODE = 1023;

class Batch {
  readonly blocks: Lasting<Int16Array> = new Int16Array(8192);
  readonly masks: Inline<BigUint64Array, 128> = new BigUint64Array(128);
  /** In the order of the file: the place of each block, or of an empty one, and the difference of its coefficient 0 */
  readonly places: Inline<Uint8Array, 128> = new Uint8Array(128);
  readonly differences: Inline<Int16Array, 128> = new Int16Array(128);
  readonly codes = spacedCodes();
  /** The place of a code, and in the upper half the extra bits */
  private readonly tokens: Lasting<Uint32Array> = new Uint32Array(simd512() === null ? 0 : 8256);

  /** How many there are. All coefficients of a block are looked at together, so there is no guessing how many it has. */
  private makeTokens(d: Cpu<512, "avx2" | "avx512">, count: Int<0, 128>): Int<0, 8191> {
    const { blocks, masks, places, differences, tokens } = this, order = (i: u8): U8<512> => V.load(d, ORDERS, 64 * i);
    const positions = order(0), before = order(1), firstBytes = order(2), spread = order(3);
    check(blocks.length >= 8192 && tokens.length >= 8256);
    let length: Int<0, 8191> = 0;
    const push = (at: u16, extra: u16): void => {
      tokens[length] = (at | (extra << 16)) >>> 0;
      length = (length + 1) & 8191;
    };
    for (let i = 0; i < count; i++) {
      const place = places[i] & 127, table = place >= 4 * MCUS_IN_BATCH && place < BLOCKS_IN_BATCH ? 512 : 0, difference = differences[i];
      push(table + 256 + sizeOf(difference), extraBits(difference, sizeOf(difference)));
      const found = masks[place] & 0xfffffffffffffffen, many = popcount64(found), at = V.compress(d, positions, found);
      // Behind the last one are zeros, of which one comes around.
      const runs = V.subSaturated(at, V.add(V.permute8(d, at, before), V.splat8(d, 1))), bytes = V.compress(d, firstBytes, found);
      const low = V.as8(V.load(d, blocks, 64 * place)), high = V.as8(V.load(d, blocks, 64 * place + 32));
      if (V.isZero(V.and(runs, V.splat8(d, 0xf0)))) {
        for (let done = 0, some = spread; done < many; done += 16, some = V.add(some, V.splat8(d, 16))) {
          const index = V.or(V.permute8(d, bytes, some), V.as8(V.splat32(d, 0x01000000)));
          const value = V.shrSigned(V.as32(V.permute8x2(d, low, high, index)), 16);
          const sign = V.shrSigned(value, 31), less = V.add(value, sign);
          const size = V.sub(V.shr(V.floatBits(V.xor(less, sign)), 23), V.splat32(d, 126));
          const extra = V.andNot(less, V.shlEach32(d, V.splat32(d, 0xffffffff), size));
          const run = V.and(V.shl(V.as32(V.permute8(d, runs, some)), 4), V.splat32(d, 0xf0));
          V.store(tokens, (length + done) & 8191, V.or(V.or(V.shl(extra, 16), run), V.or(size, V.splat32(d, table))));
        }
        length = (length + many) & 8191;
      } else {
        for (let left = found, next = 1; left !== 0n; left &= wrapU64(left - 1n)) {
          const k = ctz64(left), value = blocks[64 * place + placeOf(k)], size = sizeOf(value);
          for (; k - next > 15; next += 16) push(table + 0xf0, 0);
          push(table + ((16 * (k - next) + size) & 255), extraBits(value, size));
          next = k + 1;
        }
      }
      tokens[length] = table;
      length = (length + 1 - int(found >> 63n)) & 8191;
    }
    tokens[length] = NO_CODE;
    return length;
  }

  writeAtOnce(d: Cpu<512, "avx2" | "avx512">, w: BitWriter, count: Int<0, 128>): void {
    const length = this.makeTokens(d, count), { tokens, codes } = this, bytes = w.bytes;
    check(bytes.length >= 32768 + MARGIN && tokens.length >= 8256);
    let bits = w.bits, end: u32 = w.end;
    for (let i = 0; i < length; i += 2) {
      for (const token of [tokens[i], tokens[i + 1]] as const) {
        const code = codes[token & 1023];
        bits = wrapU64(bits << u64(code & 31)) | u64((code >>> 5) | (token >>> 16));
        end = (end + (code & 31)) >>> 0;
      }
      store64(bytes, (end >>> 3) & 32767, swap64(wrapU64(bits << u64(~end & 7))));
    }
    w.bits = bits;
    w.end = end & 0x3ffff;
    w.makeRoom();
  }

  /** There are no more than 56 bits between two stores: two codes of up to 26, or one with EOB and the next one for DC. */
  write<W extends Width>(d: Cpu<W>, w: BitWriter, count: Int<0, 128>): void {
    const { blocks, masks, places, differences, codes } = this, bytes = w.bytes;
    check(bytes.length >= 32768 + MARGIN && blocks.length >= 8192);
    let bits = w.bits, end: u32 = w.end;
    const add = (at: Int<0, 1023>, extra: u16): void => {
      const code = codes[at];
      bits = wrapU64(bits << u64(code & 31)) | u64((code >>> 5) | extra);
      end = (end + (code & 31)) >>> 0;
    };
    const store = (): void => store64(bytes, (end >>> 3) & 32767, swap64(wrapU64(bits << u64(~end & 7))));
    for (let i = 0; i < count; i++) {
      const place = places[i] & 127, table = place >= 4 * MCUS_IN_BATCH && place < BLOCKS_IN_BATCH ? 512 : 0, difference = differences[i];
      add(table + 256 + sizeOf(difference), extraBits(difference, sizeOf(difference)));
      store();
      let left = masks[place] & 0xfffffffffffffffen, next = 1;
      const addNext = (): void => {
        "use inline";
        const k = ctz64(left), value = blocks[64 * place + placeOf(k)], size = sizeOf(value);
        let run = k - next;
        for (; run > 15; run -= 16) add(table + 0xf0, 0), store();
        add(table + ((16 * run + size) & 255), extraBits(value, size));
        next = k + 1;
        left &= wrapU64(left - 1n);
      };
      while (left !== 0n) {
        addNext();
        if (left === 0n) break;
        addNext();
        store();
      }
      if (next !== 64) add(table, 0);
    }
    store();
    w.bits = bits;
    w.end = end & 0x3ffff;
    w.makeRoom();
  }
}

function writeScan(out: Output, strips: Strips): void {
  for (const number of [0, 1] as const) {
    writeHuffmanTable(out, number, standardDc(number));
    writeHuffmanTable(out, AC_CLASS + number, standardAc(number));
  }
  writeScanHeader(out, [1, 0x00, 2, 0x11, 3, 0x11], 0, 63, 0);
  const { mcus, lumaBlocks } = strips, w = new BitWriter(out), batch = new Batch(), predictions = new Int16Array(3);
  const { blocks, masks, places, differences } = batch, atOnce = simd512();
  const transform = (component: Int<0, 2>, x: u32, y: Int<0, 1>, count: u32, at: u8): void =>
    strips.transform(component, x, y, count, blocks.subarray(64 * at), masks.subarray(at), false);
  const note = (nth: u8, component: Int<0, 2>, at: Int<0, 127>): void => {
    places[nth] = at;
    differences[nth] = blocks[64 * at] - predictions[component];
    predictions[component] = blocks[64 * at];
  };
  for (let mcuRow = 0; mcuRow < mcus.high; mcuRow++) {
    strips.convert(mcuRow);
    for (let first = 0; first < mcus.wide; first += MCUS_IN_BATCH) {
      const count = Math.min(MCUS_IN_BATCH, mcus.wide - first);
      for (const row of [0, 1] as const) {
        transform(0, 2 * first, row, 2 * count, 2 * MCUS_IN_BATCH * row);
        transform(1 + row, first, 0, count, MCUS_IN_BATCH * (4 + row));
      }
      for (let mcu = 0; mcu < count; mcu++) {
        for (let i = 0; i < 4; i++) {
          const x = 2 * mcu + (i & 1), isInside = 2 * first + x < lumaBlocks.wide && 2 * mcuRow + (i >> 1) < lumaBlocks.high;
          if (isInside) note(6 * mcu + i, 0, 2 * MCUS_IN_BATCH * (i >> 1) + x);
          else (places[6 * mcu + i] = BLOCKS_IN_BATCH), (differences[6 * mcu + i] = 0);
        }
        note(6 * mcu + 4, 1, 4 * MCUS_IN_BATCH + mcu);
        note(6 * mcu + 5, 2, 5 * MCUS_IN_BATCH + mcu);
      }
      if (atOnce !== null) batch.writeAtOnce(atOnce, w, 6 * count);
      else widest(d => batch.write(d, w, 6 * count));
    }
  }
  w.finish();
}

/** What `tj3Compress8()` writes with 4:2:0 subsampling */
export function encodeJpeg(picture: Picture, quality: u8, isProgressive: boolean): Uint8Array {
  const { width, height, profile } = picture;
  checkSize(width, height, Problem.EncodeFailed);
  const out = new Output();
  out.makeRoom(1024 + Math.trunc((width * height) / 4));
  out.append(new Uint8Array([0xff, Marker.Soi]));
  writeSegment(out, Marker.App0, [...JFIF], new Uint8Array([1, 1, 0, 0, 1, 0, 1, 0, 0]));
  const segments = ceilDiv(profile?.length ?? 0, ICC_SEGMENT);
  for (let i = 0; profile !== null && segments <= 255 && i < segments; i++)
    writeSegment(out, Marker.App2, [...ICC_PROFILE, i + 1, segments], profile.subarray(i * ICC_SEGMENT, (i + 1) * ICC_SEGMENT));
  const level = Math.max(1, Math.min(quality, 100)), scale = level < 50 ? Math.trunc(5000 / level) : 200 - 2 * level;
  const quant = new Uint8Array(128);
  for (let i = 0; i < 128; i++)
    quant[i] = Math.max(1, Math.min(Math.trunc((STANDARD_QUANT[(i & 64) + NATURAL_ORDER[i & 63]] * scale + 50) / 100), 255));
  for (const number of [0, 1] as const) writeSegment(out, Marker.Dqt, [number], quant.subarray(64 * number, 64 * number + 64));
  const size: u8[] = [8, (height >> 8) & 255, height & 255, (width >> 8) & 255, width & 255];
  writeSegment(out, isProgressive ? Marker.Sof2 : Marker.Sof0, size, new Uint8Array([3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]));
  const strips = new Strips(picture, quant);
  if (isProgressive) writeScans(out, strips);
  else writeScan(out, strips);
  out.append(new Uint8Array([0xff, Marker.Eoi]));
  return out.bytes.slice(0, out.length);
}
