"use dough";
"use on demand";
// RFC 4648. These do whole groups. What comes at the end, and what is between the digits, is for the caller to judge.
import { add, and, as16, as32, as64, as8, check, ctz64, eq, equalBits, gtSigned, latin1InBlocks, load, loadBlock, makeLatin1, mul, mulAdd16, mulAdd8, mulHigh16, multiShift, or, permute32, willWrite } from "dough";
import { permute8, permute8x2, popcount64, repeat, shr, shuffle, splat32, splat64, splat8, store, store16, store32, storePart, subSaturated, topBits, u8x16, widestFor, withAvx2, withAvx512, wrapU64 } from "dough";
import { chooseBits, compress, loadPart, simd512, u64 } from "dough";
import type { Cpu } from "dough";
import { lowBits, squeeze8 } from "./squeeze.ts";
import { Progress } from "./utf8.ts";

export const enum Digits {
  Standard,
  Url,
  /** To decode. */
  Both,
}

const PAD = 61;
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const enum At {
  Letters = 0,
  /** By character, 128 if it is no digit. */
  Values = 64,
  /** By the lower four bits: a bit for each value of the upper four that makes a digit. */
  Uppers = 320,
  Size = 336,
}
const TABLES = new Uint8Array(3 * At.Size);
for (const [which, last] of ["+/", "-_", "+/-_"].entries()) {
  const table = TABLES.subarray(which * At.Size, (which + 1) * At.Size);
  table.fill(128, At.Values, At.Uppers);
  for (let i = 0; i < 62 + last.length; i++) {
    const c = (LETTERS + last).charCodeAt(i);
    if (i < 64) table[i] = c;
    table[At.Values + c] = i < 64 ? i : i - 2;
    table[At.Uppers + (c & 15)] |= 1 << (c >> 4);
  }
}
/** Where the bytes of a group of four come from, and where the three of a group go. */
const SPREAD = new Uint8Array(64);
const GATHER = new Uint8Array(64);
for (let i = 0; i < 64; i++) SPREAD[i] = (i >> 2) * 3 + [1, 0, 2, 1][i & 3];
for (let i = 0; i < 48; i++) GATHER[i] = Math.floor(i / 3) * 4 + 2 - (i % 3);
/** The same for three vectors that are made of four, each of two neighbours */
const GATHER_MORE = new Uint8Array(192);
for (let i = 0; i < 192; i++) GATHER_MORE[i] = Math.floor(i / 3) * 4 + 2 - (i % 3) - (i & 192);
const APART = new Uint32Array([0, 1, 2, 2, 3, 4, 5, 5, 6, 7, 8, 8, 9, 10, 11, 11]);
const TOGETHER = new Uint32Array([0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14, 15, 15, 15, 15]);

function tableFor(digits: Digits): View<Uint8Array> {
  return TABLES.subarray(digits * At.Size, (digits + 1) * At.Size);
}

/** More than 63 if it is none. */
export function digitValue(c: u16, digits: Digits): u8 {
  return c < 256 ? TABLES[digits * At.Size + At.Values + c] : 128;
}

/** `run` gets what makes the digits for the first three quarters of a vector. */
function withDigits<W extends Width, R>(d: Cpu<W>, table: Uint8Array, run: (digitsOf: (v: U8<W>) => U8<W>) => R): R {
  "use inline";
  check(table.length >= At.Size);
  const most = d.bytes === 64 ? withAvx512(d) : null;
  const more = d.bytes >= 32 ? withAvx2(d) : null;
  const letters = load(d, table, At.Letters), spread = most !== null ? load(d, SPREAD, 0) : loadBlock(d, SPREAD, 0);
  const apart = more !== null ? load(d, APART, 0) : splat32(d, 0);
  const offsets = repeat(d, u8x16(71, 252, 252, 252, 252, 252, 252, 252, 252, 252, 252, (table[62] - 62) & 255, (table[63] - 63) & 255, 65, 0, 0));
  return run(v => {
    if (most !== null) return permute8(most, letters, multiShift(most, as64(permute8(most, v, spread)), as8(splat64(d, 0x3036242a1016040an))));
    const groups = as32(shuffle(more === null ? v : as8(permute32(more, as32(v), apart)), spread));
    const outer = mulHigh16(as16(and(groups, splat32(d, 0x0fc0fc00))), as16(splat32(d, 0x04000040)));
    const values = as8(or(outer, mul(as16(and(groups, splat32(d, 0x003f03f0))), as16(splat32(d, 0x01000010)))));
    return add(values, shuffle(offsets, or(subSaturated(values, splat8(d, 51)), and(gtSigned(splat8(d, 26), values), splat8(d, 13)))));
  });
}

function encodeVectors<W extends Width>(d: Cpu<W>, table: Uint8Array, bytes: Uint8Array, out: Uint8Array): Progress {
  willWrite(out);
  return withDigits(d, table, digitsOf => {
    let i = 0;
    let o = 0;
    for (; i + d.bytes <= bytes.length && o + d.bytes <= out.length; i += (d.bytes >> 2) * 3, o += d.bytes) store(out, o, digitsOf(load(d, bytes, i)));
    while (d.bytes === 64 && i + 3 <= bytes.length && o + 4 <= out.length) {
      const groups = Math.min(Math.floor((bytes.length - i) / 3), (out.length - o) >> 2, 16);
      storePart(out, o, digitsOf(loadPart(d, bytes, i, groups * 3)), groups * 4);
      i += groups * 3;
      o += groups * 4;
    }
    return new Progress(i, o);
  });
}

/** Four digits for each three bytes. It returns how many bytes that was. */
export function encodeGroups(bytes: Uint8Array, out: Uint8Array, digits: Digits): int {
  const table = tableFor(digits);
  check(table.length >= At.Size);
  const far = bytes.length >= 32 ? widestFor(bytes.length, d => encodeVectors(d, table, bytes, out)) : new Progress(0, 0);
  let i = far.read;
  let o = far.written;
  check(i >= 0 && o >= 0);
  for (; i + 3 <= bytes.length && o + 4 <= out.length; i += 3, o += 4) {
    const x = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    store32(out, o, (table[(x >> 18) & 63] | (table[(x >> 12) & 63] << 8) | (table[(x >> 6) & 63] << 16) | (table[x & 63] << 24)) >>> 0);
  }
  return i;
}

export function encodedLength(length: int, pads: boolean): int {
  return pads ? Math.floor((length + 2) / 3) * 4 : Math.floor((length * 4 + 2) / 3);
}

/** All of it. `out` has `encodedLength`. */
export function encode(bytes: Uint8Array, out: Uint8Array, digits: Digits): void {
  const done = encodeGroups(bytes, out, digits);
  if (done === bytes.length) return;
  const at = Math.floor(done / 3) * 4;
  const x = (bytes[done] << 16) | (done + 1 < bytes.length ? bytes[done + 1] << 8 : 0);
  out.fill(PAD, at);
  for (let k = 0; k <= bytes.length - done; k++) out[at + k] = tableFor(digits)[(x >> (18 - 6 * k)) & 63];
}

function longText<W extends Width>(d: Cpu<W>, bytes: Uint8Array, length: int, digits: Digits): string {
  return withDigits(d, tableFor(digits), digitsOf => {
    let i = 0;
    const next = (): U8<W> => {
      check(i + d.bytes <= bytes.length);
      const some = load(d, bytes, i);
      i += (d.bytes >> 2) * 3;
      return digitsOf(some);
    };
    return latin1InBlocks(d, length, d.bytes, () => i + d.bytes <= bytes.length, next, out => encode(bytes.subarray(i), out, digits));
  });
}

/** `length` is `encodedLength`. */
export function encodedText(bytes: Uint8Array, length: int, digits: Digits): string {
  return length < 1024 ? makeLatin1(length, out => encode(bytes, out, digits)) : widestFor(length, d => longText(d, bytes, length, digits));
}

/** What `valuesOf` needs of it. */
function loaded<W extends Width>(d: Cpu<W>, table: Uint8Array): [U8<W>, U8<W>] {
  "use inline";
  check(table.length >= At.Size);
  return d.bytes === 64 && withAvx512(d) !== null ? [load(d, table, At.Values), load(d, table, At.Values + 64)] : [loadBlock(d, table, At.Uppers), splat8(d, 0)];
}

/** The values of the digits, and a bit for each character that is none. */
function valuesOf<W extends Width>(d: Cpu<W>, table: [U8<W>, U8<W>], text: U8<W>): [U8<W>, u64] {
  "use inline";
  const most = d.bytes === 64 ? withAvx512(d) : null;
  if (most !== null) {
    const values = permute8x2(most, table[0], table[1], text);
    return [values, topBits(or(values, text))];
  }
  const upper = and(as8(shr(as32(text), 4)), splat8(d, 15)), lower = and(text, splat8(d, 15));
  const allowed = and(shuffle(table[0], lower), shuffle(repeat(d, u8x16(1, 2, 4, 8, 16, 32, 64, 128, 0, 0, 0, 0, 0, 0, 0, 0)), upper));
  const mostly = add(text, shuffle(repeat(d, u8x16(0, 0, 16, 4, 191, 191, 185, 185, 0, 0, 0, 0, 0, 0, 0, 0)), upper));
  const signs = and(eq(upper, splat8(d, 2)), shuffle(repeat(d, u8x16(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 1, 0, 0)), lower));
  return [add(mostly, or(signs, and(eq(text, splat8(d, 95)), splat8(d, 33)))), equalBits(allowed, splat8(d, 0))];
}

function groupsOf<W extends Width>(d: Cpu<W>, values: U8<W>): U8<W> {
  "use inline";
  return as8(mulAdd16(mulAdd8(values, as8(splat32(d, 0x01400140))), as16(splat32(d, 0x00011000))));
}

/** `run` gets what makes three bytes of each four values, and moves them together. */
function withBytes<W extends Width, R>(d: Cpu<W>, run: (bytesOf: (values: U8<W>) => U8<W>) => R): R {
  "use inline";
  const most = d.bytes === 64 ? withAvx512(d) : null;
  const more = d.bytes >= 32 ? withAvx2(d) : null;
  const gather = most !== null ? load(d, GATHER, 0) : loadBlock(d, GATHER, 0);
  const together = more !== null ? load(d, TOGETHER, 0) : splat32(d, 0);
  return run(values => {
    const groups = groupsOf(d, values);
    return most !== null ? permute8(most, groups, gather) : more !== null ? as8(permute32(more, as32(shuffle(groups, gather)), together)) : shuffle(groups, gather);
  });
}

/** How many characters it has read */
function decodeByFour<W extends Width>(d: Cpu<W, "avx512">, digits: [U8<W>, U8<W>], text: Uint8Array, out: Uint8Array): int {
  "use inline";
  const order = [load(d, GATHER_MORE, 0), load(d, GATHER_MORE, 64), load(d, GATHER_MORE, 128)] as const;
  let i = 0;
  for (let o = 0; i + 256 <= text.length && o + 192 <= out.length; i += 256, o += 192) {
    const some = (k: u8) => load(d, text, i + 64 * k), values = (k: u8) => permute8x2(d, digits[0], digits[1], some(k));
    const all = [values(0), values(1), values(2), values(3)] as const;
    if (topBits(or(or(or(all[0], some(0)), or(all[1], some(1))), or(or(all[2], some(2)), or(all[3], some(3))))) !== 0n) break;
    const groups = [groupsOf(d, all[0]), groupsOf(d, all[1]), groupsOf(d, all[2]), groupsOf(d, all[3])] as const;
    store(out, o, permute8x2(d, groups[0], groups[1], order[0]));
    store(out, o + 64, permute8x2(d, groups[1], groups[2], order[1]));
    store(out, o + 128, permute8x2(d, groups[2], groups[3], order[2]));
  }
  return i;
}

function decodeVectors<W extends Width>(d: Cpu<W>, table: Uint8Array, whole: Uint8Array, room: Uint8Array): Progress {
  willWrite(room);
  const digits = loaded(d, table), most = d.bytes === 64 ? withAvx512(d) : null;
  const read = most !== null ? decodeByFour(most, digits, whole, room) : 0, written = (read >> 2) * 3;
  const text = whole.subarray(read), out = room.subarray(written);
  const made = (d.bytes >> 2) * 3;
  return withBytes(d, bytesOf => {
    let held = splat8(d, 0);
    let i = 0;
    let o = 0;
    // A whole vector is stored once it is known that what is too much will be written over.
    for (; i + d.bytes <= text.length && o + made <= out.length; i += d.bytes, o += made) {
      const [values, wrong] = valuesOf(d, digits, load(d, text, i));
      if (wrong !== 0n) break;
      if (o >= made) store(out, o - made, held);
      held = bytesOf(values);
    }
    if (o >= made) storePart(out, o - made, held, made);
    if (d.bytes < 64) return new Progress(read + i, written + o);
    const [values, wrong] = valuesOf(d, digits, loadPart(d, text, i, Math.min(text.length - i, 64)));
    const groups = Math.min(ctz64(wrong) >> 2, Math.floor((out.length - o) / 3));
    storePart(out, o, bytesOf(values), groups * 3);
    return new Progress(read + i + groups * 4, written + o + groups * 3);
  });
}

/** A unit for each byte. `rest` gets where in `text` it is to go on, and the room that is left. */
export function decodedText(text: Uint8Array, length: int, digits: Digits, rest: (from: int, out: Uint8Array) => void): string {
  return widestFor(text.length, d => {
    const table = loaded(d, tableFor(digits));
    let values = splat8(d, 0);
    let i = 0;
    const hasMore = (): boolean => {
      if (i + d.bytes > text.length) return false;
      const [found, wrong] = valuesOf(d, table, load(d, text, i));
      values = found;
      if (wrong === 0n) i += d.bytes;
      return wrong === 0n;
    };
    return withBytes(d, bytesOf => latin1InBlocks(d, length, (d.bytes >> 2) * 3, hasMore, () => bytesOf(values), out => rest(i, out)));
  });
}

/** How many groups of four digits `text` begins with that fit in `out`. */
export function decodeGroups(text: Uint8Array, out: Uint8Array, digits: Digits): int {
  const table = tableFor(digits);
  check(table.length >= At.Size);
  const far = text.length >= 32 ? widestFor(text.length, d => decodeVectors(d, table, text, out)) : new Progress(0, 0);
  let i = far.read;
  let o = far.written;
  check(i >= 0 && o >= 0);
  for (; i + 4 <= text.length && o + 3 <= out.length; i += 4, o += 3) {
    const a = table[At.Values + text[i]], b = table[At.Values + text[i + 1]], c = table[At.Values + text[i + 2]], e = table[At.Values + text[i + 3]];
    if ((a | b | c | e) > 63) break;
    store16(out, o, ((a << 2) | (b >> 4) | (b << 12) | ((c >> 2) << 8)) & 0xffff);
    out[o + 2] = (c << 6) | e;
  }
  return i >> 2;
}

function keepVectors<W extends Width>(d: Cpu<W>, table: Uint8Array, text: Uint8Array, from: int, kept: Uint8Array, count: int): Progress {
  willWrite(kept);
  check(from >= 0 && count >= 0);
  const digits = loaded(d, table);
  let i = from;
  let o = count;
  for (; i + 2 * d.bytes <= text.length && o + 2 * d.bytes <= kept.length; i += d.bytes) {
    const v = load(d, text, i);
    if (equalBits(v, splat8(d, PAD)) !== 0n) break;
    const wrong = valuesOf(d, digits, v)[1];
    const areTogether = (wrapU64((wrong | wrapU64(wrong - 1n)) + 1n) & wrong) === 0n;
    if (withAvx512(d) !== null || !areTogether) {
      o = squeeze8(d, v, wrong ^ lowBits(d.bytes), kept, o);
      continue;
    }
    const before = Math.min(ctz64(wrong), d.bytes), after = Math.min(before + popcount64(wrong), d.bytes);
    store(kept, o, v);
    store(kept, o + before, load(d, text, i + after));
    o += d.bytes - after + before;
  }
  return new Progress(i, o);
}

/** Adds the digits from `from` on to the `count` that are `kept`, until that is nearly full. */
function keepDigits(text: Uint8Array, from: int, kept: Uint8Array, count: int): Progress {
  const table = tableFor(Digits.Both);
  check(table.length >= At.Size);
  const far = widestFor(text.length - from, d => keepVectors(d, table, text, from, kept, count));
  let i = far.read;
  let o = far.written;
  if (o + 128 > kept.length) return new Progress(i, o);
  for (; i < text.length && o < kept.length; i++) {
    if (text[i] === PAD) return new Progress(text.length, o);
    if (table[At.Values + text[i]] < 64) kept[o++] = text[i];
  }
  return new Progress(i, o);
}

const ROUND = new Uint8Array(128);
for (let i = 0; i < 128; i++) ROUND[i] = i & 63;

/** The values that do not fill a vector are held until more come. What is too much of those comes round to the front. */
function decodeLooselyAtOnce(d: Cpu<512, "avx512">, table: Uint8Array, text: Uint8Array, out: Uint8Array): int {
  willWrite(out);
  const digits = loaded(d, table);
  return withBytes(d, bytesOf => {
    let i = decodeByFour(d, digits, text, out);
    let to = out.subarray((i >> 2) * 3);
    let held = splat8(d, 0);
    let count: u8 = 0;
    for (; i < text.length; i += 64) {
      const v = i + 64 <= text.length ? load(d, text, i) : loadPart(d, text, i, text.length - i), pads = equalBits(v, splat8(d, PAD));
      const [values, wrong] = valuesOf(d, digits, v);
      const wanted = (wrong ^ 0xffffffffffffffffn) & wrapU64((pads & wrapU64(0n - pads)) - 1n), all = count + popcount64(wanted);
      const turned = permute8(d, compress(d, values, wanted), load(d, ROUND, 64 - count));
      held = chooseBits(d, wrapU64(0xffffffffffffffffn << u64(count)), turned, held);
      if (all >= 64) {
        if (to.length < 48) return out.length - to.length + putLast(bytesOf(held), 48, to);
        storePart(to, 0, bytesOf(held), 48);
        to = to.subarray(48);
        held = turned;
      }
      count = all & 63;
      if (pads !== 0n) break;
    }
    return out.length - to.length + putLast(bytesOf(held), (count * 3) >> 2, to);
  });
}

function putLast(bytes: u8x64, size: Int<0, 48>, to: Uint8Array): int {
  "use inline";
  const fits = Math.min(size, to.length);
  storePart(to, 0, bytes, fits);
  return fits;
}

/** As Node does it: both alphabets, what is in neither is skipped, and `=` is the end. It returns how much it has written. */
export function decodeLoosely(text: Uint8Array, out: Uint8Array): int {
  const table = tableFor(Digits.Both), most = simd512();
  if (most !== null) return decodeLooselyAtOnce(most, table, text, out);
  const first = decodeGroups(text, out, Digits.Both);
  const kept = new Uint8Array(Math.min(text.length - first * 4, 4096) + 128);
  let written = first * 3;
  let count = 0;
  for (let i = first * 4; i < text.length && count < 4; ) {
    const more = keepDigits(text, i, kept, count);
    const groups = decodeGroups(kept.subarray(0, more.written), out.subarray(written), Digits.Both);
    i = more.read;
    written += groups * 3;
    count = more.written - groups * 4;
    kept.copyWithin(0, groups * 4, groups * 4 + 4);
  }
  for (let k = 1; k < count && k < 4 && written < out.length; k++) out[written++] = (table[At.Values + kept[k - 1]] << (2 * k)) | (table[At.Values + kept[k]] >> (6 - 2 * k));
  return written;
}
