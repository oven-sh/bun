// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../rust/bytes.ts";
import { filledFew } from "../rust/vec.ts";
import { bitWidthU32, log32 } from "../rust/integers.ts";
import { DISTANCE_SHORT_CODES, LARGE_MAX_DISTANCE_BITS, MAX_ALLOWED_DISTANCE, MAX_DISTANCE_BITS } from "./constants.ts";
import { Alphabet, CommandCodes, DistanceParams } from "./records.ts";
import { LengthCode } from "./records-2.ts";
import { COPY, INSERT } from "./tables.ts";

export function newDistanceParams(postfixBits: u32, directCodes: u32, largeWindow: boolean): DistanceParams {
  let alphabet: Alphabet;
  let maxDistance: u32;
  if (largeWindow) {
    const x: [u32, u32] = largeWindowLimits(postfixBits, directCodes);
    const size = x[0];
    const max = x[1];
    const nominal = formatAlphabet(postfixBits, directCodes, LARGE_MAX_DISTANCE_BITS);
    alphabet = new Alphabet(size, nominal.symbolBits);
    maxDistance = max;
  } else {
    const max = (directCodes + ((((1 << MAX_DISTANCE_BITS) - 1) << ((postfixBits + 2) >>> 0)) >>> 0)) >>> 0;
    alphabet = formatAlphabet(postfixBits, directCodes, MAX_DISTANCE_BITS);
    maxDistance = max;
  }
  return new DistanceParams(postfixBits, directCodes, alphabet, maxDistance);
}

export function formatAlphabet(postfixBits: u32, directCodes: u32, maxDistanceBits: u32): Alphabet {
  const size = (((DISTANCE_SHORT_CODES + directCodes) >>> 0) + ((maxDistanceBits << ((postfixBits + 1) >>> 0)) >>> 0)) >>> 0;
  return new Alphabet(size, bitWidthU32((size - 1) >>> 0));
}

/** The alphabet size and the largest distance of the whole groups of codes within [`MAX_ALLOWED_DISTANCE`]. */
export function largeWindowLimits(postfixBits: u32, directCodes: u32): [u32, u32] {
  const offset = (((MAX_ALLOWED_DISTANCE - directCodes) >>> postfixBits) + 4) >>> 0;
  const bits = (log32(offset) - 1) >>> 0;
  const forbiddenGroup = (((bits - 1) << 1) | ((offset >>> bits) & 1)) >>> 0;
  const group = (forbiddenGroup - 1) >>> 0;
  const bits2 = (group >>> 1) + 1;
  const start = (((((1 << (bits2 + 1)) >>> 0) - 4) >>> 0) + (((group & 1) << bits2) >>> 0)) >>> 0;
  const postfix = (((1 << postfixBits) >>> 0) - 1) >>> 0;
  return [
    ((((((((group << postfixBits) | postfix) >>> 0) + directCodes) >>> 0) + DISTANCE_SHORT_CODES) >>> 0) + 1) >>> 0,
    ((((((((((start + ((1 << bits2) >>> 0)) >>> 0) - 1) << postfixBits) >>> 0) + postfix) >>> 0) + directCodes) >>> 0) + 1) >>> 0,
  ];
}

export function lengthCodes_24(first: u16, extraBits2: Bytes): Lasting<LengthCode[]> {
  const codes: Lasting<LengthCode[]> = filledFew<LengthCode>(24, new LengthCode(first, extraBits2[0]));
  let i: usize = 1;
  while (i < 24) {
    codes[i] = new LengthCode((codes[i - 1].base + ((1 << extraBits2[i - 1]) & 0xffff)) & 0xffff, extraBits2[i]);
    i++;
  }
  return codes;
}

export function lengthCodes_26(first: u16, extraBits2: Bytes): Lasting<LengthCode[]> {
  const codes: Lasting<LengthCode[]> = filledFew<LengthCode>(26, new LengthCode(first, extraBits2[0]));
  let i: usize = 1;
  while (i < 26) {
    codes[i] = new LengthCode((codes[i - 1].base + ((1 << extraBits2[i - 1]) & 0xffff)) & 0xffff, extraBits2[i]);
    i++;
  }
  return codes;
}

export function commandCodesOf(symbol: usize): CommandCodes {
  const cell = 0 + Math.trunc(symbol / 64);
  return new CommandCodes(INSERT()[cell] + ((0 + Math.trunc(symbol / 8)) % 8), COPY()[cell] + (symbol % 8));
}
