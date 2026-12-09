"use dough";
"use on demand";
// From spans and offsets to sequences and literals
import { add, and, andNot, as16, as32, as8, blend32, check, choose, ctz64, either, eq, gtSigned, int, isInside, join, load } from "dough";
import {
  load16,
  load32,
  loadU32s,
  max16,
  min16,
  mul,
  mulAdd16,
  or,
  permute32,
  repeat,
  shl,
  shlEach32,
  shr,
  shrEach32,
  shuffle,
} from "dough";
import { splat16, splat8, store, store32, storeU32s, sub, subSaturated16, u32x4, u64, u8x16, withLane, wrapU64, xor } from "dough";
import { all, bitsOfMask, halves, iota, log2, sum, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { clearEight, extendIn, less, logs, pair } from "./common.ts";
import { CHOSEN_OFFSETS, CHOSEN_SPANS, COUNTS, END_MAX, FIRST_SYMBOLS, LENS, LOCAL, MORE, NEAR, OFFSETS, ORIGIN, SEEN } from "./layout.ts";
import { SPANS, SYMBOLS, VALUES, WORK } from "./layout.ts";
import type { Count, List, Position, Stages } from "./layout.ts";

const SECONDS = CHOSEN_SPANS;
const THIRDS = CHOSEN_OFFSETS;

/**
 * Lists the lengths of literals, as far as they are behind the origin, and matches, and the offsets as the format has them.
 * How many repeat. It may miss some in the chosen matches.
 */
export function number<C extends Exact<boolean>>(d: D, c: Stages, count: Count, areChosen: C): u32 {
  "use noinline";
  const w = c.w,
    spans = areChosen ? CHOSEN_SPANS : SPANS,
    offsets = areChosen ? CHOSEN_OFFSETS : OFFSETS,
    end = 4 * count;
  check(w.length >= WORK);
  let { second, third } = c;
  store32(w, offsets - 4, c.recent);
  store32(w, offsets - 8, second);
  store32(w, offsets - 12, third);
  store32(w, spans - 4, (less(c.anchor, c.base) << 16) >>> 0);
  store(w, spans + end, all(d, load32(w, spans + end - 4) & 0xffff0000));
  store(w, offsets + end, all(d, load32(w, offsets + end - 4)));
  let earlier = withLane(all(d, 0), 0, c.anchor < c.base ? 1 : 0),
    repeating = all(d, 0);
  for (let at = 0; at < end; at += 32) {
    const before = shr(words(d, w, spans + at - 4), 16);
    const cut = max16(halves(d, w, spans + at), as16(before));
    const lens = as32(sub(cut, as16(or(before, shl(as32(cut), 16)))));
    const offset = words(d, w, offsets + at),
      last = words(d, w, offsets + at - 4);
    const follows = eq(or(shl(lens, 16), earlier), all(d, 0)),
      isRecent = eq(offset, last);
    const stays = andNot(isRecent, follows);
    store(w, LENS + at, lens);
    if (!areChosen) store(w, VALUES + at, add(add(all(d, 3), follows), add(stays, stays)));
    else {
      const other = words(d, w, offsets + at - 8);
      const isSecond = eq(offset, other);
      const isThird = andNot(eq(offset, words(d, w, offsets + at - 12)), or(or(isRecent, isSecond), eq(last, other)));
      const isOlder = or(andNot(isSecond, isRecent), isThird);
      const isRepeat = or(stays, isOlder);
      repeating = sub(repeating, isRepeat);
      store(w, VALUES + at, choose(isRepeat, sub(sub(all(d, 1), isThird), andNot(isOlder, follows)), add(offset, all(d, 3))));
    }
    earlier = all(d, 0);
  }

  if (!areChosen) {
    for (let at = 0; at < end; at += 4) {
      store32(w, SECONDS + at, second);
      store32(w, THIRDS + at, third);
      const pushed = either(load32(w, OFFSETS + at) === second, third, second),
        stays = load32(w, VALUES + at) === 1;
      second = either(stays, second, load32(w, OFFSETS + at - 4));
      third = either(stays, third, pushed);
    }
    clearEight(d, w, SECONDS + end);
    clearEight(d, w, THIRDS + end);
    for (let at = 0; at < end; at += 32) {
      const offset = words(d, w, OFFSETS + at),
        numbers = words(d, w, VALUES + at);
      const stays = eq(numbers, all(d, 1)),
        isSecond = eq(offset, words(d, w, SECONDS + at));
      const isRepeat = or(or(stays, isSecond), eq(offset, words(d, w, THIRDS + at)));
      repeating = sub(repeating, isRepeat);
      store(w, VALUES + at, choose(isRepeat, add(numbers, andNot(isSecond, stays)), add(offset, all(d, 3))));
    }
  } else {
    // What is before three new offsets in a row does not matter.
    let at = end;
    for (let inARow = 0; at >= 4 && inARow < 3; at -= 4) inARow = load32(w, VALUES + at - 4) > 3 ? inARow + 1 : 0;
    for (; at < end; at += 4) {
      const offset = load32(w, offsets + at),
        recent = load32(w, offsets + at - 4),
        isNew = load32(w, VALUES + at) > 3;
      third = isNew || (offset !== recent && offset !== second) ? second : third;
      second = isNew || offset !== recent ? recent : second;
    }
  }
  c.recent = load32(w, offsets + end - 4);
  c.second = second;
  c.third = third;
  return sum(repeating);
}

/** By an eighth of the length of a match less 3, or of a number of literals plus 16 */
const EXTRA_BITS: Inline<Uint8Array, 16> = new Uint8Array([0, 0, 0, 0, 1, 2, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5]);
/** To add once the extra bits are shifted out */
const CODE_BASES: Inline<Uint8Array, 16> = new Uint8Array([0, 0, 0, 0, 16, 26, 32, 32, 36, 36, 36, 36, 39, 39, 39, 39]);

/** Above 8 bits, which tell the number of extra bits */
export function lengthCode(len: u32, raisedBy: u8, longFrom: u8, longBase: u8): u32 {
  "use inline";
  const raised = (len + raisedBy) >>> 0,
    log = log2((len | 1) >>> 0);
  const bits = EXTRA_BITS[(raised >>> 3) & 15];
  const code = CODE_BASES[(raised >>> 3) & 15] + (raised >>> bits) - raisedBy;
  return either(len < longFrom, ((code << 8) | bits) >>> 0, ((longBase + log) << 8) | log);
}

function thirds(d: D, a: u32x8, b: u32x8, c: u32x8): u32x8 {
  "use inline";
  return blend32(d, blend32(d, a, b, 0x92), c, 0x24);
}

function lookUp(d: D, table: u8x16, indices: u16x16): u16x16 {
  "use inline";
  return as16(shuffle(repeat(d, table), as8(indices)));
}

/** `raised` has the numbers of literals plus 16 and the lengths of matches less 3, and those have to be short. The symbols */
export function codeEight(d: D, raised: u16x16, value: u32x8, sequences: Lasting<u32[]>, to: int): u32x8 {
  "use inline";
  const lens = min16(raised, splat16(d, 127));
  const eighths = or(shr(lens, 3), splat16(d, 0x8000));
  const shifted = shr(mul(lens, lookUp(d, u8x16(128, 128, 128, 128, 64, 32, 16, 16, 8, 8, 8, 8, 4, 4, 4, 4), eighths)), 7);
  const masks = lookUp(d, u8x16(0, 0, 0, 0, 1, 3, 7, 7, 15, 15, 15, 15, 31, 31, 31, 31), eighths);
  const extra = mulAdd16(and(lens, masks), add(as16(shl(as32(masks), 16)), splat16(d, 1)));
  const bits = mulAdd16(lookUp(d, u8x16(0, 0, 0, 0, 1, 2, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5), eighths), splat16(d, 1));
  const log = logs(d, value);
  const values = xor(value, shlEach32(d, all(d, 1), log));
  const codes = as32(add(shifted, lookUp(d, u8x16(0, 0, 0, 0, 16, 26, 32, 32, 36, 36, 36, 36, 39, 39, 39, 39), eighths)));
  const symbols = add(add(codes, all(d, FIRST_SYMBOLS - 16)), or(shl(log, 8), shl(add(bits, log), 24)));
  const a = permute32(d, add(extra, shlEach32(d, values, bits)), join(d, u32x4(0, 3, 6, 1), u32x4(4, 7, 2, 5))),
    b = permute32(d, shrEach32(d, values, sub(all(d, 32), bits)), join(d, u32x4(5, 0, 3, 6), u32x4(1, 4, 7, 2))),
    c = permute32(d, symbols, join(d, u32x4(2, 5, 0, 3), u32x4(6, 1, 4, 7)));
  check(isInside(to, sequences.length - 23));
  storeU32s(d, sequences, to, thirds(d, a, b, c));
  storeU32s(d, sequences, to + 8, thirds(d, c, a, b));
  storeU32s(d, sequences, to + 16, thirds(d, b, c, a));
  return symbols;
}

/** The first, second and third words of eight sequences */
export function columns(d: D, sequences: Lasting<u32[]>, from: int): [u32x8, u32x8, u32x8] {
  "use inline";
  check(isInside(from, sequences.length - 23));
  const p = loadU32s(d, sequences, from),
    q = loadU32s(d, sequences, from + 8),
    r = loadU32s(d, sequences, from + 16);
  return [
    permute32(d, thirds(d, p, q, r), join(d, u32x4(0, 3, 6, 1), u32x4(4, 7, 2, 5))),
    permute32(d, thirds(d, r, p, q), join(d, u32x4(1, 4, 7, 2), u32x4(5, 0, 3, 6))),
    permute32(d, thirds(d, q, r, p), join(d, u32x4(2, 5, 0, 3), u32x4(6, 1, 4, 7))),
  ];
}

export const COPIED = 32;
const GROUPS = LOCAL;

/** Also lists the symbols. `spans` has been numbered. The first match starts `sooner` bytes before the origin, behind a literal. */
export function emit(d: D, c: Stages, spans: List, sooner: Position, count: Count): void {
  const { w, near, bytes, base, sequences } = c,
    out = c.literals,
    end = 4 * count;
  check(w.length >= WORK && near.length >= NEAR);
  const before = less(base, c.anchor);
  const earlier = less(before, sooner);
  if (earlier !== 0) out.set(bytes.subarray(base - before, base - sooner), c.literalsEnd);
  let literals: u32 = (c.literalsEnd + earlier) >>> 0;
  const firstTo = c.firstSequence + 3 * c.sequenceCount,
    lastEnd = load16(w, spans + end - 2);
  const anchor = lastEnd === END_MAX ? extendIn(d, bytes, base + lastEnd, c.recent, bytes.length) : base + lastEnd;
  let redone = before !== 0 ? 1n : 0n,
    to = firstTo;
  for (let first = 0; first < end; first += 256) {
    for (let at = first; at < first + 256 && at < end; at += 32, to += 24) {
      const given = halves(d, w, LENS + at);
      const areShort = bitsOfMask(eq(as32(subSaturated16(given, pair(d, COPIED, 130))), all(d, 0)));
      redone |= wrapU64(u64(areShort ^ 255) << u64(((at - first) >> 2) & 63));
      store(w, SYMBOLS + at, codeEight(d, add(given, pair(d, 16, 0xfffd)), words(d, w, VALUES + at), sequences, to));
      store32(w, GROUPS + ((at - first) >> 3), literals);
      for (const i of [0, 4, 8, 12, 16, 20, 24, 28] as const) {
        check(isInside(literals, out.length - 31));
        store(out, literals, load(d, near, ORIGIN + load16(w, spans + at + i - 2)));
        literals = (literals + load16(w, LENS + at + i)) >>> 0;
      }
    }
    if (first + 256 >= end && anchor !== base + lastEnd) redone |= wrapU64(1n << u64((((end - first) >> 2) - 1) & 63));
    for (; redone !== 0n; redone &= redone - 1n) {
      const i = ctz64(redone) & 63;
      const entry = first + 4 * i;
      const len = load16(w, LENS + entry);
      if (len > COPIED) {
        const shorter = and(words(d, w, LENS + first + 32 * (i >> 3)), shr(gtSigned(all(d, i & 7), iota(d, 0)), 16));
        const copy = load32(w, GROUPS + 4 * (i >> 3)) + sum(shorter),
          from = base + load16(w, spans + entry - 2);
        check(copy + len <= out.length && from + len <= bytes.length);
        for (let done = COPIED; done + COPIED < len; done += COPIED) store(out, copy + done, load(d, bytes, from + done));
        store(out, copy + len - COPIED, load(d, bytes, from + len - COPIED));
      }
      const literalLen = (len + (entry === 0 ? earlier : 0)) >>> 0,
        value = load32(w, VALUES + entry),
        more = (entry + 4 === end ? anchor - base - lastEnd : 0) + (entry === 0 ? sooner : 0);
      const matchBase = (load16(w, LENS + entry + 2) - 3 + more) >>> 0,
        log = log2((value | 1) >>> 0);
      const ofLiterals = lengthCode(literalLen, 16, 64, 19),
        ofMatch = lengthCode(matchBase, 0, 128, 36);
      const literalBits = ofLiterals & 31,
        matchBits = ofMatch & 31;
      const bits = literalBits + matchBits;
      const symbols = (FIRST_SYMBOLS | (ofLiterals >>> 8) | (log << 8) | ((ofMatch >>> 8) << 16) | ((bits + log) << 24)) >>> 0;
      const lengths = (literalLen & ((1 << literalBits) - 1)) | ((matchBase & ((1 << matchBits) - 1)) << literalBits);
      const extra = u64(lengths >>> 0) | wrapU64(u64((value & ((1 << log) - 1)) >>> 0) << u64(bits));
      const at = firstTo + 3 * (entry >> 2);
      store32(w, SYMBOLS + entry, symbols);
      sequences[at] = int(extra & 0xffffffffn);
      sequences[at + 1] = int(extra >> 32n);
      sequences[at + 2] = symbols;
    }
  }
  c.anchor = anchor;
  c.literalsEnd = literals;
  c.sequenceCount += count;
}

export const SAMPLE_LEN = 256;
/** 16 * (6 - digamma(index + 1) / ln(2)) */
const BITS: Inline<Uint8Array, 128> = new Uint8Array(128);
BITS.set([
  109, 86, 75, 67, 61, 57, 53, 49, 47, 44, 42, 40, 38, 36, 34, 33, 31, 30, 29, 27, 26, 25, 24, 23, 22, 21, 20, 19, 19, 18, 17, 16, 16, 15,
  14, 14, 13, 12, 12, 11, 11, 10, 9, 9, 8, 8, 7, 7, 6, 6, 5, 5, 5, 4, 4, 3, 3, 2, 2, 2, 1, 1, 1, 0, 0,
]);

/** In 16ths, going by how often some of them occur among others */
export function bitsPerLiteral(d: D, w: Uint8Array, sample: Uint8Array): u32 {
  check(w.length >= WORK && sample.length >= SAMPLE_LEN);
  const low = load(d, sample, 0),
    high = load(d, sample, 32);
  let a = splat8(d, 0),
    b = splat8(d, 0);
  for (let at = 3; at <= 3 * 64; at += 3) {
    a = sub(a, eq(low, load(d, sample, at)));
    b = sub(b, eq(high, load(d, sample, at + 32)));
  }
  store(w, LOCAL, a);
  store(w, LOCAL + 32, b);
  let bits = 0;
  for (let i = 0; i < 64; i++) bits += BITS[w[LOCAL + i] & 127];
  return bits >>> 6;
}

const SAMPLED_FROM = 700;

export function countSymbols(d: D, c: Stages, count: Count): void {
  const w = c.w,
    end = 4 * count;
  check(w.length >= WORK);
  const raise = (to: Int<0, 8192>, at: Int<0, 40000>, weight: u8): void => {
    "use inline";
    for (const kind of [0, 1, 2] as const) {
      const place = to + 4 * w[SYMBOLS + at + kind];
      store32(w, place, (load32(w, place) + weight) >>> 0);
    }
  };
  let at = 0;
  if (c.sequenceCount > SAMPLED_FROM) {
    let a = words(d, w, SEEN),
      b = words(d, w, SEEN + 32),
      e = words(d, w, SEEN + 64),
      f = words(d, w, SEEN + 96),
      g = words(d, w, SEEN + 128);
    const one = all(d, 1);
    for (; at + 128 <= end; at += 128) {
      for (const i of [32, 64, 96] as const) {
        const symbols = and(words(d, w, SYMBOLS + at + i), all(d, 0x3f3f3f));
        const literals = and(symbols, all(d, 63)),
          matches = shr(symbols, 16);
        a = or(a, shlEach32(d, one, literals));
        b = or(b, shlEach32(d, one, xor(literals, all(d, 32))));
        e = or(e, shlEach32(d, one, and(shr(symbols, 8), all(d, 63))));
        f = or(f, shlEach32(d, one, matches));
        g = or(g, shlEach32(d, one, xor(matches, all(d, 32))));
      }
      for (const i of [0, 8, 16, 24] as const) {
        raise(COUNTS, at + i, 4);
        raise(MORE, at + i + 4, 4);
      }
    }
    store(w, SEEN, a);
    store(w, SEEN + 32, b);
    store(w, SEEN + 64, e);
    store(w, SEEN + 96, f);
    store(w, SEEN + 128, g);
  }
  for (; at + 8 <= end; at += 8) {
    raise(COUNTS, at, 1);
    raise(MORE, at + 4, 1);
  }
  if (at < end) raise(COUNTS, at, 1);
}

/** Symbols that are not in the samples take from the most frequent ones. */
export function settle(d: D, w: Uint8Array): void {
  check(w.length >= WORK);
  for (let i = 0; i < 768; i += 32) store(w, COUNTS + i, add(words(d, w, COUNTS + i), words(d, w, MORE + i)));
  const inAny = (i: Int<0, 4>): u64 => {
    let bits: u32 = 0;
    for (let at = 0; at < 32; at += 4) bits = (bits | load32(w, SEEN + 32 * i + at)) >>> 0;
    return u64(bits);
  };
  for (let kind = 0; kind < 3; kind++) {
    const counts = COUNTS + 256 * kind;
    let missed = 0;
    let seen = kind === 1 ? inAny(2) : kind === 0 ? inAny(0) | wrapU64(inAny(1) << 32n) : inAny(3) | wrapU64(inAny(4) << 32n);
    for (; seen !== 0n; seen &= seen - 1n) {
      const at = counts + 4 * (ctz64(seen) & 63);
      if (load32(w, at) !== 0) continue;
      missed++;
      store32(w, at, 1);
    }
    for (let taken = 1; missed !== 0 && taken !== 0; missed -= taken) {
      let most = counts;
      for (let at = counts + 4; at < counts + 256; at += 4) if (load32(w, at) > load32(w, most)) most = at;
      taken = Math.min(missed, load32(w, most) >>> 1);
      store32(w, most, (load32(w, most) - taken) >>> 0);
    }
  }
}
