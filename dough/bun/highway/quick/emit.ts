"use dough";
// From matches to commands and literals
import { add, and, andNot, as32, as64, as8, at128, check, choose, eq, evenBlocks, floatBits, gtSigned, int, join, load16 } from "dough";
import { load32, load64, loadBlock, max32, min32, oddBlocks, or, pick32, repeat, requires, shl, shr, shrEach32, shrSigned } from "dough";
import { shuffle, slide, splat32, store, store16, store32, store64, sub, u32x4, u64, u8x16, wrapU64, zipHigh } from "dough";
import { zipLow } from "dough";
import { all, bitsOfMask, four, log2, sum, words } from "../lanes.ts";
import { widenedBytes } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { ADDRESS_BITS, CODES, COMMAND_BITS, COPY_BITS, COUNTS_SIZE, FIRST_COMMAND, INSERT_BITS, INSERTS, ITEMS, LAST } from "./layout.ts";
import { LITERAL_ENDS, LITERALS, NO_DISTANCE, OF_DISTANCES, PATH_DISTANCES, PATH_ENDS, RECENT, WORD, WORK } from "./layout.ts";
import type { Path, Step } from "./layout.ts";
import type { Quick } from "./state.ts";

const CELLS = [2, 3, 6, 4, 5, 8, 7, 9, 10] as const;

export function longCommand(w: Uint8Array, inserted: u32, copied: u32): u64 {
  let insert = inserted,
    copy = (copied - 2) >>> 0;
  let insertCode = 0,
    copyCode = 0;
  for (; insert >>> INSERT_BITS[insertCode] !== 0; insertCode++) insert -= 1 << INSERT_BITS[insertCode];
  for (; copy >>> COPY_BITS[copyCode] !== 0; copyCode++) copy -= 1 << COPY_BITS[copyCode];
  const symbol = (CELLS[3 * (insertCode >> 3) + (copyCode >> 3)] << 6) | ((insertCode & 7) << 3) | (copyCode & 7);
  const extra = u64(insert) | wrapU64(u64(copy) << u64(INSERT_BITS[insertCode]));
  return wrapU64(wrapU64(extra << 1n) << u64(63 - w[COMMAND_BITS + symbol])) | u64(symbol);
}

function farDistance(postfixBits: u32, directCodes: u32, distance: u32): u64 {
  const past = (distance - 1 - directCodes) >>> 0;
  const high = (past >>> postfixBits) + 4;
  const bits = log2(high) - 1;
  const group = 2 * bits + (high >>> bits) - 4;
  return wrapU64(u64(high) << u64(64 - bits)) | u64(16 + directCodes + (group << postfixBits) + (past & ((1 << postfixBits) - 1)));
}

function zipped(a: u32x8, b: u32x8): [u32x8, u32x8] {
  "use inline";
  return [as32(zipLow(as64(a), as64(b))), as32(zipHigh(as64(a), as64(b)))];
}

/** Within each block */
export function transposed(a: u32x8, b: u32x8, c: u32x8, e: u32x8): [u32x8, u32x8, u32x8, u32x8] {
  "use inline";
  const low = zipped(zipLow(a, b), zipLow(c, e)),
    high = zipped(zipHigh(a, b), zipHigh(c, e));
  return [low[0], low[1], high[0], high[1]];
}

/** The symbols at the bottom, and the extra bits at the top */
function encode<H extends Exact<boolean>>(d: D, q: Quick, w: Uint8Array, path: Path, from: Step, count: Step, isHasty: H): void {
  "use noinline";
  requires(w.length >= WORK && from >= 1);
  const n = (value: int): u32x8 => all(d, value);
  const below = (a: u32x8, b: int): u32x8 => gtSigned(all(d, b), a);
  const lookUp = (table: u8x32, index: u32x8): u32x8 => as32(shuffle(table, as8(index)));
  const cells = repeat(d, u8x16(0, 1, 4, 0, 2, 3, 6, 0, 5, 7, 8, 0, 0, 0, 0, 0));
  // By the difference plus 4, or 0
  const nearLast = repeat(d, u8x16(16, 8, 6, 4, 0, 5, 7, 9, 16, 0, 0, 0, 0, 0, 0, 0)),
    nearSecond = repeat(d, u8x16(16, 14, 12, 10, 1, 11, 13, 15, 16, 0, 0, 0, 0, 0, 0, 0));
  const commands = q.commands;
  check(commands < 32768);
  const codes = CODES + 8 * FIRST_COMMAND + 16 * commands;
  const postfix = isHasty ? 0 : q.postfixBits[q.kind] & 3,
    direct = isHasty ? 0 : q.directCodes;
  // The starts are lengths by now.
  const copies = path + 4 * from,
    distances = copies + PATH_DISTANCES;
  const row = (at: Int<0, 4200>): u32x8 => join(d, four(d, w, RECENT + 16 * at), four(d, w, RECENT + 16 * (at + 4)));
  for (let i = 0; i < count; i += 8) {
    const insert = words(d, w, INSERTS + 4 * i),
      copy = words(d, w, copies + 4 * i),
      marked = words(d, w, distances + 4 * i);
    const distance = isHasty ? marked : and(marked, n(WORD - 1));
    const isSame = eq(marked, words(d, w, distances + 4 * i - 4));
    let code = n(0);
    if (!isHasty) {
      const recent = transposed(row(i), row(i + 1), row(i + 2), row(i + 3));
      const plus4 = add(marked, n(4));
      const toLast = lookUp(nearLast, min32(sub(plus4, recent[0]), n(8))),
        toSecond = lookUp(nearSecond, min32(sub(plus4, recent[1]), n(8)));
      const others = choose(eq(marked, recent[2]), n(2), choose(eq(marked, recent[3]), n(3), n(16)));
      code = min32(and(min32(toLast, toSecond), n(0xff)), others);
    }
    const past = sub(distance, n(direct + 1));
    const high = add(isHasty ? past : shr(past, postfix), n(4));
    const far = floatBits(high);
    const isShort = isHasty ? isSame : below(code, 16),
      isDirect = below(past, 0);
    const usual = add(shl(sub(shr(far, 22), n(258)), postfix), and(past, n((1 << postfix) - 1)));
    const distanceSymbol = isHasty
      ? andNot(sub(shr(far, 22), n(258 - 16)), isSame)
      : choose(isShort, code, add(choose(isDirect, past, usual), n(16 + direct)));
    const distanceExtra = andNot(shl(far, 10), isHasty ? isSame : or(isShort, isDirect));
    const inserted = floatBits(sub(max32(insert, n(4)), n(2)));
    const insertCode = min32(insert, sub(shr(inserted, 22), n(252)));
    const isMedium = below(copy, 134);
    const copied = floatBits(choose(isMedium, sub(max32(copy, n(8)), n(6)), sub(copy, n(70))));
    const exponent = shr(copied, 23);
    const copyCode = choose(isMedium, min32(sub(copy, n(2)), sub(shr(copied, 22), n(250))), sub(exponent, n(115)));
    const copyExtra = choose(isMedium, shl(copied, 10), shl(copied, 9));
    const copyBits = add(sub(exponent, n(127)), isMedium);
    const cell = lookUp(cells, add(shr(and(insertCode, n(24)), 1), shr(copyCode, 3)));
    const isImplied = and(isHasty ? isSame : eq(code, n(0)), below(cell, 2));
    const symbol = add(add(shl(cell, 6), andNot(n(128), isImplied)), add(shl(and(insertCode, n(7)), 3), and(copyCode, n(7))));
    const extra = or(copyExtra, shrEach32(d, shl(inserted, 10), copyBits));
    const rows = transposed(symbol, extra, choose(isImplied, n(NO_DISTANCE), distanceSymbol), distanceExtra);
    store(w, codes + 16 * i, evenBlocks(rows[0], rows[1]));
    store(w, codes + 16 * i + 32, evenBlocks(rows[2], rows[3]));
    store(w, codes + 16 * i + 64, oddBlocks(rows[0], rows[1]));
    store(w, codes + 16 * i + 96, oddBlocks(rows[2], rows[3]));
    const isNear = isHasty ? below(high, 1 << 24) : or(below(high, 1 << 24), isDirect);
    if (bitsOfMask(and(and(below(insert, 130), below(copy, 2118)), isNear)) === 255) continue;
    for (let j = i; j < Math.min(count, i + 8); j++) {
      const at = codes + 16 * j;
      if (load32(w, INSERTS + 4 * j) >= 130 || load32(w, copies + 4 * j) >= 2118) {
        store64(w, at, longCommand(w, load32(w, INSERTS + 4 * j), load32(w, copies + 4 * j)));
        if (load64(w, at + 8) === u64(NO_DISTANCE)) store64(w, at + 8, 0n);
      }
      const plain = load32(w, distances + 4 * j) & (WORD - 1);
      if (plain >= 1 << 23 && (load32(w, at + 8) - 16) >>> 0 < NO_DISTANCE - 16) {
        store64(w, at + 8, farDistance(postfix, q.directCodes, plain));
      }
    }
  }
  const counts = q.after;
  if (commands === 0) w.fill(0, counts, counts + COUNTS_SIZE);
  for (let i = 0; i < count; i++) {
    const command = counts + 4 * load16(w, codes + 16 * i),
      distance = counts + OF_DISTANCES + 4 * load16(w, codes + 16 * i + 8);
    store32(w, command, (load32(w, command) + 1) >>> 0);
    store32(w, distance, (load32(w, distance) + 1) >>> 0);
  }
  q.commands = commands + count;
}

function fourBytesEach(d: D): u8x32 {
  "use inline";
  return as8(join(d, u32x4(0x03020100, 0x04030201, 0x05040302, 0x06050403), u32x4(0x07060504, 0x08070605, 0x09080706, 0x0a090807)));
}

/** Reads nothing outside of the input. */
export function gatherCarefully(d: D, q: Quick, w: Uint8Array, bytes: Uint8Array, start: usize, to: usize, first: u16): void {
  "use noinline";
  const byte = (at: usize, back: Int<0, 2>): u8 => (at >= back && q.positionOf(at) >= u64(back) ? bytes[at - back] : 0);
  const three = (at: usize): u32 => byte(at, 2) | (byte(at, 1) << 8) | (byte(at, 0) << 16);
  const indices = fourBytesEach(d);
  let from = start,
    out = LITERALS + 4 * first;
  for (; from < to && (from < 2 || q.positionOf(from) < 2n); from++, out += 4) store32(w, out, three(from));
  for (; from < to && from + 14 <= bytes.length; from += 8, out += 32) store(w, out, shuffle(loadBlock(d, bytes, from - 2), indices));
  for (; from < to; from++, out += 4) store32(w, out, three(from));
}

/** For the distance before the command, and for the command */
export function twoItems(command: u16): u32 {
  return (Math.imul(FIRST_COMMAND + 2 * command, 0x10001) - 1) >>> 0;
}

export function widen(d: D, w: Uint8Array, near: Uint8Array, at: usize, item: Int<0, 65600>): void {
  "use inline";
  requires(w.length >= WORK && at + 32 <= near.length);
  store(w, ITEMS + 2 * item, widenedBytes(d, near, at));
  store(w, ITEMS + 2 * item + 32, widenedBytes(d, near, at + 16));
}

function gatherAll<I extends Exact<boolean>, H extends Exact<boolean>, W extends Exact<Int<8, 24>>>(
  d: D,
  q: Quick,
  w: Uint8Array,
  bytes: Uint8Array,
  path: Path,
  from: Step,
  count: Step,
  hasItems: I,
  isHasty: H,
  width: W,
): void {
  "use inline";
  requires(w.length >= WORK && from >= 1);
  const { commands, covered } = q;
  check(commands < 32768);
  const previousEnds = path + PATH_ENDS + 4 * from - 4;
  const e = at128(d);
  const gathered = fourBytesEach(d);
  let recent = four(d, w, LAST);
  let last = pick32(recent, 0, 0, 0, 0);
  let literals = q.literals;
  let item: u16 = 2 * commands + literals;
  let indices = twoItems(commands);
  // Only the first can be at the start.
  let few = q.positionOf(covered) < 2n || covered < 2 ? 0 : width + 1;
  const latest = bytes.length - 32;
  for (let i = 0; i < count; i++) {
    const at = load32(w, previousEnds + 4 * i),
      insert = load16(w, INSERTS + 4 * i);
    if (hasItems) {
      store32(w, ITEMS + 2 * item, indices);
      indices = (indices + 0x20002) >>> 0;
      check(at <= latest);
      widen(d, w, bytes, at, item + 2);
      for (let done = 32; done < insert; done += 32) {
        check(at + done + 32 <= bytes.length);
        widen(d, w, bytes, at + done, (item + 2 + done) & 0xffff);
      }
      item = (item + 2 + insert) & 0xffff;
    } else if (insert >= few) gatherCarefully(d, q, w, bytes, at, at + insert, literals);
    else {
      check(at >= 2 && at + width + 6 <= bytes.length);
      store(w, LITERALS + 4 * literals, shuffle(loadBlock(d, bytes, at - 2), gathered));
      if (width > 8) {
        store(w, LITERALS + 4 * literals + 32, shuffle(loadBlock(d, bytes, at + 6), gathered));
        store(w, LITERALS + 4 * literals + 64, shuffle(loadBlock(d, bytes, at + 14), gathered));
      }
    }
    few = width + 1;
    if (!hasItems) literals = (literals + insert) & 0xffff;
    if (!hasItems) store16(w, LITERAL_ENDS + 2 * (commands + i), literals);
    if (!isHasty) {
      store(w, RECENT + 16 * i, recent);
      const ours = splat32(e, load32(w, path + PATH_DISTANCES + 4 * (from + i)));
      const isWord = shrSigned(ours, 31);
      recent = choose(or(eq(last, ours), isWord), recent, as32(slide(as8(ours), as8(recent), 12)));
      last = choose(isWord, last, ours);
    }
  }
  store(w, LAST, recent);
  q.literals = hasItems ? (item - 2 * (commands + count)) & 0xffff : literals;
}

export function emit<I extends Exact<boolean>, H extends Exact<boolean>>(
  d: D,
  q: Quick,
  w: Uint8Array,
  bytes: Uint8Array,
  path: Path,
  from: Step,
  to: Step,
  hasItems: I,
  isHasty: H,
): void {
  "use noinline";
  requires(w.length >= WORK);
  check(from >= 1 && from <= to);
  const count = to - from;
  const starts = path + 4 * from;
  const previousEnds = starts + PATH_ENDS - 4,
    distances = starts + PATH_DISTANCES;
  store32(w, previousEnds, q.covered);
  store32(w, distances - 4, load32(w, LAST));
  for (const part of [0, PATH_ENDS, PATH_DISTANCES] as const) store(w, path + part + 4 * to, all(d, 0));
  const offset = q.positionOf(q.streamOffset);
  const base = all(d, wrapU64(offset + u64(q.covered)) >= u64(q.maxBackward) ? q.maxBackward : int(offset & 0xffffffffn));
  const maxBackward = all(d, q.maxBackward),
    firstWord = all(d, WORD + q.firstWord);
  let longOnes = all(d, 0);
  for (let i = 0; i < count; i += 8) {
    const previous = words(d, w, previousEnds + 4 * i);
    const start = max32(words(d, w, starts + 4 * i), previous);
    let copy = sub(words(d, w, previousEnds + 4 * i + 4), start);
    if (!isHasty) {
      const distance = words(d, w, distances + 4 * i);
      const isWord = shrSigned(distance, 31);
      const pastWindow = add(add(min32(add(start, base), maxBackward), and(distance, all(d, (1 << ADDRESS_BITS) - 1))), firstWord);
      copy = choose(isWord, and(shr(distance, ADDRESS_BITS), all(d, 31)), copy);
      store(w, distances + 4 * i, choose(isWord, pastWindow, distance));
    }
    store(w, INSERTS + 4 * i, sub(start, previous));
    store(w, starts + 4 * i, copy);
    longOnes = add(longOnes, min32(shr(sub(start, previous), 3), all(d, 3)));
  }
  if (!hasItems && Math.imul(sum(longOnes), 6) >>> 0 > count) gatherAll(d, q, w, bytes, path, from, count, hasItems, isHasty, 24);
  else gatherAll(d, q, w, bytes, path, from, count, hasItems, isHasty, 8);
  if (isHasty) store32(w, LAST, load32(w, path + PATH_DISTANCES + 4 * to - 4));
  q.covered = load32(w, previousEnds + 4 * count);
  encode(d, q, w, path, from, count, isHasty);
}
