"use dough";
// What `Sequences::push` and `Sequences::finish` of src/zstd/encoder/sequences.rs do for each sequence
import { add, as16, at128, check, eq, equalBits, int, isInside, load, or, requires, shl, shr, store, u64, wrapU64 } from "dough";
import type { Vec } from "../../rust/vec.ts";
import { all, bitsOfMask, log2, sum } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { codeEight, columns, COPIED, lengthCode } from "./emit.ts";
import { FIRST_SYMBOLS } from "./layout.ts";

const LITERALS_START = 256;

/** A bit for each */
export function equalSixteen(d: D, a: Uint8Array, at: int, b: Uint8Array, from: int): u16 {
  "use inline";
  requires(at >= 0 && at + 16 <= a.length && from >= 0 && from + 16 <= b.length);
  return int(equalBits(load(at128(d), a, at), load(at128(d), b, from)) & 0xffffn);
}

export function pushSequence(list: Pinned<Vec<u32>>, literals: u32, matchBase: u32, offset: u32): void {
  "use inline";
  const at = list.length;
  let room = list.room;
  if (at + 3 > room.length) {
    room = list.realized(() => 0);
    if (at + 3 > room.length) return;
  }
  room[at] = literals;
  room[at + 1] = matchBase;
  room[at + 2] = offset;
  list.length = at + 3;
}

/** The number of the sequence, where its literals are, and where they go */
const place: Inline<Uint32Array, 3> = new Uint32Array(3);
let isMarked = false;

export function startCoding(): void {
  place[0] = place[1] = 0;
  place[2] = LITERALS_START;
  isMarked = false;
}

export function coded(what: usize): u32 {
  return place[what];
}

function count(counts: Lasting<u32[]>, symbols: u32): void {
  "use inline";
  requires(counts.length >= 192);
  for (const kind of [0, 1, 2] as const) {
    const at = 64 * kind + ((symbols >>> (8 * kind)) & 63);
    counts[at] = (counts[at] + 1) >>> 0;
  }
}

/** Up to the sequence whose literals get to `due`. How many those are */
export function codeSequences(d: D, list: Lasting<u32[]>, block: Uint8Array, literals: Uint8Array, counts: Lasting<u32[]>, due: u32): u32 {
  "use noinline";
  check(counts.length >= 192);
  const last = Math.min(due, block.length - COPIED);
  let at = 3 * place[0],
    from = place[1],
    to = place[2],
    run: u32 = 0;
  groups: while (at + 3 <= list.length) {
    for (; at + 24 <= list.length; at += 24) {
      const [lens, bases, values] = columns(d, list, at);
      const above = or(or(shr(lens, 5), shr(bases, 7)), shr(values, 24));
      if (bitsOfMask(eq(above, all(d, 0))) !== 255 || from + sum(add(lens, bases)) + 24 >= last) break;
      for (const i of [0, 3, 6, 9, 12, 15, 18, 21] as const) {
        check(isInside(from, block.length - 31) && isInside(to, literals.length - 31));
        store(literals, to, load(d, block, from));
        from = (from + list[at + i] + list[at + i + 1] + 3) >>> 0;
        to = (to + list[at + i]) >>> 0;
      }
      codeEight(d, as16(add(or(lens, shl(bases, 16)), all(d, 16))), values, list, at);
      for (const i of [2, 5, 8, 11, 14, 17, 20, 23] as const) count(counts, list[at + i]);
      isMarked = false;
    }
    for (const end = Math.min(at + 24, list.length); at + 3 <= end; at += 3) {
      const len = list[at],
        base = list[at + 1],
        value = list[at + 2];
      if (from + len >= due && !isMarked) {
        run = len;
        isMarked = true;
        break groups;
      }
      isMarked = false;
      if (len < 16 && from + 16 <= block.length && to + 16 <= literals.length) store(literals, to, load(at128(d), block, from));
      else literals.set(block.subarray(from, from + len), to);
      const ofLiterals = lengthCode(len, 16, 64, 19),
        ofMatch = lengthCode(base, 0, 128, 36),
        log = log2((value | 1) >>> 0);
      const literalBits = ofLiterals & 31,
        matchBits = ofMatch & 31;
      const bits = literalBits + matchBits;
      const lengths = u64((len & ((1 << literalBits) - 1)) >>> 0) | wrapU64(u64((base & ((1 << matchBits) - 1)) >>> 0) << u64(literalBits));
      const extra = lengths | wrapU64(u64((value & ((1 << log) - 1)) >>> 0) << u64(bits));
      const symbols = ((ofLiterals >>> 8) | (log << 8) | ((ofMatch >>> 8) << 16) | ((bits + log) << 24) | FIRST_SYMBOLS) >>> 0;
      list[at] = int(extra & 0xffffffffn);
      list[at + 1] = int(extra >> 32n);
      list[at + 2] = symbols;
      count(counts, symbols);
      from = (from + len + base + 3) >>> 0;
      to = (to + len) >>> 0;
    }
  }
  place[0] = Math.trunc(at / 3);
  place[1] = from;
  place[2] = to;
  return run;
}
