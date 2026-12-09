"use dough";
"use on demand";
// Prefix codes the other way round
import { u64, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { Bits } from "../lz/bits.ts";
import { Code } from "../lz/lengths.ts";
import { LENGTH_ORDER } from "./format.ts";

const TURNED: Inline<Uint8Array, 256> = new Uint8Array(256);
for (let i = 1; i < 256; i++) TURNED[i] = (TURNED[i >> 1] >> 1) | ((i & 1) << 7);
/** For each length that the code for lengths may have: the bits, and above them how many they are */
const SHORT_CODES: Inline<Uint8Array, 8> = new Uint8Array([0x20, 0x47, 0x33, 0x22, 0x21, 0x4f, 0, 0]);
const code = new Code();
const precode = new Code();
const told: Inline<Uint32Array, 32> = new Uint32Array(32);
const words: Inline<Uint32Array, 32> = new Uint32Array(32);
/** Symbols of the code for lengths, with the extra bits above them */
const tokens: Inline<Uint8Array, 1024> = new Uint8Array(1024);

/** The bits, and from bit 16 on how many they are */
function number<W extends Width>(d: Cpu<W>, it: Code, into: Uint32Array): void {
  it.number(d, (symbol, length, word) => {
    into[symbol] = (((TURNED[word & 255] << 8) | TURNED[word >> 8]) >> (16 - length)) | (length << 16);
  });
}

/** Repeats in a row are the digits of a number. It says where they end. */
function putRun(at: int, symbol: Int<16, 17>, length: int): int {
  const bits = symbol - 14;
  let digits = 0;
  for (let left = length - 3; left >= 0; left = (left >> bits) - 1) digits++;
  for (let i = at + digits - 1, left = length - 3; i >= at; i--, left = (left >> bits) - 1)
    tokens[i & 1023] = symbol | ((left & ((1 << bits) - 1)) << 5);
  told[symbol] += digits;
  return at + digits;
}

function tokenize(): int {
  let count = 0;
  let expected = 0;
  told.fill(0);
  for (let i = 0; i < code.used;) {
    const symbol = code.symbol(i),
      length = code.length(i);
    const zeros = symbol - expected;
    if (zeros > 2) count = putRun(count, 17, zeros);
    else for (let k = 0; k < zeros; k++, told[0]++) tokens[count++ & 1023] = 0;
    let same = 1;
    while (i + same < code.used && code.length(i + same) === length && code.symbol(i + same) === symbol + same) same++;
    const alone = same > 4 ? 1 : same;
    for (let k = 0; k < alone; k++) tokens[count++ & 1023] = length;
    told[length] += alone;
    if (alone < same) count = putRun(count, 16, same - 1);
    expected = symbol + same;
    i += same;
  }
  return count;
}

function putSimple(bits: Bits, out: Uint8Array, width: Int<1, 10>): void {
  const isUneven = code.used === 4 && (code.length(0) !== 2 || code.length(1) !== 2);
  bits.put(out, u64(1 | (((code.used - 1) & 3) << 2)), 4);
  for (let length = 0; length <= 3; length++) {
    for (let i = 0; i < code.used; i++) if (code.length(i) === length) bits.put(out, u64(code.symbol(i)), width);
  }
  if (code.used === 4) bits.put(out, isUneven ? 1n : 0n, 1);
}

function putComplex<W extends Width>(d: Cpu<W>, shared: Bits, out: Uint8Array): void {
  const bits = new Bits();
  bits.become(shared);
  const count = tokenize();
  precode.list(d, told);
  words.fill(0);
  // A single symbol takes no bits.
  const isSingle = precode.used === 1;
  if (isSingle) words[precode.symbol(0) & 31] = 1 << 16;
  else {
    precode.choose(d, 5);
    number(d, precode, words);
  }
  const lengthAt = (i: Int<0, 31>): u8 => (words[LENGTH_ORDER[i] & 31] >> 16) & 7;
  const skipped = lengthAt(0) + lengthAt(1) > 0 ? 0 : lengthAt(2) > 0 ? 2 : 3;
  let end = 18;
  while (!isSingle && end > 0 && lengthAt(end - 1) === 0) end--;
  bits.put(out, u64(skipped), 2);
  for (let i = skipped; i < end; i++) bits.put(out, u64(SHORT_CODES[lengthAt(i)] & 15), SHORT_CODES[lengthAt(i)] >> 4);
  if (isSingle) words.fill(0);
  words[16] += 2 << 24;
  words[17] += 3 << 24;
  for (let i = 0; i < count; i++) {
    const token = tokens[i & 1023];
    const word = words[token & 31];
    const length = (word >> 16) & 7;
    bits.put(out, u64((word & 31) | ((token >> 5) << length)), length + ((word >> 24) & 3));
  }
  shared.become(bits);
}

/** A code for lengths up to `SHORT_LONGEST` that suits most: by symbol the lengths, the words, and how it is described */
export const SHORT_LONGEST = 11;
const USUAL: Inline<Uint8Array, 32> = new Uint8Array(32);
USUAL.set([3, 5, 5, 5, 4, 3, 3, 4, 4, 5, 5, 5, 0, 0, 0, 0, 0, 2]);
const USUAL_WORDS: Inline<Uint8Array, 32> = new Uint8Array(32);
let usualHeader = 0n;
let usualWidth = 2;
for (let length = 2, word = 0; length <= 5; length++, word *= 2) {
  for (let i = 0; i < 18; i++) if (USUAL[i] === length) USUAL_WORDS[i] = TURNED[word++ & 255] >> (8 - length);
}
for (let i = 13; i >= 0; i--) {
  const it = SHORT_CODES[USUAL[LENGTH_ORDER[i] & 31] & 7];
  usualHeader = wrapU64(usualHeader << u64(it >> 4)) | u64(it & 15);
  usualWidth += it >> 4;
}

function putAsUsual(shared: Bits, out: Uint8Array): void {
  const bits = new Bits();
  bits.become(shared);
  bits.put(out, wrapU64(usualHeader << 2n), Math.min(usualWidth, 56));
  for (let i = 0, expected = 0; i < code.used; i++) {
    const zeros = code.symbol(i) - expected;
    expected += zeros + 1;
    if (zeros > 2) {
      let digits = 0n;
      let width = 0;
      for (let left = zeros - 3; left >= 0; left = (left >> 3) - 1, width += 5)
        digits = wrapU64(digits << 5n) | u64(USUAL_WORDS[17] | ((left & 7) << 2));
      bits.put(out, digits, width & 31);
    } else if (zeros > 0) bits.put(out, u64(USUAL_WORDS[0] * 9) & (zeros === 1 ? 7n : 63n), 3 * zeros);
    bits.put(out, u64(USUAL_WORDS[code.length(i)]), USUAL[code.length(i)] & 7);
  }
  shared.become(bits);
}

/** Makes a code and describes it. A symbol has `width` bits in a simple one. It says how many bits the symbols take. */
export function putCode<W extends Width>(
  d: Cpu<W>,
  bits: Bits,
  out: Uint8Array,
  frequencies: Uint32Array,
  width: Int<1, 10>,
  longest: Int<5, 14>,
  into: Uint32Array,
): int {
  code.list(d, frequencies);
  if (code.used < 2) {
    const only = code.used === 0 ? 0 : code.symbol(0);
    bits.put(out, u64(1 | (only << 4)), 4 + width);
    into[only] = 0;
    return 0;
  }
  const size = code.choose(d, longest);
  number(d, code, into);
  if (code.used <= 4) putSimple(bits, out, width);
  else if (longest === SHORT_LONGEST) putAsUsual(bits, out);
  else putComplex(d, bits, out);
  return size;
}
