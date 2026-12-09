"use dough";
// The tables that are at the start of the work
import { load32, store16, store32, store64, u64, wrapU64 } from "dough";
import { log2, lowest } from "../lanes.ts";
import { COMMAND_BITS, COMMAND_SYMBOLS, CONSTANTS, COPY_BITS, DESCRIPTIONS, FIRST_FOUR, FIXED_CODES, FIXED_COMMANDS } from "./layout.ts";
import { FIXED_DISTANCES, INSERT_BITS, LENGTHS, SET_BITS, SET_BITS_REVERSED, SHARES, TOKEN_CODES, UNIT_VECTORS } from "./layout.ts";
import { ZERO_RUN_SIZES, ZERO_RUNS } from "./layout.ts";

function reversed(x: u32, bits: u8): u32 {
  let result = 0;
  for (let i = 0; i < bits; i++) result = (result << 1) | ((x >>> i) & 1);
  return result >>> 0;
}

/** At the top, below room for its extra bits */
function atTheTop(code: u32, extra: u8): u64 {
  return wrapU64(u64(reversed(code, 32)) << 32n) >> u64(extra);
}

/** Up to four tokens, the symbol in the low five bits of each */
export function runTokens(repeats: u32, symbol: u8): u32 {
  const bits = symbol - 14;
  let left = repeats - 3,
    tokens = 0;
  for (;;) {
    tokens = (tokens << 8) | symbol | ((left & ((1 << bits) - 1)) << (8 - bits));
    left >>>= bits;
    if (left-- === 0) return tokens >>> 0;
  }
}

/** Two codes that take little to describe. `runs` has a length and a count for each. */
function fixedCodes(w: Uint8Array, at: u16, symbols: u16, runs: u16[][], perSymbol: u8, extraBits: (symbol: u16) => u8): void {
  for (let which = 0; which < 2; which++) {
    for (let length = 1, code = 0; length < 16; length++, code <<= 1) {
      for (let run = 0, symbol = 0; run < runs[which].length; run += 2) {
        for (let i = symbol; runs[which][run] === length && i < symbol + runs[which][run + 1]; i++) {
          const extra = extraBits(i);
          store64(w, at + FIXED_CODES + 8 * (which * symbols + i), wrapU64(atTheTop(code++, extra) + u64(length + extra) - u64(i)));
          store32(w, at + LENGTHS + 4 * i, (load32(w, at + LENGTHS + 4 * i) | (length << (16 * which))) >>> 0);
        }
        symbol += runs[which][run + 1];
      }
    }
  }
  // In 16ths of a bit, for a symbol with this count: its part of the description of a code that fits, less the logarithm
  for (let count = 1; count < 256; count++) {
    const whole = log2(count);
    const fraction = ((count << 4) >> whole) - 16 + (count !== 1 << whole ? 1 : 0);
    store16(w, at + SHARES + 2 * count, (Math.trunc(perSymbol / count) - 16 * whole - fraction) & 0xffff);
  }
}

/** 48 bits are in the first. */
function describe(w: Uint8Array, at: u16, which: u8, size: u8, first: u64, second: u64): void {
  store32(w, at + DESCRIPTIONS + 32 * which, size);
  store64(w, at + DESCRIPTIONS + 32 * which + 8, first);
  store64(w, at + DESCRIPTIONS + 32 * which + 16, second);
}

export function newConstants(): Uint8Array {
  const w = new Uint8Array(CONSTANTS);
  for (let bits = 0; bits < 256; bits++) {
    for (let left = bits, i = 0; left !== 0; left &= left - 1, i++) {
      w[SET_BITS + 8 * bits + i] = w[SET_BITS_REVERSED + 8 * reversed(bits, 8) + i] = lowest(left);
    }
    for (let i = 0; i < 4; i++) store32(w, FIRST_FOUR + 16 * bits + 4 * i, w[SET_BITS + 8 * bits + i] * 0x01010101);
  }
  for (let i = 0; i < 16; i++) w[UNIT_VECTORS + 34 * i] = 1;
  const insert = [0, 0, 0, 0, 8, 8, 0, 16, 8, 16, 16] as const,
    copy = [0, 8, 0, 8, 0, 8, 16, 0, 16, 8, 16] as const;
  for (let i = 0; i < COMMAND_SYMBOLS; i++) {
    const run = i < 3 ? 0 : i === 11 ? runTokens(10, 17) << 8 : runTokens(i, 17);
    store32(w, ZERO_RUNS + 4 * i, run >>> 0);
    w[ZERO_RUN_SIZES + i] = i < 3 ? i : 4 - (Math.clz32(run) >> 3);
    w[COMMAND_BITS + i] = INSERT_BITS[insert[i >> 6] + ((i >> 3) & 7)] + COPY_BITS[copy[i >> 6] + (i & 7)];
  }
  const lengths = [3, 5, 5, 5, 4, 4, 3, 3, 4, 4, 5, 5, 5, 5, 5, 0, 4, 4] as const;
  for (let length = 3, code = 0; length < 6; length++, code <<= 1) {
    for (let i = 0; i < 18; i++) {
      const extra = i < 16 ? 0 : i - 14;
      if (lengths[i] === length) store64(w, TOKEN_CODES + 8 * i, atTheTop(code++, extra) + u64(length + extra));
    }
  }
  const commands: u16[][] = [
    [9, 448, 11, 256],
    [12, 129, 5, 6, 7, 67, 9, 79, 12, 423],
  ];
  fixedCodes(w, FIXED_COMMANDS, COMMAND_SYMBOLS, commands, 100, symbol => w[COMMAND_BITS + symbol]);
  describe(w, FIXED_COMMANDS, 0, 59, 0x624416307003n, 0x92n);
  describe(w, FIXED_COMMANDS, 1, 91, 0xa9078227083n, 0x6c10f967a4bn);
  const distances: u16[][] = [
    [6, 64],
    [8, 19, 6, 3, 4, 10, 6, 14, 9, 18],
  ];
  fixedCodes(w, FIXED_DISTANCES, 64, distances, 64, symbol => (symbol < 16 ? 0 : (symbol >> 1) - 7));
  describe(w, FIXED_DISTANCES, 0, 28, 0x369dc03n, 0n);
  describe(w, FIXED_DISTANCES, 1, 61, 0x981aa340ec0bn, 0x1278n);
  return w;
}
