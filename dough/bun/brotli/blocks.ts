"use dough";
// What changes with the type of a block
import {
  and,
  as32,
  as8,
  at128,
  choose,
  eq,
  int,
  load,
  pick32,
  repeat,
  requires,
  shuffle,
  splat32,
  splat64,
  store,
  u64,
  wrapU64,
} from "dough";
import { isInside, load32, load64, partOf, store32, store64 } from "dough";
import type { Cpu } from "dough";
import { allTransforms, INDEX_BITS, OFFSETS, TRANSFORMS } from "./dictionary.ts";
import { shared, TRANSFORM_ROWS, WORD_LENGTHS } from "./work.ts";
import { LINK, lookUp } from "./codes.ts";
import { EXTRA, LEAST, Lengths } from "./format.ts";
import { COMMANDS, DISTANCE_TREES, WORK } from "./work.ts";

export function seldom(): void {
  "use cold";
}

export function below(bits: u64, count: u64): u64 {
  "use inline";
  return bits & wrapU64((1n << (count & 63n)) - 1n);
}

export function prepareWords(work: Uint8Array): void {
  requires(work.length >= WORK);
  work.set(allTransforms(), TRANSFORM_ROWS);
  for (let length = 0; length < 32; length++) store32(work, WORD_LENGTHS + 4 * length, ((OFFSETS[length] << 8) | INDEX_BITS[length]) >>> 0);
  shared.hasWords = true;
}

/** The same as `putWord`, but only if the case stays as it is and something is left */
export function putPlainWord<W extends Width>(
  d: Cpu<W>, work: Uint8Array, words: Uint8Array, out: Uint8Array, length: u32, address: u32,
): Int<-1, 300> {
  "use inline";
  requires(work.length >= WORK && words.length >= 32 && out.length >= 64);
  if (!isInside(length - 4, 21)) return -1;
  const place = load32(work, WORD_LENGTHS + 4 * length);
  const transform = address >>> (place & 15);
  if (transform >= TRANSFORMS) return -1;
  const row = partOf(work, TRANSFORM_ROWS + 32 * transform, 32);
  const from = (place >>> 8) + length * (address & ((1 << (place & 15)) - 1)) + row[18],
    left = length - row[19],
    start = row[16] & 7;
  if (row[20] !== 0 || left < 0 || !isInside(from, words.length - 31)) return -1;
  store64(out, 0, load64(row, 0));
  for (const i of [0, 16] as const) if (i === 0 || d.bytes === 16) store(out, start + i, load(d, words, from + i));
  store64(out, start + left, load64(row, 8));
  return start + left + row[17];
}

export class Blocks implements Value {
  types: Int<1, 256> = 1;
  typeTree: u32 = 0;
  lengthTree: u32 = 0;
  current: u8 = 0;
  /** The type before */
  previous: int = 1;
  left: int = 1 << 24;

  /** It says how many bits that took. */
  readLength(forest: Uint8Array, bits: u64): int {
    const entry = lookUp(forest, this.lengthTree, 8, bits);
    const code = Lengths.Block + ((entry >>> 16) & 31);
    this.left = LEAST[code] + int(below(bits >> u64(entry & 15), u64(EXTRA[code])) & 0xffffffn);
    return (entry & 15) + EXTRA[code];
  }
}

/** With where the tree for the distance is in place of the context */
export function copyCommands<W extends Width>(d: Cpu<W>, work: Uint8Array, from: u32, to: u32): void {
  requires(work.length >= WORK);
  const trees = repeat(d, load(at128(d), work, DISTANCE_TREES));
  for (let i = 0; i < to - from && i < 16384 && from + i + d.bytes <= work.length; i += d.bytes) {
    const entries = as32(load(d, work, from + i));
    const totals = and(pick32(entries, 0, 0, 2, 2), splat32(d, 255));
    const aimed = choose(as32(splat64(d, 0xffff0000n)), as32(shuffle(trees, as8(entries))), entries);
    store(work, COMMANDS + i, choose(eq(totals, splat32(d, LINK)), entries, aimed));
  }
}
