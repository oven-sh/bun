"use dough";
// The start of a block with codes of its own
import { add, and, as16, as8, gtSigned, isZero, load16, load32, loadBlock, max16, minSigned16, mul, mulHigh16, or, requires } from "dough";
import { shl, shuffle, store, store32, store64, sub, u64, wrapU64 } from "dough";
import { all, all16, bitsOfMask16, halves, iota, lowest } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { lookUp, MAX_ZEROS, precodeLens, precodeSymbols, storeInterleaved, usedBy } from "./codes.ts";
import { CODES, HEADER, LENS, LITLEN, LOCAL, OFFSET, PRECODE, SYMBOLS, UNUSED_BEFORE, WORDS, WORK } from "./layout.ts";
import type { Early } from "./layout.ts";

export class Bits {
  value: u64 = 0n;
  count: Int<0, 15> = 0;
}

const TOLD_WORDS = LOCAL;
const TOLD_LENS = TOLD_WORDS + 32;
const RUN_WORDS = TOLD_LENS + 32;
const RUN_LENS = RUN_WORDS + 32;
const BEHIND_WORD = RUN_LENS + 16;
const BEHIND_RUN = BEHIND_WORD + 16;
/** The zeros in front of a length and that, with the number of bits at the top */
const ITEMS = BEHIND_RUN + 32;

function writeHeader(d: D, w: Uint8Array, state: Bits): Int<0, 1023> {
  requires(w.length >= WORK);
  let out: Int<0, 1023> = 0,
    held = state.value,
    count: Int<0, 127> = state.count;
  const put = (bits: u64, len: Int<0, 63>): void => {
    "use inline";
    held |= wrapU64(bits << u64(count));
    store64(w, HEADER + out, held);
    const total = count + len;
    out = (out + (total >> 3)) & 1023;
    held >>= u64(total & 56);
    count = total & 7;
  };
  const last = (code: Early): u64 => u64(load16(w, code + SYMBOLS + 2 * usedBy(w, code) - 2) & 31);
  const lens = precodeLens(w);
  const symbols = precodeSymbols(lens);
  put(last(LITLEN) | (last(OFFSET) << 5n) | (u64(symbols - 4) << 10n) | ((lens & 4095n) << 14n), 14 + 12);
  put(lens >> 12n, 3 * symbols - 12);
  w.fill(0, TOLD_WORDS, ITEMS);
  for (let i = 0; i < usedBy(w, PRECODE); i++) {
    const symbol = load16(w, PRECODE + SYMBOLS + 2 * i),
      len = load16(w, PRECODE + LENS + 2 * i);
    w[TOLD_LENS + symbol] = len & 255;
    w[TOLD_WORDS + symbol] = (load32(w, PRECODE + WORDS + 4 * i) >>> (32 - len)) & 255;
  }
  const zero = w[TOLD_WORDS],
    zeroLen = w[TOLD_LENS] & 7,
    shortLen = w[TOLD_LENS + 17] & 7,
    longLen = w[TOLD_LENS + 18] & 7;
  const long = w[TOLD_WORDS + 18] - (11 << longLen);
  w[TOLD_WORDS] = w[TOLD_LENS] = 0;
  /** For one zero, two, a short run and a long one */
  const kind = (i: Int<1, 4>, bits: int, len: Int<0, 14>): void => {
    w[RUN_WORDS + i] = bits & 255;
    w[RUN_WORDS + 16 + i] = (bits >> 8) & 255;
    w[RUN_LENS + i] = len;
    w[BEHIND_RUN + i] = (1 << len) & 255;
    w[BEHIND_RUN + 16 + i] = (1 << len) >> 8;
  };
  kind(1, zero, zeroLen);
  kind(2, zero | (zero << zeroLen), 2 * zeroLen);
  kind(3, w[TOLD_WORDS + 17] - (3 << shortLen), shortLen + 3);
  kind(4, long, longLen + 7);
  w[BEHIND_WORD + 3] = 1 << shortLen;
  w[BEHIND_WORD + 4] = 1 << longLen;
  const one = (table: Early, indices: u16x16): u16x16 => as16(shuffle(loadBlock(d, w, table), as8(indices)));
  const two = (table: Early, indices: u16x16): u16x16 => lookUp(loadBlock(d, w, table), loadBlock(d, w, table + 16), indices);
  let len: Int<0, 1023> = 0;
  for (let code = LITLEN; code <= OFFSET; code += OFFSET - LITLEN) {
    const used = usedBy(w, code);
    for (let i = 0; i < used; i += 16) {
      const unused = halves(d, w, code + UNUSED_BEFORE + 2 * i);
      const areTooMany = gtSigned(unused, all16(d, MAX_ZEROS));
      const rest = sub(unused, and(areTooMany, all16(d, MAX_ZEROS)));
      const kinds = sub(minSigned16(rest, all16(d, 3)), gtSigned(rest, all16(d, 10)));
      const told = halves(d, w, code + LENS + 2 * i);
      const word = one(TOLD_WORDS, told),
        factor = max16(two(BEHIND_RUN, kinds), all16(d, 1));
      const run = add(mul(rest, one(BEHIND_WORD, kinds)), two(RUN_WORDS, kinds));
      const top = shl(add(one(TOLD_LENS, told), one(RUN_LENS, kinds)), 11);
      const to = ITEMS + 4 * (len + i);
      storeInterleaved(w, to, add(mul(word, factor), run), or(top, mulHigh16(word, factor)));
      if (isZero(areTooMany)) continue;
      const lane = to + 4 * lowest(bitsOfMask16(areTooMany));
      w.copyWithin(lane + 4, lane, to + 64);
      store32(w, lane, (((long + (MAX_ZEROS << longLen)) & 0xffff) | ((longLen + 7) << 27)) >>> 0);
      len = (len + 1) & 1023;
    }
    len = (len + used) & 1023;
  }
  store32(w, ITEMS + 4 * len, 0);
  for (let i = 0; i < len; i += 2) {
    const first = load32(w, ITEMS + 4 * i),
      second = load32(w, ITEMS + 4 * i + 4);
    put(u64(first & 0x7ffffff) | (u64(second & 0x7ffffff) << u64(first >>> 27)), (first >>> 27) + (second >>> 27));
  }
  state.value = held;
  state.count = count & 7;
  return out;
}

function withRoom(word: u32, extraBits: int): u32 {
  "use inline";
  return (((word >>> extraBits) & ~31) + (word & 31) + extraBits) >>> 0;
}

/** Leaves anything where no token of the block looks. How many bytes the header fills */
export function startBlock(d: D, w: Uint8Array, state: Bits): Int<0, 1023> {
  requires(w.length >= WORK);
  const symbols = CODES + 2048;
  const litlens = (usedBy(w, LITLEN) + 7) & ~7,
    offsets = (usedBy(w, OFFSET) + 3) & ~3;
  for (let at = 0; at < litlens; at++) {
    const symbol = load16(w, LITLEN + SYMBOLS + 2 * at),
      word = load32(w, LITLEN + WORDS + 4 * at);
    store32(w, CODES + 4 * symbol, word);
    store32(w, symbols + 4 * symbol, word);
  }
  for (let i = 0; i < 8; i++) store32(w, CODES + 4 * (256 + i), load32(w, symbols + 4 * (257 + i)));
  for (let extraBits = 1; extraBits <= 5; extraBits++) {
    for (let i = 4; i < 8; i++) {
      const lengths = CODES + 4 * (256 + ((i << extraBits) & 255));
      let some = add(all(d, withRoom(load32(w, symbols + 4 * (257 + 4 * extraBits + i)), extraBits)), shl(iota(d, 0), 32 - extraBits));
      for (let at = 0; at < ((1 << extraBits) & 63); at += 8) {
        store(w, lengths + 4 * at, some);
        some = add(some, all(d, 8 << (32 - extraBits)));
      }
    }
  }
  store32(w, CODES + 4 * 511, load32(w, symbols + 4 * 285));
  store32(w, CODES + 4096, load32(w, symbols + 4 * 256));
  for (let at = 0; at < offsets; at++) {
    const symbol = load16(w, OFFSET + SYMBOLS + 2 * at);
    store32(w, CODES + 4 * (768 + symbol), withRoom(load32(w, OFFSET + WORDS + 4 * at), Math.max(symbol >> 1, 1) - 1));
  }
  const first = load32(w, CODES + 4 * 768);
  store32(w, CODES + 4 * 768, load32(w, CODES + 4 * 769));
  store32(w, CODES + 4 * 769, first);
  return writeHeader(d, w, state);
}
