// Made by tools/from-rust/bun.sh.
import { check, int, store64, subarray, u64, wrapU64 } from "dough";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { wrappingShrU64 } from "../../rust/integers.ts";
import { wrappingShlU64 } from "../../rust/formatting.ts";
import { bitsDelta, buildTable, stateDelta } from "../../highway/stages/entropy.ts";
import { BITS_SHIFT, SEQUENCES_MIN, STATES, SYMBOLS } from "./constants.ts";
import { BitWriter, FseTables2048256, FseTables6416, Histogram16, Histogram64 } from "./records.ts";
import { Normalized, Shape } from "./records-2.ts";
import { TableSet, ThrownZstdDecoderErrorError, Transform, ZstdDecoderErrorError } from "./records-3.ts";
import { bytesPut } from "./zstd-encoder-bytes.ts";
import {
  fseTablesBuild_2048256,
  fseTablesBuild_6416,
  fseTablesFirstState_2048256,
  newNormalized,
  normalizedWrite,
} from "./zstd-encoder-entropy-fse.ts";
import { fseTablesEncodeMost } from "./zstd-encoder-entropy-fse-2.ts";
import { bitWriterAdd, bitWriterFinish, bitWriterFlush, newBitWriter } from "./zstd-encoder-entropy-bit-writer.ts";

/** With what changes in variables */
export function writeStream(cpu: D, set: Pinned<TableSet>, sequences: Lasting<u32[]>, out: Bytes): usize | null {
  const tables = set.tables;
  const shapes: [Shape, Shape, Shape] = [set.shapes[0], set.shapes[1], set.shapes[2]];
  const x: Pinned<BitWriter> | null = newBitWriter(cpu, out);
  if (x === null) return null;
  const x2 = Math.trunc(sequences.length / 3);
  if (!(x2 >= 1)) return null;
  let left: usize = x2 - 1;
  const symbols = sequences[3 * left + 2];
  const states: Lasting<u32[]> = [
    fseTablesFirstState_2048256(cpu, tables, symbols & 255),
    fseTablesFirstState_2048256(cpu, tables, (symbols >>> 8) & 255),
    fseTablesFirstState_2048256(cpu, tables, (symbols >>> 16) & 255),
  ];
  const low = Math.min(symbols >>> 24, 32);
  const high = Math.max((symbols >>> 24) - 32, 0);
  bitWriterAdd(cpu, x, sequences[3 * left], low);
  const x3: true | null = bitWriterFlush(cpu, x);
  if (x3 === null) return null;
  bitWriterAdd(cpu, x, sequences[3 * left + 1], high);
  const x4: true | null = bitWriterFlush(cpu, x);
  if (x4 === null) return null;
  if (left >= SEQUENCES_MIN) left = fseTablesEncodeMost(cpu, tables, shapes, subarray(sequences, 0, left * 3), x, states);
  let literalState: u32 = states[0];
  let offsetState: u32 = states[1];
  let matchState: u32 = states[2];
  const count = x.count % 8;
  const position = x.words.position >>> 0;
  let bits: u64 = x.bits;
  let count2: u32 = count as u32;
  let position2: u32 = position as u32;
  const out2 = x.words.out;
  const transforms: Lasting<Transform[]> = tables.transforms;
  const nextStates: Lasting<u16[]> = tables.nextStates;
  check(transforms.length >= 0x100 && nextStates.length >= 0x800);
  let at: usize = 3 * left;
  check(at <= sequences.length);
  while (at >= 3) {
    at -= 3;
    const symbols2 = sequences[at + 2];
    const transform = transforms[(symbols2 >>> 8) % 0x100];
    const some = (offsetState + transform.bitsDelta) >>> BITS_SHIFT;
    bits |= wrappingShlU64(u64((offsetState & ((1 << some) - 1)) >>> 0), count2);
    count2 = (count2 + some) >>> 0;
    offsetState = nextStates[(((offsetState >>> some) + transform.stateDelta) >>> 0) % 0x800];
    const transform2 = transforms[(symbols2 >>> 16) % 0x100];
    const some2 = (matchState + transform2.bitsDelta) >>> BITS_SHIFT;
    bits |= wrappingShlU64(u64((matchState & ((1 << some2) - 1)) >>> 0), count2);
    count2 = (count2 + some2) >>> 0;
    matchState = nextStates[(((matchState >>> some2) + transform2.stateDelta) >>> 0) % 0x800];
    const transform3 = transforms[symbols2 % 0x100];
    const some3 = (literalState + transform3.bitsDelta) >>> BITS_SHIFT;
    bits |= wrappingShlU64(u64((literalState & ((1 << some3) - 1)) >>> 0), count2);
    count2 = (count2 + some3) >>> 0;
    literalState = nextStates[(((literalState >>> some3) + transform3.stateDelta) >>> 0) % 0x800];
    let extra: [u64, u32] = [u64(sequences[at]) | wrapU64(u64(sequences[at + 1]) << 32n), symbols2 >>> 24];
    if (extra[1] > 30) {
      if (position2 + 8 > out2.length) return null;
      store64(out2, position2, bits);
      position2 = (position2 + (0 + Math.trunc(count2 / 8))) >>> 0;
      bits = wrappingShrU64(bits, count2 & 56);
      count2 %= 8;
      if (extra[1] > 56) {
        bits |= wrappingShlU64(extra[0] & 0xffffffffn, count2);
        count2 = (count2 + 32) >>> 0;
        if (position2 + 8 > out2.length) return null;
        store64(out2, position2, bits);
        position2 = (position2 + (0 + Math.trunc(count2 / 8))) >>> 0;
        bits = wrappingShrU64(bits, count2 & 56);
        count2 %= 8;
        extra = [extra[0] >> 32n, (extra[1] - 32) >>> 0];
      }
    }
    bits |= wrappingShlU64(extra[0], count2);
    count2 = (count2 + extra[1]) >>> 0;
    if (position2 + 8 > out2.length) return null;
    store64(out2, position2, bits);
    position2 = (position2 + (0 + Math.trunc(count2 / 8))) >>> 0;
    bits = wrappingShrU64(bits, count2 & 56);
    count2 %= 8;
  }
  x.bits = bits;
  x.count = count2;
  x.words.position = position2;
  bitWriterAdd(cpu, x, matchState, shapes[2].log);
  const x5: true | null = bitWriterFlush(cpu, x);
  if (x5 === null) return null;
  bitWriterAdd(cpu, x, offsetState, shapes[1].log);
  const x6: true | null = bitWriterFlush(cpu, x);
  if (x6 === null) return null;
  bitWriterAdd(cpu, x, literalState, shapes[0].log);
  const x7: true | null = bitWriterFlush(cpu, x);
  if (x7 === null) return null;
  return bitWriterFinish(cpu, x);
}

export function buildAndDescribe_204825664(
  cpu: D,
  it: Pinned<FseTables2048256>,
  index: usize,
  histogram: Pinned<Histogram64>,
  total: usize,
  log: u32,
  isHurried: boolean,
  out: Bytes,
): [Shape, usize] {
  const firstState = index * STATES;
  const firstSymbol2 = index * SYMBOLS;
  if (isHurried && log >= 5 && log < 10 && firstState + int(wrapU64(1n << u64(log))) <= 0x800) {
    const description: Bytes = buildTable(cpu, histogram.counts, log, firstState, it.nextStates);
    if (description.length !== 0) {
      const end = histogram.maxSymbol + 1;
      for (let symbol = 0; symbol < end; symbol++) {
        const next = new Transform(stateDelta(symbol), bitsDelta(symbol));
        it.transforms[firstSymbol2 + symbol] = next;
      }
      const x: true | null = bytesPut(cpu, out, description);
      if (x === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DstSizeTooSmall);
      return [new Shape(firstState, firstSymbol2, log, histogram.maxSymbol), description.length];
    }
  }
  const to = histogram.maxSymbol + 1;
  const normalized: Pinned<Normalized> = newNormalized(cpu, to <= 64 ? subarray(histogram.counts, 0, to) : [], total, log, total >= 0x800);
  return [fseTablesBuild_2048256(it, index, normalized), normalizedWrite(cpu, normalized, out)];
}

export function buildAndDescribe_641616(
  cpu: D,
  it: Pinned<FseTables6416>,
  index: usize,
  histogram: Pinned<Histogram16>,
  total: usize,
  log: u32,
  isHurried: boolean,
  out: Bytes,
): [Shape, usize] {
  const firstState = index * STATES;
  const firstSymbol2 = index * SYMBOLS;
  if (isHurried && log >= 5 && log < 10 && firstState + int(wrapU64(1n << u64(log))) <= 64) {
    const description: Bytes = buildTable(cpu, histogram.counts, log, firstState, it.nextStates);
    if (description.length !== 0) {
      const end = histogram.maxSymbol + 1;
      for (let symbol = 0; symbol < end; symbol++) {
        const next = new Transform(stateDelta(symbol), bitsDelta(symbol));
        it.transforms[firstSymbol2 + symbol] = next;
      }
      const x: true | null = bytesPut(cpu, out, description);
      if (x === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DstSizeTooSmall);
      return [new Shape(firstState, firstSymbol2, log, histogram.maxSymbol), description.length];
    }
  }
  const to = histogram.maxSymbol + 1;
  const normalized: Pinned<Normalized> = newNormalized(cpu, to <= 16 ? subarray(histogram.counts, 0, to) : [], total, log, total >= 0x800);
  return [fseTablesBuild_6416(cpu, it, index, normalized), normalizedWrite(cpu, normalized, out)];
}
