"use dough";
"use on demand";
// Literals that have a prefix code. More lanes start at a guess, fall in step with the codes, and count from where they are met. From highway/unzstd/literals.rs
import { and, as32, as8, at128, ctz64, int, lane, load, load16, load32, load64, opaque, or, pack32, partOf, requires, shl, shr, shuffle } from "dough";
import { simd128, simd256, splat16, splat32, store, store16, store32, sum8, topBits, topBits32, u64, u8x16, unzip64, widest } from "dough";
import { simd512, willWrite, withAvx512, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { placesToSqueeze, squeeze8, squeezeSeconds } from "../simd/squeeze.ts";
import { bitsAt, bitsBelowMark } from "./fse.ts";
import { Weights } from "./weights.ts";
import { BLOCK, FIRST, PAIRS, PER_LANE, POSITIONS, SINGLES, STAGE, WORK } from "./work.ts";

type Four<T> = [T, T, T, T];
type Eight<T> = [T, T, T, T, T, T, T, T];
type Lane = Int<0, 7>;
const LOADED = 57;
const MOST_ROUNDS = 48;
/** Single literals are put down backwards, from there on, each with its length in the place of the next. */
const TOP = 1016;
/** Positions are numbers of bits from there. */
const ORIGIN = BLOCK - 8;
/** An entry has the length and the literal. One for pairs: the length with a mark, this if there are two, the first, and the second. */
const TWO = 0x8000;
const MARK = 0x80;

/** With fewer in four streams, nothing pays that takes time to prepare. */
const FEW = 1200;

class Progress implements Value {
  /** How many bits are unread, and down to where it goes */
  unread: int = 0;
  limit: int = 0;
  start: int = 0;
  /** In the output if it is the first of its stream, or else apart */
  at: int = 0;
  end: int = 0;
  /** How many entries came first. Pairs are kept at `FIRST`. */
  kept: int = 0;
  isDone = false;
}

export class Tree {
  readonly weights = new Weights();
  hasWeights = false;
  /** How many bits are looked up. 0 if there is no table. */
  width: Int<0, 12> = 0;
  hasPairs = false;
  readonly lengths: Inline<Uint8Array, 256> = new Uint8Array(256);
  readonly lanes: Progress[] = [0, 1, 2, 3, 4, 5, 6, 7].map(() => new Progress());
}

function fill<W extends Width>(d: Cpu<W>, tree: Tree, work: Uint8Array): void {
  requires(work.length >= WORK);
  const { weights, width } = tree;
  willWrite(work);
  let at: Int<0, 8191> = 0;
  for (let weight = 1; weight <= weights.log; weight++) {
    const length = (weights.log + 1 - weight) & 15;
    const size = (2 << ((width - length) & 15)) & 8191,
      end = weights.ends[weight] & 4095;
    for (const isShort of [true, false] as const) {
      for (let i = isShort === size <= d.bytes ? 256 * weight : end; i < end; i++, at = (at + size) & 8191) {
        const symbol = weights.symbols[i];
        const entry = splat16(d, (symbol << 8) | length);
        tree.lengths[symbol] = length;
        if (isShort) store(work, SINGLES + at, entry);
        else for (let k = 0; k < size; k += d.bytes) store(work, SINGLES + at + k, entry);
      }
    }
  }
}

/** What can follow a code depends only on its length. */
function addPairs<W extends Width>(d: Cpu<W>, tree: Tree, work: Uint8Array): void {
  requires(work.length >= WORK);
  const { weights, width } = tree;
  willWrite(work);
  let at = 0;
  for (let weight = 1; weight <= weights.log; weight++) {
    const length = weights.log + 1 - weight;
    const left = (width - length) & 15;
    if (weights.countOf(weight) === 0) continue;
    for (let k = 0; k < 1 << left; k++) {
      const second = load16(work, SINGLES + 2 * ((k << length) & 4095));
      store32(work, STAGE + 4 * (k & 2047), MARK + length + ((second & 15) <= left ? (((second >> 8) << 24) | (second & 15) | TWO) >>> 0 : 0));
    }
    for (let i = 256 * weight; i < weights.ends[weight]; i++, at += 4 << left) {
      const first = splat32(d, weights.symbols[i & 4095] << 16);
      for (let k = 0; k < 4 << left; k += d.bytes) store(work, PAIRS + ((at + k) & 16383), or(as32(load(d, work, STAGE + (k & 8191))), first));
    }
  }
  tree.hasPairs = true;
}

function widen(tree: Tree, work: Uint8Array, to: Int<0, 12>): void {
  requires(work.length >= WORK);
  tree.width = to;
  tree.hasPairs = false;
  widest(d => fill(d, tree, work));
}

/** How long the description is, or -1 */
export function readTable(tree: Tree, input: Uint8Array): int {
  const used = tree.weights.read(input);
  tree.width = 0;
  tree.hasWeights = used >= 0;
  return used;
}

function lookUp<W extends Width, L extends Exact<int>, B extends Exact<int>, P extends Exact<boolean>>(
  d: Cpu<W>,
  lanes: L,
  bits: B,
  inPairs: P,
  work: Uint8Array,
  rounds: Int<0, 200>,
): void {
  "use noinline";
  requires(work.length >= WORK);
  willWrite(work);
  const steps = bits === 11 ? 5 : 4;
  const numbers: Eight<Lane> = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let at = 0; at < steps * rounds; at += steps) {
    const stage = partOf(work, STAGE + (inPairs ? 4 * (at & 255) : TOP - 5 - at), 8 * PER_LANE);
    let words = numbers.map(i => {
      const lowest = load32(work, POSITIONS + 4 * i);
      return i < lanes ? opaque(wrapU64(load64(work, ORIGIN + ((lowest >>> 3) & 0x1ffff)) << u64(~lowest & 7)) | 1n) : 0n;
    }) as Eight<u64>;
    for (const step of [0, 1, 2, 3, 4] as const) {
      if (step >= steps) break;
      words = words.map((word, i) => {
        if (i >= lanes) return word;
        const index = int(bits === 11 ? word >> 53n : word >> 52n);
        const entry = inPairs ? load32(work, PAIRS + 4 * index) : load16(work, SINGLES + 2 * index);
        if (inPairs) store32(stage, 4 * step + PER_LANE * i, entry);
        else store16(stage, 4 - step + PER_LANE * i, entry & 0xffff);
        return opaque(wrapU64(word << u64(entry & 63)));
      }) as Eight<u64>;
    }
    for (const i of [0, 1, 2, 3, 4, 5, 6, 7] as const)
      if (i < lanes) store32(work, POSITIONS + 4 * i, (load32(work, POSITIONS + 4 * i) - ctz64(words[i])) >>> 0);
  }
}

function lookUpAll<W extends Width, P extends Exact<boolean>>(d: Cpu<W>, lanes: int, width: int, inPairs: P, work: Uint8Array, rounds: Int<0, 200>): void {
  requires(work.length >= WORK);
  if (width === 11) lanes === 8 ? lookUp(d, 8, 11, inPairs, work, rounds) : lookUp(d, 4, 11, inPairs, work, rounds);
  else lanes === 8 ? lookUp(d, 8, 12, inPairs, work, rounds) : lookUp(d, 4, 12, inPairs, work, rounds);
}

/** As `accept` */
function acceptSingles<W extends Width>(d: Cpu<W>, tree: Tree, work: Uint8Array, which: Lane, looked: Int<0, 1000>, into: Uint8Array): boolean {
  requires(work.length >= WORK);
  const it = tree.lanes[which], small = at128(d), top = STAGE + PER_LANE * which + TOP;
  let count = looked;
  let unread = (load32(work, POSITIONS + 4 * which) | 0) + LOADED;
  it.isDone = unread < it.limit;
  while (unread < it.limit && count > 0) unread += tree.lengths[work[top - --count]];
  if (it.kept < 0) it.kept = count;
  const { at, end } = it, order = u8x16(15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0);
  if (at < 0 || at + count > end || end + 16 > into.length) return false;
  const behind = load(small, into, end);
  for (let i = 0; i < count; i += 16) store(into, at + i, shuffle(load(small, work, top - 15 - i), order));
  store(into, end, behind);
  it.unread = unread;
  it.at = at + count;
  return true;
}

/** Takes what has been looked up, as far as it is within the limit. Whether there was room. */
function accept<W extends Width>(d: Cpu<W>, tree: Tree, work: Uint8Array, which: Lane, looked: Int<0, 240>, into: Uint8Array): boolean {
  requires(work.length >= WORK);
  const it = tree.lanes[which];
  const stage = STAGE + PER_LANE * which;
  let count = looked;
  let unread = (load32(work, POSITIONS + 4 * which) | 0) + LOADED;
  if (unread < it.limit) {
    const small = simd128();
    unread = it.unread;
    for (count = 0; count + 4 <= looked; count += 4) {
      const sums = sum8(as8(and(as32(load(small, work, stage + 4 * count)), splat32(small, 63))));
      const sum = int((lane(sums, 0) + lane(sums, 1)) & 255n);
      if (unread - sum < it.limit) break;
      unread -= sum;
    }
    for (; count < looked && unread - (work[stage + 4 * count] & 63) >= it.limit; count++) unread -= work[stage + 4 * count] & 63;
    it.isDone = true;
  }
  if (it.kept < 0) work.copyWithin(FIRST + PER_LANE * which, stage, stage + 4 * (it.kept = count));
  store(work, stage + 4 * count, splat32(d, 0));
  store(work, stage + 4 * count + d.bytes, splat32(d, 0));
  const after = into.subarray(it.end), table = placesToSqueeze();
  if (after.length < 64) return false;
  const behind = load(d, after, 0);
  let at = it.at;
  for (let i = 0; i < 4 * count; i += withAvx512(d) === null ? 2 * d.bytes : d.bytes) {
    if (at < 0 || at > it.end || at + 64 > into.length) return false;
    const some = as32(load(d, work, stage + i));
    if (withAvx512(d) !== null) {
      at = squeeze8(d, as8(some), topBits(as8(shl(some, 16))), into, at);
      continue;
    }
    const more = as32(load(d, work, stage + i + d.bytes)), twos = topBits32(shl(some, 16)) | wrapU64(topBits32(shl(more, 16)) << u64(d.bytes >> 2));
    at += squeezeSeconds(d, as8(unzip64(pack32(shr(some, 16), shr(more, 16)))), twos, into.subarray(at), table);
  }
  if (withAvx512(d) === null) at -= -count & ((d.bytes >> 1) - 1);
  store(after, 0, behind);
  it.unread = unread;
  it.at = at;
  return at <= it.end;
}

/** The first `count` of each of four streams */
function decodeFew<W extends Width>(d: Cpu<W>, tree: Tree, work: Uint8Array, out: Uint8Array, share: Int<0, 300>, count: Int<0, 300>): void {
  "use noinline";
  requires(work.length >= WORK && out.length >= FEW + 64);
  const { lanes, width } = tree;
  const numbers: Four<Int<0, 3>> = [0, 1, 2, 3];
  const unused = u64(64 - width) & 63n;
  let lowest = numbers.map(i => (lanes[i].unread - LOADED) >>> 0) as Four<u32>;
  let at = 0;
  for (; at + 5 <= count; at += 5) {
    let words = lowest.map(it => wrapU64(load64(work, ORIGIN + ((it >>> 3) & 0x1ffff)) << u64(~it & 7)) | 1n) as Four<u64>;
    for (const step of [0, 1, 2, 3, 4] as const) {
      words = words.map((word, i) => {
        const entry = load16(work, SINGLES + 2 * int((word >> unused) & 4095n));
        out[at + step + i * share] = entry >>> 8;
        return wrapU64(word << u64(entry & 63));
      }) as Four<u64>;
    }
    lowest = lowest.map((it, i) => (it - ctz64(words[i])) >>> 0) as Four<u32>;
  }
  for (; at < count; at++) {
    lowest = lowest.map((it, i) => {
      const word = wrapU64(load64(work, ORIGIN + ((it >>> 3) & 0x1ffff)) << u64(~it & 7));
      const entry = load16(work, SINGLES + 2 * int((word >> unused) & 4095n));
      out[at + i * share] = entry >>> 8;
      return (it - (entry & 63)) >>> 0;
    }) as Four<u32>;
  }
  for (const i of [0, 1, 2, 3] as const) {
    lanes[i].unread = (lowest[i] | 0) + LOADED;
    lanes[i].at += at;
    lanes[i].isDone = true;
  }
}

/** Goes on from the first lane of a stream to its end, with what the others have found. */
function join<W extends Width>(
  d: Cpu<W>, tree: Tree, work: Uint8Array, first: Lane, parts: Int<1, 4>, out: Uint8Array, spare: Uint8Array,
): boolean {
  requires(work.length >= WORK);
  const { lanes, width } = tree;
  let { unread, at } = lanes[first];
  const end = Math.min(lanes[first].end, out.length);
  willWrite(out);
  const one = (): void => {
    const entry = load16(work, SINGLES + 2 * int(bitsAt(work, 8 * ORIGIN + unread - width) & 4095n & u64((1 << width) - 1)));
    out[at++] = entry >>> 8;
    unread -= entry & 15;
  };
  for (let i = first + 1; i < first + parts; i++) {
    const other = lanes[i];
    let there = other.start;
    let skipped = other.end - (spare.length >> 2) + 64;
    for (let entry = 0; there !== unread && at < end && (there < unread || entry < other.kept);) {
      if (there < unread) one();
      else {
        const length = tree.hasPairs ? load16(work, FIRST + PER_LANE * (i & 7) + 4 * (entry & 255)) : tree.lengths[spare[skipped]];
        entry++;
        there -= length & 63;
        skipped += 1 + (length >> 15);
      }
    }
    if (there !== unread) continue;
    if (at + other.at - skipped > end) return false;
    out.set(spare.subarray(skipped, other.at), at);
    at += other.at - skipped;
    unread = other.unread;
  }
  while (at < end) one();
  return unread === lanes[first + parts - 1].limit;
}

function decode<W extends Width>(
  d: Cpu<W>,
  tree: Tree,
  work: Uint8Array,
  streams: Int<1, 4>,
  parts: Int<1, 4>,
  perRound: Int<1, 64>,
  out: Uint8Array,
  spare: Uint8Array,
): boolean {
  requires(work.length >= WORK);
  const { lanes, width, hasPairs } = tree;
  const count = streams * parts, steps = width === 11 ? 5 : 4;
  for (;;) {
    let most = -1;
    for (let i = 0; i < count && i < 8; i++) {
      const it = lanes[i];
      if (!it.isDone) most = Math.max(most, it.unread - it.limit);
      store32(work, POSITIONS + 4 * i, (it.unread - LOADED) >>> 0);
    }
    if (most < 0 || count < 4) break;
    const rounds = hasPairs ? Math.min((most >> 5) + 1, MOST_ROUNDS) : Math.min(Math.trunc(most / perRound) + 1, 200);
    if (hasPairs) lookUpAll(d, count, width, true, work, rounds);
    else lookUpAll(d, count, width, false, work, rounds);
    for (let i = 0; i < count && i < 8; i++) {
      const into = i % parts === 0 ? out : spare;
      if (lanes[i].isDone) continue;
      if (!(hasPairs ? accept(d, tree, work, i, Math.min(steps * rounds, 240), into) : acceptSingles(d, tree, work, i, steps * rounds, into))) return false;
    }
  }
  for (let i = 0; i < count && i < 8; i += parts) if (!join(d, tree, work, i, parts, out, spare)) return false;
  return true;
}

/** `count` of them, from what is between `start` and `end` of the block. `out` has room for 64 more. Whether it is valid. */
export function decodeLiterals(
  tree: Tree,
  work: Uint8Array,
  start: int,
  end: int,
  streams: Int<1, 4>,
  out: Uint8Array,
  count: Int<0, 131072>,
  spare: Uint8Array,
): boolean {
  requires(work.length >= WORK);
  const { lanes, weights } = tree;
  const share = streams === 1 ? count : (count + 3) >> 2;
  const isRoomy = spare.length >> 2 >= share + 128;
  const parts = !isRoomy ? 1 : streams === 1 ? (count >= 96 ? 4 : 1) : count >= 1200 ? 2 : 1;
  const bits = 8 * (end - start);
  const areFew = streams === 4 && count < FEW && weights.log < 12 && out.length >= FEW + 64;
  if (!tree.hasWeights || start < 0 || start + (streams === 1 ? 1 : 10) > end || end > 131072) return false;
  if (areFew ? tree.width === 0 || tree.width === 12 : tree.width < 11) widen(tree, work, areFew ? weights.log : Math.max(weights.log, 11));
  const isWorthPairs = simd512() !== null ? count > 2000 && 2 * bits < 11 * count : count > 8000 && bits < 5 * count;
  if (!tree.hasPairs && isWorthPairs) widest(e => addPairs(e, tree, work));
  // If all codes are equally long, a wrong guess stays wrong.
  const step = weights.countOf(1) === 1 << weights.log ? Math.max(weights.log, 1) : 1;
  let from = start + (streams === 1 ? 0 : 6);
  for (let stream = 0, spares = 0; stream < streams; stream++) {
    const to = stream + 1 === streams ? end : from + load16(work, BLOCK + start + 2 * stream);
    const top = bitsBelowMark(work, BLOCK + from, BLOCK + to) - 8 * ORIGIN;
    const bottom = 8 * (from + 8);
    if (top < bottom || to > end) return false;
    const each = Math.imul(Math.trunc((top - bottom) / (parts * step)), step);
    for (let part = 0; part < parts; part++) {
      const it = lanes[Math.imul(stream, parts) + part];
      it.unread = it.start = top - Math.imul(part, each);
      it.limit = part + 1 === parts ? bottom : it.start - each;
      it.at = part === 0 ? Math.min(Math.imul(stream, share), count) : Math.imul(spares++, spare.length >> 2);
      it.end = part === 0 ? Math.min(it.at + share, count) : it.at + (spare.length >> 2) - 64;
      it.kept = part === 0 ? 0 : -1;
      it.isDone = false;
    }
    from = to;
  }
  const wide = simd256();
  const least = Math.min(Math.max(count - 3 * share, 0), 300);
  const few = Math.min(share, 300);
  if (areFew) wide === null ? decodeFew(simd128(), tree, work, out, few, least) : decodeFew(wide, tree, work, out, few, least);
  const perRound = Math.min(Math.max(Math.trunc(Math.imul(bits, tree.width === 11 ? 5 : 4) / Math.max(count, 1)), 1), 64);
  return widest(d => decode(d, tree, work, streams, parts, perRound, out, spare));
}
