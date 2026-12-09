"use dough";
// From png/{chunk,header,decoder}.rs. No checksum is looked at.
import * as V from "dough";
import { load32, store32, swap32 } from "dough";
import { Result, Unpacker, Wrapping } from "../../zlib/unpack.ts";
import { ceilDiv, fail, guard, newBytes, Picture, Problem, roomToFill } from "../picture.ts";
import { unfilter } from "./filters.ts";

export const enum Chunk {
  Ihdr = 0x49484452,
  Plte = 0x504c5445,
  Idat = 0x49444154,
  Iend = 0x49454e44,
  Trns = 0x74524e53,
  Iccp = 0x69434350,
}
export const enum Colors {
  Gray = 0,
  Rgb = 2,
  Indexed = 3,
  GrayAlpha = 4,
  Rgba = 6,
}
const MOST_IN_PROFILE = 255 * 65519;
const CHANNELS = new Uint8Array([1, 0, 3, 1, 2, 0, 4]);
/** Where each pass starts and how it steps, across and down. The last is for an image that is not interlaced. */
const PASSES = new Uint8Array([0, 0, 8, 8, 4, 0, 8, 8, 0, 4, 4, 8, 2, 0, 4, 4, 0, 2, 2, 4, 1, 0, 2, 2, 0, 1, 1, 2, 0, 0, 1, 1]);
const OPAQUE = 0xff000000;
const NOTHING: Lasting<Uint8Array> = new Uint8Array(0);

class Reader {
  private at: usize = 0;
  type: u32 = 0;

  constructor(private readonly bytes: Lasting<Uint8Array>) {}

  take(length: u32): Lasting<Uint8Array> {
    if (this.at + length > this.bytes.length) fail();
    return this.bytes.subarray(this.at, (this.at += length));
  }

  /** Passes over the CRC of the chunk that has ended. The length of the next one */
  nextChunk(): u32 {
    const head = this.take(12), length = swap32(load32(head, 4));
    this.type = swap32(load32(head, 8));
    return length > 0x7fffffff ? fail() : length;
  }
}

function newUnpacker(): Unpacker {
  const unpacker = new Unpacker(Wrapping.Zlib, 0);
  unpacker.checksAdler32 = false;
  unpacker.keepsToWindow = true;
  return unpacker;
}

/** A stream that comes without its Adler-32 is lent one. */
function inflateProfile(data: Uint8Array): Lasting<Uint8Array> | null {
  const input = newBytes(data.length + 4);
  input.set(data);
  const profile = newUnpacker().all(input, MOST_IN_PROFILE, NOTHING);
  return typeof profile === "number" || profile.length === 0 ? null : profile;
}

const AHEAD = 128 << 10;

/** The stream that the IDAT chunks hold between them */
class Lines {
  private readonly unpacker = newUnpacker();
  private ahead: Lasting<Uint8Array> = NOTHING;

  constructor(
    private readonly reader: Reader,
    private input: Lasting<Uint8Array>,
    private readonly room: Lasting<Uint8Array>,
  ) {}

  private fill(line: Uint8Array): void {
    for (;;) {
      const result = this.unpacker.run(this.input, line, false);
      if (result === Result.BadData || result === Result.NeedsDictionary) fail();
      if (this.unpacker.written === line.length) return;
      if (result === Result.Ended) fail();
      if (result === Result.NeedsRoom) continue;
      let length: u32 = 0;
      while (length === 0 && ((length = this.reader.nextChunk()), this.reader.type === Chunk.Idat));
      this.input = this.reader.type === Chunk.Idat ? this.reader.take(length) : fail();
      this.unpacker.read = 0;
    }
  }

  /** The first of `count` that are as long */
  next(length: usize, count: u32): Lasting<Uint8Array> {
    if (this.ahead.length === 0) {
      this.ahead = this.room.subarray(0, length * Math.min(count, Math.trunc(this.room.length / length)));
      this.unpacker.written = 0;
      this.fill(this.ahead);
    }
    const line = this.ahead.subarray(0, length);
    this.ahead = this.ahead.subarray(length);
    return line;
  }

  finish(): void {
    this.unpacker.free();
  }
}

function rgbToRgba(rgb: Uint8Array, rgba: Uint8Array): void {
  const d = V.simd128(), order = V.u8x16(0, 1, 2, 128, 3, 4, 5, 128, 6, 7, 8, 128, 9, 10, 11, 128);
  let from = 0, to = 0;
  for (; from + 16 <= rgb.length; from += 12, to += 16) V.store(rgba, to, V.shuffle(V.load(d, rgb, from), order));
  for (; from + 3 <= rgb.length; from += 3, to += 4) store32(rgba, to, rgb[from] | (rgb[from + 1] << 8) | (rgb[from + 2] << 16));
}

function makeOpaque(rgba: Uint8Array): void {
  const d = V.simd128();
  let i = 0;
  for (; i + 16 <= rgba.length; i += 16) V.store(rgba, i, V.or(V.load(d, rgba, i), V.as8(V.splat32(d, OPAQUE))));
  for (; i < rgba.length; i += 4) rgba[i + 3] = 255;
}

class Decoder {
  readonly width: u32;
  readonly height: u32;
  private readonly depth: u8;
  private readonly colors: Colors;
  private readonly isInterlaced: boolean;
  private readonly reader: Reader;
  private palette: Lasting<Uint8Array> = NOTHING;
  private transparency: Lasting<Uint8Array> = NOTHING;
  private hasSeenProfile = false;
  private profile: Lasting<Uint8Array> | null = null;
  /** The color of each value of a sample of at most 8 bits */
  private readonly table: Inline<Uint32Array, 256> = new Uint32Array(256);
  /** For samples of less than 8 bits: the colors of the pixels of each byte, 32 bytes apart */
  private spread: Lasting<Uint8Array> = NOTHING;
  /** If the channels are bytes of the file: from where those of two pixels come, twice, and then what makes them opaque */
  private readonly picks: Inline<Uint8Array, 48> = new Uint8Array(48);
  private isPicked = false;

  constructor(bytes: Lasting<Uint8Array>) {
    this.reader = new Reader(bytes);
    const head = this.reader.take(29), colors = head[25], depth = head[24];
    this.width = swap32(load32(head, 16));
    this.height = swap32(load32(head, 20));
    if (swap32(load32(head, 8)) !== 13 || swap32(load32(head, 12)) !== Chunk.Ihdr) fail();
    if (colors > 6 || CHANNELS[colors] === 0 || head[26] !== 0 || head[27] !== 0 || head[28] > 1) fail();
    if (Math.min(this.width, this.height) === 0 || Math.max(this.width, this.height) > 0x7fffffff) fail();
    const least = colors === Colors.Gray || colors === Colors.Indexed ? 1 : 8, most = colors === Colors.Indexed ? 8 : 16;
    if (depth < least || depth > most || (depth & (depth - 1)) !== 0) fail();
    this.depth = depth;
    this.colors = colors as Colors;
    this.isInterlaced = head[28] === 1;
    if (Math.max(this.bytesIn(this.width), 4 * this.width) >= 0xffffffff) fail(Problem.TooManyPixels);
  }

  private bytesIn(width: u32): int {
    return Math.trunc((CHANNELS[this.colors] * this.depth * width + 7) / 8);
  }

  private takePalette(data: Lasting<Uint8Array>): void {
    if (this.colors !== Colors.Indexed) return;
    if (this.palette.length > 0 || data.length % 3 !== 0 || data.length === 0 || data.length > 768) fail();
    this.palette = data.subarray(0, 3 << this.depth);
  }

  private takeTransparency(data: Lasting<Uint8Array>): void {
    const fits =
      this.colors === Colors.Indexed ? 3 * data.length <= this.palette.length : data.length === 2 + 2 * this.colors && this.colors < 3;
    if (fits && this.transparency.length === 0) this.transparency = data;
  }

  private takeProfile(data: Lasting<Uint8Array>): void {
    const name = this.hasSeenProfile ? -1 : data.subarray(0, 80).indexOf(0);
    this.hasSeenProfile = true;
    if (name > 0 && name + 1 < data.length && data[name + 1] === 0) this.profile = inflateProfile(data.subarray(name + 2));
  }

  /** The data of the first IDAT */
  private readUntilData(): Lasting<Uint8Array> {
    for (;;) {
      const data = this.reader.take(this.reader.nextChunk()), type = this.reader.type;
      if (type === Chunk.Idat) return this.colors === Colors.Indexed && this.palette.length === 0 ? fail() : data;
      if (type === Chunk.Plte) this.takePalette(data);
      else if ((type & 0x20000000) === 0) fail();
      else if (type === Chunk.Trns) this.takeTransparency(data);
      else if (type === Chunk.Iccp && data.length > 0) this.takeProfile(data);
    }
  }

  private makeTable(): void {
    const { table, palette, transparency } = this;
    table.fill(OPAQUE);
    for (let i = 0; 3 * i < palette.length; i++) {
      const alpha = i < transparency.length ? transparency[i] : 255;
      table[i] = palette[3 * i] | (palette[3 * i + 1] << 8) | (palette[3 * i + 2] << 16) | (alpha << 24);
    }
    if (this.colors !== Colors.Gray || this.depth > 8) return;
    const most = 255 >> (8 - this.depth);
    for (let sample = 0; sample <= most; sample++) table[sample] |= sample * Math.trunc(255 / most) * 0x010101;
    if (transparency.length > 0) table[transparency[1] & most] &= ~OPAQUE;
  }

  private makeShortcuts(): void {
    const { colors, depth, picks, table } = this, bytes = depth >> 3, size = CHANNELS[colors] * bytes;
    const hasAlpha = colors === Colors.Rgba || colors === Colors.GrayAlpha, isGray = colors === Colors.Gray || colors === Colors.GrayAlpha;
    this.isPicked = depth >= 8 && colors !== Colors.Indexed && this.transparency.length === 0 && size !== 3;
    picks.fill(128, 0, 32);
    for (let i = 0; i < 8; i++) {
      const channel = i & 3, isMissing = channel === 3 && !hasAlpha;
      picks[i] = picks[24 + i] = size * (i >> 2) + (channel === 3 ? size - bytes : isGray ? 0 : bytes * channel);
      picks[32 + i] = picks[40 + i] = isMissing ? 255 : 0;
    }
    if (depth >= 8) return;
    this.spread = newBytes(256 * 32);
    for (let byte = 0, most = 255 >> (8 - depth); byte < 256; byte++)
      for (let k = 0; k * depth < 8; k++) store32(this.spread, 32 * byte + 4 * k, table[(byte >> (8 - depth * (k + 1))) & most]);
  }

  /** How many pixels it has done */
  private expandQuickly(row: Uint8Array, width: u32, out: Uint8Array): u32 {
    const { picks, spread } = this, d = V.simd128(), size = CHANNELS[this.colors] * (this.depth >> 3);
    let x: u32 = 0;
    if (this.isPicked) {
      const low = V.load(d, picks, 0), high = V.load(d, picks, 16), opaque = V.load(d, picks, 32);
      for (let at = 0; at + 2 * size + 16 <= row.length; at += 4 * size, x += 4)
        V.store(out, 4 * x, V.or(V.or(V.shuffle(V.load(d, row, at), low), V.shuffle(V.load(d, row, at + 2 * size), high)), opaque));
    } else if (spread.length >= 256 * 32) {
      for (let at = 0, inByte = Math.trunc(8 / this.depth); x + 8 <= width; x += inByte) {
        const from = 32 * row[at++];
        V.store(out, 4 * x, V.load(d, spread, from));
        V.store(out, 4 * x + 16, V.load(d, spread, from + 16));
      }
    }
    return x;
  }

  /** To every `step`th pixel of `out`. Samples of 16 bits lose their low byte. RGB of 8 bits has been given its alpha. */
  private expand(row: Uint8Array, width: u32, out: Uint8Array, step: u8): void {
    const { colors, depth, table, transparency: key } = this, done = step === 1 ? this.expandQuickly(row, width, out) : 0;
    const each = (color: (x: u32) => i32 | u32): void => {
      for (let x = done; x < width; x++) store32(out, 4 * step * x, color(x) >>> 0);
    };
    const alphaAt = (at: int): i32 => (key.length > 0 && key.every((byte, i) => row[at + i] === byte) ? 0 : 255 << 24);
    if (depth === 8 && colors === Colors.Rgb) {
      const clear = key.length > 0 ? (key[1] | (key[3] << 8) | (key[5] << 16) | OPAQUE) >>> 0 : 0;
      each(x => (load32(row, 4 * x) === clear ? clear - OPAQUE : load32(row, 4 * x)));
    } else if (colors === Colors.Rgba && depth === 8) each(x => load32(row, 4 * x));
    else if (colors === Colors.Rgba) each(x => row[8 * x] | (row[8 * x + 2] << 8) | (row[8 * x + 4] << 16) | (row[8 * x + 6] << 24));
    else if (colors === Colors.Rgb) each(x => row[6 * x] | (row[6 * x + 2] << 8) | (row[6 * x + 4] << 16) | alphaAt(6 * x));
    else if (colors === Colors.GrayAlpha) each(x => (row[(depth >> 2) * x] * 0x010101) | (row[(depth >> 2) * x + (depth >> 3)] << 24));
    else if (depth === 16) each(x => (row[2 * x] * 0x010101) | alphaAt(2 * x));
    else if (depth === 8) each(x => table[row[x]]);
    else each(x => table[(row[Math.trunc((x * depth) / 8)] >> (8 - depth - ((x * depth) & 7))) & (255 >> (8 - depth))]);
  }

  decode(): Picture {
    const data = this.readUntilData(), stride = 4 * this.width, image = roomToFill(stride * this.height);
    const isRgb = this.colors === Colors.Rgb && this.depth === 8, isRgba = this.colors === Colors.Rgba && this.depth === 8;
    const isInPlace = !this.isInterlaced && (isRgb || isRgba), longest = isRgb ? stride : this.bytesIn(this.width);
    const step = isRgb ? 4 : Math.max((CHANNELS[this.colors] * this.depth) >> 3, 1);
    const line = this.bytesIn(this.width) + 1, room = roomToFill(Math.max(line, Math.min(line * this.height, AHEAD)));
    const lines = new Lines(this.reader, data, room), rows = newBytes(3 * longest);
    this.makeTable();
    this.makeShortcuts();
    for (let pass = this.isInterlaced ? 0 : 7; pass < (this.isInterlaced ? 7 : 8); pass++) {
      const left = PASSES[4 * pass], top = PASSES[4 * pass + 1], across = PASSES[4 * pass + 2] || 1, down = PASSES[4 * pass + 3] || 1;
      const width = ceilDiv(Math.max(this.width - left, 0), across);
      const height = width === 0 ? 0 : ceilDiv(Math.max(this.height - top, 0), down);
      const length = isRgb ? 4 * width : this.bytesIn(width);
      const rowAt = (y: int): View<Uint8Array> => {
        const at = y < 0 ? 0 : longest * (1 + (y & 1));
        return isInPlace && y >= 0 ? image.subarray(y * stride, (y + 1) * stride) : rows.subarray(at, at + length);
      };
      for (let y = 0; y < height; y++) {
        const line = lines.next(this.bytesIn(width) + 1, height - y), row = rowAt(y);
        if (isRgb) rgbToRgba(line.subarray(1), row);
        unfilter(line[0], step, isRgb ? row : line.subarray(1), row, rowAt(y - 1));
        if (isRgb) makeOpaque(row);
        if (!isInPlace) this.expand(row, width, image.subarray((top + y * down) * stride + 4 * left), across);
      }
    }
    if (isInPlace && this.transparency.length > 0) this.expand(image, this.width * this.height, image, 1);
    lines.finish();
    return new Picture(image, this.width, this.height, this.profile);
  }
}

export function decodePng(bytes: Lasting<Uint8Array>, mostPixels: number): Picture {
  const decoder = new Decoder(bytes);
  guard(decoder.width, decoder.height, mostPixels);
  return decoder.decode();
}
