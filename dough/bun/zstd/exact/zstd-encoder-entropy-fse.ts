// Made by tools/from-rust/bun.sh.
import { bitOf, copyOver, int, store16, subarray, u64, wrapU64 } from "dough";
import { Ref, wrappingSub } from "../../rust/core.ts";
import { positionFrom } from "../../rust/lists.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { repeated, zeros } from "../../rust/buf.ts";
import { filled, filledFew, pinned } from "../../rust/vec.ts";
import { absI32, divCeil, usizeOf, usizeOfInt } from "../../rust/integers.ts";
import { checkedDivU64, checkedDivUsize } from "../../rust/rare.ts";
import {
  ACCURACY_LOG,
  BITS_SHIFT,
  DISTRIBUTE_EVENLY_UNASSIGNED,
  FSE_TABLE_LOG_MAX,
  FSE_TABLE_LOG_MIN,
  STATES,
  SYMBOLS,
} from "./constants.ts";
import { BitWriter, Distribution, FseTables2048256, FseTables6416 } from "./records.ts";
import { Normalized, Shape, TableDescription } from "./records-2.ts";
import { ThrownZstdDecoderErrorError, Transform, ZstdDecoderErrorError } from "./records-3.ts";
import { ROUND_UP_FROM } from "./tables-2.ts";
import { put8 } from "./members.ts";
import {
  fnsN1At_Transform16,
  fnsN1At_Transform256,
  fnsN1At_U162048,
  fnsN1At_U1664,
  inRange_2048,
  inRange_256,
  inRange_64,
} from "./zstd-decoder-array.ts";
import { u32Plus } from "./zstd-decoder-bounded.ts";
import { chunkAtMut_2 } from "./zstd-encoder-bytes.ts";
import { bitWriterAdd, bitWriterFinish, bitWriterFlush, newBitWriter } from "./zstd-encoder-entropy-bit-writer.ts";
import { readNormalizedCounts } from "./zstd-decoder-fse.ts";

/** For `len` symbols, of which there are at least 2. */
export function tableLogFor(cpu: D, maxLog: u32, len: usize, maxSymbol: usize, minus: u32): u32 {
  const useful = ((Math.clz32(wrappingSub(len, 1) >>> 0) ^ 31) - minus) >>> 0;
  const needed = Math.min(((Math.clz32(len >>> 0) ^ 31) + 1) >>> 0, ((Math.clz32(maxSymbol >>> 0) ^ 31) + 2) >>> 0);
  return Math.min(Math.max(Math.max(Math.min(maxLog, useful), needed), FSE_TABLE_LOG_MIN), FSE_TABLE_LOG_MAX);
}

export function normalizedPredefined(distribution: Distribution): Pinned<Normalized> {
  const counts: Lasting<i16[]> = filledFew<i16>(64, 0);
  const at = distribution.counts.length;
  const used: Lasting<i16[]> = subarray(counts, 0, at);
  copyOver(used, 0, distribution.counts);
  return pinned(new Normalized(counts.slice(), distribution.counts.length - 1, distribution.tableLog));
}

/** Takes a description off the tables of a dictionary. */
export function normalizedRead(cpu: D, bytes: Ref<Bytes>, maxSymbol: usize, logMax: u32): Pinned<Normalized> {
  const counts: Lasting<i16[]> = filledFew<i16>(64, 0);
  const to = maxSymbol + 1;
  if (!(to <= 64)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const used: Lasting<i16[]> = subarray(counts, 0, to);
  let result: TableDescription | null;
  try {
    result = readNormalizedCounts(cpu, bytes.value, used);
  } catch (e) {
    if (!(e instanceof ThrownZstdDecoderErrorError)) throw e;
    result = null;
  }
  if (!(result !== null && result.tableLog <= logMax)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DictionaryCorrupted);
  const description = result;
  if (!(description.len <= bytes.value.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  bytes.value = bytes.value.subarray(description.len);
  return pinned(new Normalized(counts.slice(), description.maxSymbol, description.tableLog));
}

/** `counts` end with a symbol that occurs, have another one, and add up to `total`. */
export function newNormalized(cpu: D, counts: Lasting<u32[]>, total: usize, tableLog: u32, allowsLessThan12: boolean): Pinned<Normalized> {
  if (!(counts.length >= 1)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const maxSymbol = counts.length - 1;
  const normalized = pinned(new Normalized(new Array<i16>(64).fill(0), maxSymbol, tableLog));
  const rare = allowsLessThan12 ? -1 : 1;
  const scale = (62 - tableLog) & 63;
  const x: u64 | null = checkedDivU64(0x4000000000000000n, u64(total));
  if (x === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const rareUpTo = int(u64(total) >> u64(tableLog)) >>> 0;
  let left: i32 = 1 << tableLog;
  let largest: usize = 0 as usize;
  let largestShare: i16 = 0 as i16;
  const count = Math.min(counts.length, 64);
  for (let symbol = 0; symbol < count; symbol++) {
    const count2 = counts[symbol];
    if (count2 === 0) continue;
    if (count2 <= rareUpTo) {
      normalized.counts[symbol] = rare;
      left = (left - 1) | 0;
      continue;
    }
    const scaled: u64 = wrapU64(u64(count2) * x);
    const whole: u64 = scaled >> u64(scale);
    const at = usizeOf(whole);
    const roundsUp = at < 8 && wrapU64(scaled - wrapU64(whole << u64(scale))) > wrapU64(ROUND_UP_FROM()[at] << u64((scale - 20) & 63));
    const share = ((((int(whole & 0xffffn) << 16) >> 16) + bitOf(roundsUp)) << 16) >> 16;
    if (share > largestShare) {
      largest = symbol as usize;
      largestShare = share;
    }
    normalized.counts[symbol] = share;
    left = (left - share) | 0;
  }
  const at = inRange_64(cpu, largest);
  if (0 - left >= normalized.counts[at] >> 1) {
    normalizedDistributeEvenly(cpu, normalized, counts, total, rare);
  } else {
    normalized.counts[at] = ((normalized.counts[at] + ((left << 16) >> 16)) << 16) >> 16;
  }
  return pinned(normalized.copy());
}

/** For when the most frequent symbol cannot make up for the rounding of the others. */
export function normalizedDistributeEvenly(cpu: D, normalized: Pinned<Normalized>, counts: Lasting<u32[]>, total: usize, rare: i16): void {
  "use cold";
  const tableSize = (1 << normalized.tableLog) >>> 0;
  const rareUpTo = int(u64(total) >> u64(normalized.tableLog)) >>> 0;
  let oneUpTo: u32 = int(u64(total * 3) >> u64((normalized.tableLog + 1) >>> 0)) >>> 0;
  let assigned: u32 = 0;
  const count = Math.min(counts.length, 64);
  for (let i = 0; i < count; i++) {
    const count2 = counts[i];
    let x: i16;
    if (count2 === 0) {
      x = 0;
    } else if (count2 <= Math.max(oneUpTo, rareUpTo)) {
      assigned = (assigned + 1) >>> 0;
      total -= count2;
      if (count2 <= rareUpTo) {
        x = rare;
      } else {
        x = 1;
      }
    } else {
      x = DISTRIBUTE_EVENLY_UNASSIGNED;
    }
    normalized.counts[i] = x;
  }
  if (!(tableSize >= assigned)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  let left: u32 = tableSize - assigned;
  const x: usize | null = checkedDivUsize(total, left);
  if (x === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  if (x > oneUpTo) {
    oneUpTo = (0 + Math.trunc((total * 3) / (left * 2))) >>> 0;
    const count2 = Math.min(counts.length, 64);
    for (let i = 0; i < count2; i++) {
      const count3 = counts[i];
      if (normalized.counts[i] === DISTRIBUTE_EVENLY_UNASSIGNED && count3 <= oneUpTo) {
        normalized.counts[i] = 1;
        assigned = (assigned + 1) >>> 0;
        total -= count3;
      }
    }
    if (!(tableSize >= assigned)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
    left = tableSize - assigned;
  }
  if (assigned === counts.length) {
    let best: u32 | null = null;
    let top: u32 | null = null;
    for (const item of counts) {
      if (top === null || (item < top ? -1 : bitOf(item > top)) >= 0) {
        best = item;
        top = item;
      }
    }
    const found: u32 | null = best;
    const firstWithMost: usize | null = positionFrom(0, counts.length, i => found === counts[i]);
    const index2 = firstWithMost ?? 0;
    const at6 = inRange_64(cpu, index2);
    normalized.counts[at6] = ((normalized.counts[at6] + ((left << 16) >> 16)) << 16) >> 16;
    return;
  }
  if (total === 0) {
    if (!normalized.counts.some(x2 => x2 > 0)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
    while (left > 0) {
      const most = left;
      let count2 = 0;
      for (let i = 0; i < 64; i++) {
        if (!(count2 < most)) break;
        if (!(normalized.counts[i] > 0)) continue;
        count2++;
        normalized.counts[i] = ((normalized.counts[i] + 1) << 16) >> 16;
        left = (left - 1) >>> 0;
      }
    }
    return;
  }
  const scale = (62 - normalized.tableLog) >>> 0;
  const half: u64 = wrapU64(wrapU64(1n << u64((scale - 1) >>> 0)) - 1n);
  const step: u64 = wrapU64(wrapU64(u64(left) << u64(scale)) + half) / u64(total);
  let start: u64 = half;
  const count2 = Math.min(counts.length, 64);
  for (let i = 0; i < count2; i++) {
    const count3 = counts[i];
    if (normalized.counts[i] === DISTRIBUTE_EVENLY_UNASSIGNED) {
      const end: u64 = wrapU64(start + wrapU64(u64(count3) * step));
      normalized.counts[i] = (int(wrapU64((end >> u64(scale)) - (start >> u64(scale))) & 0xffffn) << 16) >> 16;
      if (normalized.counts[i] < 1) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
      start = end;
    }
  }
}

/** Returns the length of the description. */
export function normalizedWrite(cpu: D, normalized: Pinned<Normalized>, out: Bytes): usize {
  let position: u32 = 0;
  let bits: u32 = (normalized.tableLog - FSE_TABLE_LOG_MIN) >>> 0;
  let bitCount: u32 = 4;
  const move16Bits = (bits2: Ref<u32>): void => {
    const x: Bytes | null = chunkAtMut_2(cpu, out, position);
    if (x === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DstSizeTooSmall);
    const x2 = bits2.value & 0xffff;
    store16(x, 0, x2 & 0xffff);
    bits2.value = bits2.value >>> 16;
    position = (position + 2) >>> 0;
  };
  let remaining: i32 = ((1 << normalized.tableLog) + 1) | 0;
  let threshold: i32 = 1 << normalized.tableLog;
  let width: u32 = (normalized.tableLog + 1) >>> 0;
  const to = normalized.maxSymbol + 1;
  let rest: Lasting<i16[]> = to <= 64 ? subarray(normalized.counts, 0, to) : [];
  let followsZero: boolean = false as boolean;
  while (remaining > 1) {
    if (followsZero) {
      let count = 0;
      for (const item of rest) {
        if (item !== 0) break;
        count++;
      }
      let zeros2: usize = count;
      rest = zeros2 <= rest.length ? subarray(rest, zeros2) : [];
      while (zeros2 >= 24) {
        zeros2 -= 24;
        bits = (bits + ((0xffff << bitCount) >>> 0)) >>> 0;
        const lent = new Ref<u32>(bits);
        try {
          move16Bits(lent);
        } finally {
          bits = lent.value;
        }
      }
      while (zeros2 >= 3) {
        zeros2 -= 3;
        bits = (bits + ((3 << bitCount) >>> 0)) >>> 0;
        bitCount = (bitCount + 2) >>> 0;
      }
      bits = (bits + ((zeros2 << bitCount) >>> 0)) >>> 0;
      bitCount = (bitCount + 2) >>> 0;
      if (bitCount > 16) {
        const lent = new Ref<u32>(bits);
        try {
          move16Bits(lent);
        } finally {
          bits = lent.value;
        }
        bitCount = (bitCount - 16) >>> 0;
      }
    }
    if (!(rest.length > 0)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
    const count = rest[0];
    const after: Lasting<i16[]> = subarray(rest, 1);
    rest = after;
    const shortBelow = ((((Math.imul(2, threshold) | 0) - 1) | 0) - remaining) | 0;
    remaining = (remaining - absI32(count)) | 0;
    let value: i32 = count + 1;
    if (value >= threshold) value = (value + shortBelow) | 0;
    bits = (bits + ((value << bitCount) >>> 0)) >>> 0;
    bitCount = (bitCount + ((width - bitOf(value < shortBelow)) >>> 0)) >>> 0;
    followsZero = value === 1;
    if (remaining < 1) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
    while (remaining < threshold) {
      width = (width - 1) >>> 0;
      threshold = threshold >> 1;
    }
    if (bitCount > 16) {
      const lent = new Ref<u32>(bits);
      try {
        move16Bits(lent);
      } finally {
        bits = lent.value;
      }
      bitCount = (bitCount - 16) >>> 0;
    }
  }
  const lent = new Ref<u32>(bits);
  try {
    move16Bits(lent);
  } finally {
    bits = lent.value;
  }
  return (((position - 2) >>> 0) + divCeil(bitCount, 8)) >>> 0;
}

export function FSE_TABLES_EMPTY_2048256(): Pinned<FseTables2048256> {
  return pinned(new FseTables2048256(filled<u16>(2048, 0), filledFew<Transform>(256, new Transform(0, 0))));
}

export function FSE_TABLES_EMPTY_6416(cpu: D): Pinned<FseTables6416> {
  return pinned(new FseTables6416(new Array<u16>(64).fill(0), new Array<Transform>(16).fill(new Transform(0, 0))));
}

export function fseTablesCopyFrom_2048256(
  cpu: D,
  fseTables: Pinned<FseTables2048256>,
  other: Pinned<FseTables2048256>,
  shape: Shape,
): void {
  const from = shape.firstState;
  const to = shape.firstState + int(wrapU64(1n << u64(shape.log)));
  const from2 = shape.firstSymbol;
  const to2 = shape.firstSymbol + shape.maxSymbol;
  const pair: [usize, usize] = [from, to];
  const from3 = pair[0];
  const to3 = pair[1];
  if (from3 <= to3 && to3 <= 2048) {
    const to4: Lasting<u16[]> = subarray(fseTables.nextStates, from3, to3);
    if (from <= to && to <= 2048) {
      const from4: Lasting<u16[]> = subarray(other.nextStates, from, to);
      copyOver(to4, 0, from4);
    }
  }
  const pair2: [usize, usize] = [from2, to2];
  const from4 = pair2[0];
  const to4 = pair2[1] + 1;
  if (from4 <= to4 && to4 <= 256) {
    const to5: Lasting<Transform[]> = subarray(fseTables.transforms, from4, to4);
    const to6 = to2 + 1;
    if (from2 <= to6 && to6 <= 256) {
      const from5: Lasting<Transform[]> = subarray(other.transforms, from2, to6);
      copyOver(to5, 0, from5);
      return;
    }
  }
}

/** The table number `index`, for a single symbol, which takes no bits. */
export function fseTablesBuildForOne_2048256(cpu: D, fseTables: Pinned<FseTables2048256>, index: usize, symbol: usize): Shape {
  const firstState = index * STATES;
  const firstSymbol2 = index * SYMBOLS;
  const at = inRange_2048(cpu, firstState);
  fseTables.nextStates[at] = 0;
  const index2 = firstSymbol2 + symbol;
  const at7 = inRange_256(cpu, index2);
  fseTables.transforms[at7] = new Transform(firstState | 0, 0);
  return new Shape(firstState, firstSymbol2, 0, symbol);
}

/** The table number `index`. */
export function fseTablesBuild_2048256(fseTables: Pinned<FseTables2048256>, index: usize, normalized: Pinned<Normalized>): Shape {
  const firstState = index * STATES;
  const firstSymbol2 = index * SYMBOLS;
  const log = normalized.tableLog;
  const size = int(wrapU64(1n << u64(log)));
  const step = int(u64(size) >> 1n) + int(u64(size) >> 3n) + 3;
  const counts: Lasting<i16[]> = normalized.counts;
  const symbolCount = (normalized.maxSymbol % SYMBOLS) + 1;
  const symbolOfState: Bytes = zeros(512);
  const starts: Lasting<u16[]> = filledFew<u16>(64, 0);
  let lastSpread: usize = size - 1;
  let total: i32 = firstState | 0;
  let symbol: usize = 0;
  while (symbol < symbolCount) {
    const count = counts[symbol];
    starts[symbol] = total & 0xffff;
    let x: Transform;
    if (count === 0) {
      x = new Transform(0, ((((log + 1) << BITS_SHIFT) >>> 0) - (size >>> 0)) >>> 0);
    } else if (count === -1 || count === 1) {
      x = new Transform((total - 1) | 0, (((log << BITS_SHIFT) >>> 0) - (size >>> 0)) >>> 0);
    } else {
      const maxBits = (log - (Math.clz32(((count >>> 0) - 1) >>> 0) ^ 31)) >>> 0;
      x = new Transform((total - count) | 0, (((maxBits << BITS_SHIFT) >>> 0) - ((count << maxBits) >>> 0)) >>> 0);
    }
    fseTables.transforms[(firstSymbol2 + symbol) % 0x100] = x;
    if (count === -1) {
      symbolOfState[lastSpread % STATES] = symbol & 255;
      lastSpread = wrappingSub(lastSpread, 1);
    }
    total = (total + absI32(count)) | 0;
    symbol++;
  }
  if (lastSpread === size - 1) {
    const sorted: Bytes = zeros(520);
    let symbol2: usize = 0 as usize;
    let position: usize = 0 as usize;
    while (symbol2 < symbolCount) {
      let filled2: usize = 0 as usize;
      for (;;) {
        const at = position + filled2;
        const at6 = at < STATES ? at : STATES;
        const x = sorted.subarray(0, at6);
        const rest = sorted.subarray(at6, 520);
        const rest2 = rest;
        if (rest2.length >= 8) {
          const eight: Bytes = rest2.subarray(0, 8);
          put8(eight, 0, repeated(symbol2 & 255, 8));
        }
        filled2 += 8;
        if (filled2 >= usizeOfInt(counts[symbol2])) break;
      }
      position += usizeOfInt(counts[symbol2]);
      symbol2++;
    }
    let index2: usize = 0 as usize;
    let state: usize = 0 as usize;
    while (index2 < size) {
      symbolOfState[state % STATES] = sorted[index2 % STATES];
      state = int(u64(state + step) & u64(size - 1));
      index2++;
    }
  } else {
    let symbol2: usize = 0 as usize;
    let state: usize = 0 as usize;
    while (symbol2 < symbolCount) {
      let left: i16 = counts[symbol2];
      while (left > 0) {
        symbolOfState[state % STATES] = symbol2 & 255;
        state = int(u64(state + step) & u64(size - 1));
        while (state > lastSpread) {
          state = int(u64(state + step) & u64(size - 1));
        }
        left = ((left - 1) << 16) >> 16;
      }
      symbol2++;
    }
  }
  let state: usize = 0 as usize;
  while (state < size) {
    const at = symbolOfState[state % STATES] % SYMBOLS;
    fseTables.nextStates[starts[at] % 0x800] = (size + state) & 0xffff;
    starts[at] = (starts[at] + 1) & 0xffff;
    state++;
  }
  return new Shape(firstState, firstSymbol2, log, normalized.maxSymbol);
}

/** The table number `index`. */
export function fseTablesBuild_6416(cpu: D, fseTables: Pinned<FseTables6416>, index: usize, normalized: Pinned<Normalized>): Shape {
  const firstState = index * STATES;
  const firstSymbol2 = index * SYMBOLS;
  const log = normalized.tableLog;
  const size = int(wrapU64(1n << u64(log)));
  const step = int(u64(size) >> 1n) + int(u64(size) >> 3n) + 3;
  const counts: Lasting<i16[]> = normalized.counts;
  const symbolCount = (normalized.maxSymbol % SYMBOLS) + 1;
  const symbolOfState: Bytes = zeros(512);
  const starts: Lasting<u16[]> = filledFew<u16>(64, 0);
  let lastSpread: usize = size - 1;
  let total: i32 = firstState | 0;
  let symbol: usize = 0;
  while (symbol < symbolCount) {
    const count = counts[symbol];
    starts[symbol] = total & 0xffff;
    let x: Transform;
    if (count === 0) {
      x = new Transform(0, ((((log + 1) << BITS_SHIFT) >>> 0) - (size >>> 0)) >>> 0);
    } else if (count === -1 || count === 1) {
      x = new Transform((total - 1) | 0, (((log << BITS_SHIFT) >>> 0) - (size >>> 0)) >>> 0);
    } else {
      const maxBits = (log - (Math.clz32(((count >>> 0) - 1) >>> 0) ^ 31)) >>> 0;
      x = new Transform((total - count) | 0, (((maxBits << BITS_SHIFT) >>> 0) - ((count << maxBits) >>> 0)) >>> 0);
    }
    fseTables.transforms[(firstSymbol2 + symbol) % 16] = x;
    if (count === -1) {
      symbolOfState[lastSpread % STATES] = symbol & 255;
      lastSpread = wrappingSub(lastSpread, 1);
    }
    total = (total + absI32(count)) | 0;
    symbol++;
  }
  if (lastSpread === size - 1) {
    const sorted: Bytes = zeros(520);
    let symbol2: usize = 0 as usize;
    let position: usize = 0 as usize;
    while (symbol2 < symbolCount) {
      let filled2: usize = 0 as usize;
      for (;;) {
        const at = position + filled2;
        const at6 = at < STATES ? at : STATES;
        const x = sorted.subarray(0, at6);
        const rest = sorted.subarray(at6, 520);
        const rest2 = rest;
        if (rest2.length >= 8) {
          const eight: Bytes = rest2.subarray(0, 8);
          put8(eight, 0, repeated(symbol2 & 255, 8));
        }
        filled2 += 8;
        if (filled2 >= usizeOfInt(counts[symbol2])) break;
      }
      position += usizeOfInt(counts[symbol2]);
      symbol2++;
    }
    let index2: usize = 0 as usize;
    let state: usize = 0 as usize;
    while (index2 < size) {
      symbolOfState[state % STATES] = sorted[index2 % STATES];
      state = int(u64(state + step) & u64(size - 1));
      index2++;
    }
  } else {
    let symbol2: usize = 0 as usize;
    let state: usize = 0 as usize;
    while (symbol2 < symbolCount) {
      let left: i16 = counts[symbol2];
      while (left > 0) {
        symbolOfState[state % STATES] = symbol2 & 255;
        state = int(u64(state + step) & u64(size - 1));
        while (state > lastSpread) {
          state = int(u64(state + step) & u64(size - 1));
        }
        left = ((left - 1) << 16) >> 16;
      }
      symbol2++;
    }
  }
  let state: usize = 0 as usize;
  while (state < size) {
    const at = symbolOfState[state % STATES] % SYMBOLS;
    fseTables.nextStates[starts[at] % 64] = (size + state) & 0xffff;
    starts[at] = (starts[at] + 1) & 0xffff;
    state++;
  }
  return new Shape(firstState, firstSymbol2, log, normalized.maxSymbol);
}

/** The most bits that `symbol` takes. One more than the log of the table if it cannot be encoded. */
export function fseTablesMaxBits_2048256(cpu: D, fseTables: Pinned<FseTables2048256>, shape: Shape, symbol: usize): u32 {
  if (symbol > shape.maxSymbol) return (shape.log + 1) >>> 0;
  const transform = fnsN1At_Transform256(cpu, fseTables.transforms, shape.firstSymbol + symbol);
  return divCeil(transform.bitsDelta, 1 << BITS_SHIFT);
}

/** About how many bits symbols with these counts take, if they can be encoded. */
export function fseTablesCost_2048256(cpu: D, fseTables: Pinned<FseTables2048256>, shape: Shape, counts: Lasting<u32[]>): usize | null {
  if (counts.length > shape.maxSymbol + 1) return null;
  let cost: usize = 0;
  if (!(shape.firstSymbol <= 256)) return null;
  const from = shape.firstSymbol;
  const count = Math.min(counts.length, 256 - from);
  for (let i = 0; i < count; i++) {
    const count2 = counts[i];
    const transform = fseTables.transforms[from + i];
    if (count2 === 0) continue;
    const maxBits = (transform.bitsDelta >>> BITS_SHIFT) + 1;
    const below = (((maxBits << BITS_SHIFT) >>> 0) - ((transform.bitsDelta + ((1 << shape.log) >>> 0)) >>> 0)) >>> 0;
    const bits = ((maxBits << ACCURACY_LOG) - ((below << ACCURACY_LOG) >>> shape.log)) >>> 0;
    if (bits >= ((shape.log + 1) << ACCURACY_LOG) >>> 0) return null;
    cost += count2 * bits;
  }
  return int(u64(cost) >> u64(ACCURACY_LOG));
}

/** The state that stands for `symbol` without any bits written. */
export function fseTablesFirstState_2048256(cpu: D, fseTables: Pinned<FseTables2048256>, symbol: u8): u32 {
  "use inline";
  const transform = fnsN1At_Transform256(cpu, fseTables.transforms, symbol);
  const bits = divCeil(transform.bitsDelta, 1 << BITS_SHIFT);
  const state = (((bits << BITS_SHIFT) >>> 0) - transform.bitsDelta) >>> 0;
  return fseTablesNextState_2048256(cpu, fseTables, state >>> bits, transform);
}

/** The state that stands for `symbol` without any bits written. */
export function fseTablesFirstState_6416(cpu: D, fseTables: Pinned<FseTables6416>, symbol: u8): u32 {
  "use inline";
  const transform = fnsN1At_Transform16(cpu, fseTables.transforms, symbol);
  const bits = divCeil(transform.bitsDelta, 1 << BITS_SHIFT);
  const state = (((bits << BITS_SHIFT) >>> 0) - transform.bitsDelta) >>> 0;
  return fseTablesNextState_6416(cpu, fseTables, state >>> bits, transform);
}

export function fseTablesNextState_2048256(cpu: D, fseTables: Pinned<FseTables2048256>, shifted: u32, transform: Transform): u32 {
  "use inline";
  const index = (shifted + transform.stateDelta) >>> 0;
  return fnsN1At_U162048(cpu, fseTables.nextStates, index);
}

export function fseTablesNextState_6416(cpu: D, fseTables: Pinned<FseTables6416>, shifted: u32, transform: Transform): u32 {
  "use inline";
  const index = (shifted + transform.stateDelta) >>> 0;
  return fnsN1At_U1664(cpu, fseTables.nextStates, index);
}

/** With two states that take turns. `None` if there is no room. */
export function fseTablesCompress_6416(cpu: D, fseTables: Pinned<FseTables6416>, shape: Shape, symbols: Bytes, out: Bytes): usize | null {
  "use inline";
  if (!(symbols.length >= 2)) return null;
  const beforeLast = symbols[symbols.length - 2];
  const last = symbols[symbols.length - 1];
  const rest: Bytes = symbols.subarray(0, symbols.length - 2);
  const x: Pinned<BitWriter> | null = newBitWriter(cpu, out);
  if (x === null) return null;
  const due = fseTablesFirstState_6416(cpu, fseTables, last);
  const other = fseTablesFirstState_6416(cpu, fseTables, beforeLast);
  let due2: u32 = due as u32;
  let other2: u32 = other as u32;
  const length = rest.length;
  const count = Math.trunc(length / 2);
  const single = rest.subarray(length - (length % 2));
  const pairs: Bytes = rest.subarray(0, count * 2);
  const single2 = single;
  if (single2.length === 1) {
    const symbol = single2[0];
    const transform = fnsN1At_Transform16(cpu, fseTables.transforms, symbol);
    const bits = u32Plus(cpu, due2, transform.bitsDelta) >>> BITS_SHIFT;
    bitWriterAdd(cpu, x, due2, bits);
    due2 = fseTablesNextState_6416(cpu, fseTables, due2 >>> bits, transform);
    const next = due2;
    due2 = other2;
    other2 = next;
  }
  for (let i = pairs.length - 2; i >= 0; i -= 2) {
    const first = pairs[i];
    const second = pairs[i + 1];
    const transform = fnsN1At_Transform16(cpu, fseTables.transforms, second);
    const bits = u32Plus(cpu, due2, transform.bitsDelta) >>> BITS_SHIFT;
    bitWriterAdd(cpu, x, due2, bits);
    due2 = fseTablesNextState_6416(cpu, fseTables, due2 >>> bits, transform);
    const transform2 = fnsN1At_Transform16(cpu, fseTables.transforms, first);
    const bits2 = u32Plus(cpu, other2, transform2.bitsDelta) >>> BITS_SHIFT;
    bitWriterAdd(cpu, x, other2, bits2);
    other2 = fseTablesNextState_6416(cpu, fseTables, other2 >>> bits2, transform2);
    const x3: true | null = bitWriterFlush(cpu, x);
    if (x3 === null) return null;
  }
  bitWriterAdd(cpu, x, due2, shape.log);
  const x2: true | null = bitWriterFlush(cpu, x);
  if (x2 === null) return null;
  bitWriterAdd(cpu, x, other2, shape.log);
  const x3: true | null = bitWriterFlush(cpu, x);
  if (x3 === null) return null;
  return bitWriterFinish(cpu, x);
}
