"use dough";
// Pixels to symbols to bits. From webp/lossless/encoder/image.rs
import { requires, u64, wrapU64 } from "dough";
import { roomFor } from "../../../picture.ts";
import { subsampled } from "../shared.ts";
import { cheapestCopies } from "./cheapest.ts";
import { Coding, greedy, keyOf, Pixels, runs } from "./copies.ts";
import type { CacheBits, Copies } from "./copies.ts";
import { addCopy, At, distanceCode, extraBitsIn, extraBitsOf, lengthOf, prefixOf, startOf } from "./entropy.ts";
import { Groups, TileHistograms } from "./groups.ts";
import { findMatches, keepNear, Quality } from "./matches.ts";
import { Tiles } from "./tiles.ts";
import type { TileBits } from "./tiles.ts";
import { BitWriter, CodeWriter } from "./writer.ts";

const ONE_TILE = 14;

/** `histogram` is that of the first attempt, and used up. */
function improved(first: Coding, histogram: Uint32Array, pixels: Pixels, matches: Uint32Array): Coding {
  const second = Coding.with(pixels, cheapestCopies(pixels, matches, first, histogram), first.cacheBits, histogram);
  return second.cost < first.cost ? second : first;
}

function bestCoding(pixels: Pixels, matches: Uint32Array, quality: Quality, histogram: Uint32Array): Coding {
  const byRuns = Coding.withBestCache(pixels, runs(pixels.argb, pixels.width), histogram);
  const byMatches = Coding.withBestCache(pixels, greedy(matches), histogram);
  if (byRuns.cost < byMatches.cost) return byRuns;
  return quality === Quality.Palette ? byMatches : improved(byMatches, histogram, pixels, matches);
}

/** `enter` gets the column and row of the tile in which the next piece starts. */
function eachPiece(
  pixels: Pixels,
  copies: Copies,
  tileBits: Int<2, 14>,
  enter: (column: int, row: int) => void,
  alone: (from: usize, to: usize) => void,
  copied: (length: u32, distanceCode: u32) => void,
): void {
  "use inline";
  const width = Math.max(pixels.width, 1);
  let x = 0, y = 0;
  copies.each(
    pixels.argb.length,
    (from, to) => {
      for (let start = from; start < to; ) {
        const end = Math.min(start + Math.min(width, ((x >> tileBits) + 1) << tileBits) - x, to);
        enter(x >> tileBits, y >> tileBits);
        alone(start, end);
        x += end - start;
        start = end;
        if (x === width) [x, y] = [0, y + 1];
      }
    },
    (length, distance) => {
      enter(x >> tileBits, y >> tileBits);
      copied(length, distanceCode(distance, pixels.width));
      x += length;
      if (x >= width) [x, y] = [x % width, y + Math.trunc(x / width)];
    },
  );
}

function writeAlone(pixels: Pixels, from: usize, to: usize, cacheBits: CacheBits, words: Uint32Array, w: BitWriter): void {
  requires(words.length >= At.End);
  const argb = pixels.argb.subarray(from, to), needed = pixels.needed.subarray(from, to);
  for (let i = 0; i < argb.length; i++) {
    const pixel = argb[i];
    if (needed[i] <= cacheBits) {
      const word = words[At.Cache + keyOf(pixel, cacheBits)];
      w.put(u64(word & 0xffff), (word >>> 16) & 15);
      continue;
    }
    const green = words[At.Green + ((pixel >>> 8) & 255)], red = words[At.Red + ((pixel >>> 16) & 255)];
    const blue = words[At.Blue + (pixel & 255)], alpha = words[At.Alpha + (pixel >>> 24)];
    w.put(u64((green & 0xffff) | ((red & 0x7fff) << ((green >>> 16) & 15))), ((green >>> 16) & 15) + ((red >>> 16) & 15));
    w.put(u64((blue & 0xffff) | ((alpha & 0x7fff) << ((blue >>> 16) & 15))), ((blue >>> 16) & 15) + ((alpha >>> 16) & 15));
  }
}

function writePrefixed(number: u32, words: Uint32Array, w: BitWriter): void {
  const word = words[prefixOf(number)], length = (word >>> 16) & 15, extra = extraBitsOf(number);
  w.put(u64(word & 0xffff) | wrapU64(u64((number - 1) & ((1 << extra) - 1)) << u64(length)), length + extra);
}

/** `groupAt` tells where in `words` those for a tile start. */
function writePixels(
  pixels: Pixels,
  { cacheBits, copies }: Coding,
  tileBits: Int<2, 14>,
  words: Uint32Array,
  groupAt: (column: int, row: int) => int,
  w: BitWriter,
): void {
  let start = 0;
  eachPiece(
    pixels,
    copies,
    tileBits,
    (column, row) => void (start = groupAt(column, row)),
    (from, to) => writeAlone(pixels, from, to, cacheBits, words.subarray(start), w),
    (length, code) => {
      writePrefixed(length, words.subarray(start + At.Length), w);
      writePrefixed(code, words.subarray(start + At.Distance), w);
    },
  );
}

/** Replaces the count of each symbol by its word. How many bits the pixels are going to take */
function writeCodes(histograms: Uint32Array, cacheBits: CacheBits, w: BitWriter): int {
  const codes = new CodeWriter();
  let bits = 0;
  for (let at = 0; at < histograms.length; at += At.End) {
    bits += extraBitsIn(histograms.subarray(at));
    for (let part = 0; part < 5; part++)
      bits += codes.write(histograms.subarray(at + startOf(part), at + startOf(part) + lengthOf(part, cacheBits)), w);
  }
  return bits;
}

/** The parameters of a transform, or the groups of the tiles */
export function writeSubimage(argb: Lasting<Uint32Array>, width: u16, quality: Quality, w: BitWriter): void {
  const pixels = new Pixels(argb, width, 0), histogram = new Uint32Array(At.End);
  const coding = bestCoding(pixels, findMatches(argb, width, quality), quality, histogram);
  histogram.fill(0);
  eachPiece(
    pixels,
    coding.copies,
    ONE_TILE,
    (column, row) => {},
    (from, to) => pixels.count(from, to, 0, histogram),
    (length, code) => addCopy(histogram, length, code),
  );
  w.flag(false);
  w.makeRoom(writeCodes(histogram, 0, w));
  writePixels(pixels, coding, ONE_TILE, histogram, (column, row) => 0, w);
}

export function writeTiles(tiles: Tiles, quality: Quality, w: BitWriter): void {
  w.append(tiles.bits - 2, 3);
  writeSubimage(tiles.pixels, tiles.perRow, quality, w);
}

function tileHistograms(pixels: Pixels, { cacheBits, copies }: Coding, height: u16, bits: TileBits): TileHistograms {
  const made = new TileHistograms(cacheBits), perRow = subsampled(pixels.width, bits), all = new Uint32Array(roomFor(At.End * perRow, 4));
  let start = 0;
  const enter = (column: int, row: int): void => {
    while (made.tiles.length < row * perRow) for (let at = 0; at < all.length; at += At.End) made.push(all.subarray(at, at + At.End));
    start = At.End * column;
  };
  eachPiece(
    pixels,
    copies,
    bits,
    enter,
    (from, to) => pixels.count(from, to, cacheBits, all.subarray(start)),
    (length, code) => addCopy(all.subarray(start), length, code),
  );
  enter(0, subsampled(height, bits));
  return made;
}

/** A stream that has everything but the pixels */
class Unfinished {
  /** With words for counts */
  private readonly groups: Groups;
  private readonly missingBits: int;

  constructor(
    private readonly w: BitWriter,
    private readonly pixels: Pixels,
    private readonly coding: Coding,
    height: u16,
    private readonly tileBits: TileBits,
    quality: Quality,
  ) {
    const { cacheBits } = coding, groups = new Groups(tileHistograms(pixels, coding, height, tileBits), quality);
    w.flag(cacheBits > 0);
    if (cacheBits > 0) w.append(cacheBits, 4);
    w.flag(groups.histograms.length > At.End);
    if (groups.histograms.length > At.End) {
      const tiles = new Tiles(pixels.width, height, tileBits);
      for (let i = 0; i < tiles.pixels.length; i++) tiles.pixels[i] = groups.ofTiles[i] << 8;
      tiles.merge();
      writeTiles(tiles, quality, w);
    }
    this.missingBits = writeCodes(groups.histograms, cacheBits, w);
    this.groups = groups;
  }

  get finishedLength(): int {
    return this.w.lengthWith(this.missingBits);
  }

  finish(): Uint8Array {
    const { groups, pixels, tileBits, w } = this, perRow = subsampled(pixels.width, tileBits);
    w.makeRoom(this.missingBits);
    writePixels(pixels, this.coding, tileBits, groups.histograms, (column, row) => At.End * groups.ofTiles[row * perRow + column], w);
    return w.finish();
  }
}

/** Adds the image that comes last in a stream. `triesNearCopies` is to see what comes of copying from nearby only. */
export function finishWith(
  w: BitWriter,
  pixels: Pixels,
  height: u16,
  tileBits: TileBits,
  quality: Quality,
  triesNearCopies: boolean,
): Uint8Array {
  const matches = findMatches(pixels.argb, pixels.width, quality), histogram = new Uint32Array(At.End);
  const coding = bestCoding(pixels, matches, quality, histogram);
  if (!triesNearCopies) return new Unfinished(w, pixels, coding, height, tileBits, quality).finish();
  const first = new Unfinished(w.copy(), pixels, coding, height, tileBits, quality);
  keepNear(matches, pixels.argb, pixels.width);
  const near = improved(Coding.withBestCache(pixels, greedy(matches), histogram), histogram, pixels, matches);
  const second = new Unfinished(w, pixels, near, height, tileBits, quality);
  return (second.finishedLength < first.finishedLength ? second : first).finish();
}
