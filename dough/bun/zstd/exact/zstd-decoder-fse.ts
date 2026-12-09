// Made by tools/from-rust/bun.sh.
import { bitOf, ctz64, int, popcount64, subarray, u64, wrapU64 } from "dough";
import { USIZE_MAX, wrappingSub } from "../../rust/core.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { repeated, zeros } from "../../rust/buf.ts";
import { filledFew, pinned } from "../../rust/vec.ts";
import { bitWidthU32, divCeil } from "../../rust/integers.ts";
import { wrappingMulUsize } from "../../rust/rare.ts";
import { DESCRIBED_TABLE_LOG_MAX, FILL, FLAGS_IN_LOAD, FSE_TABLE_LOG_MIN, USED_MAX } from "./constants.ts";
import { Spread128, TableDescription } from "./records-2.ts";
import { ThrownZstdDecoderErrorError, ZstdDecoderErrorError } from "./records-3.ts";
import { loadFrom } from "./zstd-decoder-bits.ts";
import { fnsN1At_U328, fnsN1At_U648, fnsN1At_U8128, inRange_128, inRange_64, inRange_8 } from "./zstd-decoder-array.ts";
import { u32Minus, u32Plus, u8Plus, usizeMinus, usizePlus } from "./zstd-decoder-bounded.ts";

/** Reads the description at the start of `src` into `counts`, which has room for all symbols that are allowed. */
export function readNormalizedCounts(cpu: D, src: Bytes, counts: Lasting<i16[]>): TableDescription {
  counts.fill(0);
  const allowed = Math.min(counts.length, 0x100);
  if (!(allowed <= counts.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const counts2: Lasting<i16[]> = subarray(counts, 0, allowed);
  return readCounts_1032(cpu, src, DESCRIBED_TABLE_LOG_MAX, counts2);
}

/** No description for as many is longer than `PADDED - 16`. */
export function readCounts_1032(cpu: D, src: Bytes, tableLogMax: u32, counts: Lasting<i16[]>): TableDescription {
  "use inline";
  let padded: Bytes;
  let bytes: Bytes;
  if (src.length >= 1032) {
    const bytes2: Bytes = src.subarray(0, 1032);
    bytes = bytes2;
  } else {
    padded = zeros(1032);
    if (!(src.length <= 1032)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
    padded.set(src);
    bytes = padded;
  }
  const bytes2: Bytes = bytes;
  const bitsFrom = (position: usize): u64 => loadFrom(cpu, bytes2, (0 + Math.trunc(position / 8)) % 0x400) >> u64(position % 8);
  const first: u64 = bitsFrom(0);
  const tableLog = int(first & 15n) + FSE_TABLE_LOG_MIN;
  if (tableLog > tableLogMax) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.CorruptionDetected);
  const bits = int((first >> 4n) & 0xffffffffn);
  let position: usize = 4 as usize;
  let symbol: usize = 0 as usize;
  let bits2: u32 = bits as u32;
  let remaining: u32 = (1 << tableLog) + 1;
  while (remaining > 1) {
    const loaded: u64 = bitsFrom(position);
    const longMask = 0xffffffff >>> Math.clz32(remaining);
    const short = bits2 & (longMask >>> 1);
    const longComplement = (~bits2 & longMask) >>> 0;
    const width = (bitWidthU32(remaining) - bitOf(short < (longMask ^ remaining) >>> 0)) >>> 0;
    const isHigh = longComplement < (remaining - (longMask >>> 1)) >>> 0;
    const before = remaining;
    remaining = short === 0 ? (before - 1) >>> 0 : u32Minus(cpu, u32Plus(cpu, before, 1), short);
    remaining = isHigh ? u32Plus(cpu, longComplement, 1) : remaining;
    const count = isHigh ? u32Minus(cpu, before, remaining) : (short - 1) >>> 0;
    const at = symbol;
    if (!(at < counts.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.CorruptionDetected);
    counts[at] = (count << 16) >> 16;
    const rest = int((loaded >> u64(width)) & 0xffffffffn);
    let zeros2: u32;
    let flagWidth: u32;
    const x: [u32, u32, u32] = remaining === before ? [rest & 3, 2, rest >>> 2] : [0, 0, rest];
    const lhs = x[0];
    const lhs2 = x[1];
    const lhs3 = x[2];
    zeros2 = lhs;
    flagWidth = lhs2;
    bits2 = lhs3;
    symbol = usizePlus(cpu, symbol, 1 + zeros2);
    position = usizePlus(cpu, position, (width + flagWidth) >>> 0);
    if (zeros2 !== 3) continue;
    while (symbol < counts.length) {
      const flags: u64 = bitsFrom(position);
      const threes = 0 + Math.trunc(ctz64(wrapU64(~flags) | wrapU64(1n << u64(2 * FLAGS_IN_LOAD))) / 2);
      symbol += 3 * threes;
      position += 2 * threes;
      if (threes < FLAGS_IN_LOAD) {
        symbol += int((flags >> u64(2 * threes)) & 3n);
        position += 2;
        break;
      }
    }
    bits2 = int(bitsFrom(position) & 0xffffffffn);
  }
  const len = divCeil(position, 8);
  if (len > src.length) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.CorruptionDetected);
  return new TableDescription(len, symbol - 1, tableLog);
}

/** No description for as many is longer than `PADDED - 16`. */
export function readCounts_136(cpu: D, src: Bytes, tableLogMax: u32, counts: Lasting<i16[]>): TableDescription {
  "use inline";
  let padded: Bytes;
  let bytes: Bytes;
  if (src.length >= 136) {
    const bytes2: Bytes = src.subarray(0, 136);
    bytes = bytes2;
  } else {
    padded = zeros(136);
    if (!(src.length <= 136)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
    padded.set(src);
    bytes = padded;
  }
  const bytes2: Bytes = bytes;
  const bitsFrom = (position: usize): u64 => loadFrom(cpu, bytes2, (0 + Math.trunc(position / 8)) % 128) >> u64(position % 8);
  const first: u64 = bitsFrom(0);
  const tableLog = int(first & 15n) + FSE_TABLE_LOG_MIN;
  if (tableLog > tableLogMax) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.CorruptionDetected);
  const bits = int((first >> 4n) & 0xffffffffn);
  let position: usize = 4 as usize;
  let symbol: usize = 0 as usize;
  let bits2: u32 = bits as u32;
  let remaining: u32 = (1 << tableLog) + 1;
  while (remaining > 1) {
    const loaded: u64 = bitsFrom(position);
    const longMask = 0xffffffff >>> Math.clz32(remaining);
    const short = bits2 & (longMask >>> 1);
    const longComplement = (~bits2 & longMask) >>> 0;
    const width = (bitWidthU32(remaining) - bitOf(short < (longMask ^ remaining) >>> 0)) >>> 0;
    const isHigh = longComplement < (remaining - (longMask >>> 1)) >>> 0;
    const before = remaining;
    remaining = short === 0 ? (before - 1) >>> 0 : u32Minus(cpu, u32Plus(cpu, before, 1), short);
    remaining = isHigh ? u32Plus(cpu, longComplement, 1) : remaining;
    const count = isHigh ? u32Minus(cpu, before, remaining) : (short - 1) >>> 0;
    const at = symbol;
    if (!(at < counts.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.CorruptionDetected);
    counts[at] = (count << 16) >> 16;
    const rest = int((loaded >> u64(width)) & 0xffffffffn);
    let zeros2: u32;
    let flagWidth: u32;
    const x: [u32, u32, u32] = remaining === before ? [rest & 3, 2, rest >>> 2] : [0, 0, rest];
    const lhs = x[0];
    const lhs2 = x[1];
    const lhs3 = x[2];
    zeros2 = lhs;
    flagWidth = lhs2;
    bits2 = lhs3;
    symbol = usizePlus(cpu, symbol, 1 + zeros2);
    position = usizePlus(cpu, position, (width + flagWidth) >>> 0);
    if (zeros2 !== 3) continue;
    while (symbol < counts.length) {
      const flags: u64 = bitsFrom(position);
      const threes = 0 + Math.trunc(ctz64(wrapU64(~flags) | wrapU64(1n << u64(2 * FLAGS_IN_LOAD))) / 2);
      symbol += 3 * threes;
      position += 2 * threes;
      if (threes < FLAGS_IN_LOAD) {
        symbol += int((flags >> u64(2 * threes)) & 3n);
        position += 2;
        break;
      }
    }
    bits2 = int(bitsFrom(position) & 0xffffffffn);
  }
  const len = divCeil(position, 8);
  if (len > src.length) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.CorruptionDetected);
  return new TableDescription(len, symbol - 1, tableLog);
}

export function SPREAD_EMPTY_128(cpu: D): Pinned<Spread128> {
  return pinned(new Spread128(new Uint8Array(128), 0));
}

/** `counts` add up to `1 << table_log`, and the last is not 0. */
export function spreadFill_128(cpu: D, spread: Pinned<Spread128>, counts: Lasting<i16[]>, tableLog: u32): void {
  "use inline";
  const size = int(wrapU64(1n << u64(tableLog)));
  const step = int(u64(size) >> 1n) + int(u64(size) >> 3n) + 3;
  const inverse = wrappingMulUsize(step, wrappingSub(2, step * step));
  spread.stride = wrappingMulUsize(inverse, wrappingSub(2, wrappingMulUsize(step, inverse)));
  const rare: Bytes = zeros(64);
  let rareLen: usize = 0 as usize;
  let start: usize = 0 as usize;
  for (let symbol = 0; symbol < counts.length; symbol++) {
    const count = counts[symbol];
    const index = rareLen % USED_MAX;
    const at = inRange_64(cpu, index);
    rare[at] = symbol & 255;
    rareLen = usizePlus(cpu, rareLen, bitOf(count < 0));
    const end = usizePlus(cpu, start, Math.max(count, 0));
    spreadSet_128(cpu, spread, start, end, symbol & 255);
    start = end;
  }
  if (rareLen <= 64 && rareLen >= 1) {
    const rare2: Bytes = rare.subarray(0, rareLen);
    spreadAddRare_128(cpu, spread, counts, rare2, size);
    return;
  }
}

/** And some more. */
export function spreadSet_128(cpu: D, spread: Pinned<Spread128>, start: usize, end: usize, symbol: u8): void {
  "use inline";
  for (;;) {
    const at = Math.min(start, 64);
    const rest = spread.symbols.subarray(at, 128);
    const rest2 = rest;
    if (rest2.length >= 64) {
      const symbols: Bytes = rest2.subarray(0, 64);
      symbols.set(repeated(symbol, 64));
    }
    start = usizePlus(cpu, start, FILL);
    if (start >= end) return;
  }
}

/** They get the last rows, which the others skip. */
export function spreadAddRare_128(cpu: D, spread: Pinned<Spread128>, counts: Lasting<i16[]>, rare: Bytes, size: usize): void {
  "use inline";
  const stride = spread.stride;
  const end = rare.length;
  const skipped: Lasting<u64[]> = filledFew<u64>(8, 0n);
  let sum: u32 = 0 as u32;
  for (let i = 0; i < end; i++) {
    const place = int(u64(wrappingMulUsize(USIZE_MAX - i, stride)) & u64(size - 1));
    const index = 0 + Math.trunc(place / 64);
    const at = inRange_8(cpu, index);
    skipped[at] |= wrapU64(1n << u64(place % 64));
  }
  const all: Lasting<u64[]> = skipped.slice();
  const it = all[0];
  sum = u32Plus(cpu, sum, popcount64(it));
  const x = sum;
  const it2 = all[1];
  sum = u32Plus(cpu, sum, popcount64(it2));
  const x2 = sum;
  const it3 = all[2];
  sum = u32Plus(cpu, sum, popcount64(it3));
  const x3 = sum;
  const it4 = all[3];
  sum = u32Plus(cpu, sum, popcount64(it4));
  const x4 = sum;
  const it5 = all[4];
  sum = u32Plus(cpu, sum, popcount64(it5));
  const x5 = sum;
  const it6 = all[5];
  sum = u32Plus(cpu, sum, popcount64(it6));
  const x6 = sum;
  const it7 = all[6];
  sum = u32Plus(cpu, sum, popcount64(it7));
  const x7 = sum;
  const it8 = all[7];
  sum = u32Plus(cpu, sum, popcount64(it8));
  const x8 = sum;
  const upTo: Lasting<u32[]> = [x, x2, x3, x4, x5, x6, x7, x8];
  const skipsBySymbol: Bytes = zeros(128);
  for (let i = 0; i < end; i++) {
    const place = int(u64(wrappingMulUsize(USIZE_MAX - i, stride)) & u64(size - 1));
    const fromHere = popcount64(fnsN1At_U648(cpu, skipped, 0 + Math.trunc(place / 64)) >> u64(place % 64));
    const without = usizeMinus(cpu, place, u32Minus(cpu, fnsN1At_U328(cpu, upTo, 0 + Math.trunc(place / 64)), fromHere));
    const index = fnsN1At_U8128(cpu, spread.symbols, without % 64);
    const at = inRange_128(cpu, index);
    skipsBySymbol[at] = u8Plus(cpu, skipsBySymbol[at], 1);
  }
  let start: usize = 0 as usize;
  const count = Math.min(counts.length, 128);
  for (let symbol = 0; symbol < count; symbol++) {
    const count2 = counts[symbol];
    const skips = skipsBySymbol[symbol];
    const end2 = usizePlus(cpu, usizePlus(cpu, start, Math.max(count2, 0)), skips);
    spreadSet_128(cpu, spread, start, end2, symbol & 255);
    start = end2;
  }
  const count2 = Math.min(end, rare.length);
  for (let i = 0; i < count2; i++) {
    const place = int(u64(wrappingMulUsize(USIZE_MAX - i, stride)) & u64(size - 1));
    const symbol = rare[i];
    const index = place % 64;
    const at = inRange_128(cpu, index);
    spread.symbols[at] = symbol as u8;
  }
}
