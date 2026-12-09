// Made by tools/from-rust/bun.sh.
import { bitOf, copyOver, int, subarray, swap, u64 } from "dough";
import { allFrom, lastPositionFrom } from "../../rust/lists.ts";
import { NOTHING } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { chunkBy, zeros } from "../../rust/buf.ts";
import { Vec, filled, filledFew, isSameList, pinned } from "../../rust/vec.ts";
import { divCeil } from "../../rust/integers.ts";
import { BIT, LEN_LOG, OFFSET_VALUE_REPEATS, PIECES_MAX, SAMPLES, SYMBOLS } from "./constants.ts";
import { BlockWriter, Content } from "./records.ts";
import { Mark, Output, Sequences, Strategy } from "./records-2.ts";
import { ThrownZstdDecoderErrorError, Tuning, ZstdDecoderErrorError } from "./records-3.ts";
import { TIMES_LOG_TABLE } from "./tables-2.ts";
import { blockWriterWrite } from "./zstd-encoder-block.ts";
import { fnsN1At_U32256, fnsN1At_U32512, fnsN1At_U32AndUsize16, inRange_16 } from "./zstd-decoder-array.ts";
import { histogramAdd } from "./zstd-encoder-entropy-histogram.ts";
import {
  countCodes,
  lengthCodeOfLiterals,
  repeatsAfter,
  repeatsResolve,
  sequenceDropLiterals,
  sequenceLiteralLen,
  sequenceMatchBase,
  sequenceOffset,
  sequencesSplitMut,
} from "./zstd-encoder-sequences.ts";
import { sequenceWithCode } from "./zstd-model-bun-zstd-encoder-sequences.ts";

/** How many to consider for a block of `len` bytes. The margin of `worst_case_len()` has room for their headers. */
export function postSplitPieces(cpu: D, len: usize, strategy: Strategy): usize {
  let lenLog: i32;
  let max: usize;
  if (strategy === Strategy.Ultra2) {
    lenLog = 12;
    max = PIECES_MAX;
  } else if (strategy === Strategy.Ultra || strategy === Strategy.Optimal || strategy === Strategy.TreeLazy2) {
    lenLog = 13;
    max = 8;
  } else {
    lenLog = 14;
    max = 4;
  }
  const pieces = int(u64(len) >> u64(lenLog));
  if (pieces < 2) return 0;
  return Math.min(pieces, max);
}

/** For what `after` has more of the symbols `used`, and how many kinds of them there are. */
export function postSplitEntropy(cpu: D, before: Lasting<u32[]>, after: Lasting<u32[]>, used: Bytes): [u32, u32] {
  let total: u32 = 0 as u32;
  let saved: u32 = 0 as u32;
  let kinds: u32 = 0 as u32;
  for (const symbol of used) {
    const count = (fnsN1At_U32256(cpu, after, symbol) - fnsN1At_U32256(cpu, before, symbol)) >>> 0;
    total = (total + count) >>> 0;
    let x: u32;
    if (count < 512) {
      x = TIMES_LOG_TABLE()[count];
    } else {
      const shift = ((((Math.clz32(count) ^ 31) + 2) >>> 0) - LEN_LOG) >>> 0;
      const low = fnsN1At_U32512(cpu, TIMES_LOG_TABLE(), (count >>> shift) + 0);
      const high = fnsN1At_U32512(cpu, TIMES_LOG_TABLE(), (count >>> shift) + 1);
      x =
        (((((low << shift) >>> 0) + (Math.imul((high - low) >>> 0, count % ((1 << shift) >>> 0)) >>> 0)) >>> 0) +
          (Math.imul(Math.imul(shift, count) >>> 0, BIT) >>> 0)) >>>
        0;
    }
    saved = (saved + x) >>> 0;
    kinds = (kinds + bitOf(count !== 0)) >>> 0;
  }
  const count = total;
  let x: u32;
  if (count < 512) {
    x = TIMES_LOG_TABLE()[count];
  } else {
    const shift = ((((Math.clz32(count) ^ 31) + 2) >>> 0) - LEN_LOG) >>> 0;
    const low = fnsN1At_U32512(cpu, TIMES_LOG_TABLE(), (count >>> shift) + 0);
    const high = fnsN1At_U32512(cpu, TIMES_LOG_TABLE(), (count >>> shift) + 1);
    x =
      (((((low << shift) >>> 0) + (Math.imul((high - low) >>> 0, count % ((1 << shift) >>> 0)) >>> 0)) >>> 0) +
        (Math.imul(Math.imul(shift, count) >>> 0, BIT) >>> 0)) >>>
      0;
  }
  return [Math.max(x - saved, 0), kinds];
}

/** `used` are the literals and the symbols of each kind of code. One in `rate` literals is in the histograms. */
export function postSplitEstimate(cpu: D, start: Pinned<Mark>, end: Pinned<Mark>, given: [Bytes, Bytes, Bytes, Bytes], rate: u32): u32 {
  const bytes = given[0];
  const used: Bytes = given[1];
  const used2: Bytes = given[2];
  const used3: Bytes = given[3];
  const literals = Math.imul((end.literals - start.literals) >>> 0, BIT) >>> 0;
  const x: [u32, u32] = postSplitEntropy(cpu, start.histogram, end.histogram, bytes);
  const sampled = x[0];
  const kinds = x[1];
  const compressed =
    ((Math.imul(rate, sampled) >>> 0) + (Math.imul(Math.imul(kinds, (rate - 1) >>> 0) >>> 0, 0 + Math.trunc((BIT * 3) / 4)) >>> 0)) >>> 0;
  const described = (Math.max(compressed, literals) + (Math.imul(((Math.imul(3, kinds) >>> 0) + 250) >>> 0, BIT) >>> 0)) >>> 0;
  const codes: [u32, u32] = postSplitEntropy(cpu, start.codes, end.codes, used);
  const codes2: [u32, u32] = postSplitEntropy(cpu, start.codes, end.codes, used2);
  const codes3: [u32, u32] = postSplitEntropy(cpu, start.codes, end.codes, used3);
  const codes4: Lasting<u32[]> = [
    (codes[0] + (Math.imul(Math.imul(6, codes[1]) >>> 0, BIT) >>> 0)) >>> 0,
    (codes2[0] + (Math.imul(Math.imul(6, codes2[1]) >>> 0, BIT) >>> 0)) >>> 0,
    (codes3[0] + (Math.imul(Math.imul(6, codes3[1]) >>> 0, BIT) >>> 0)) >>> 0,
  ];
  const x2 = Math.min(described, Math.imul(8, literals) >>> 0);
  let sum: u32 = 0;
  for (const item of codes4) {
    sum = sum + item;
  }
  return (((x2 + sum) >>> 0) + 100 * BIT) >>> 0;
}

/** Lists the symbols that occur. */
export function postSplitUsed(cpu: D, counts: Lasting<u32[]>, room: Bytes): Bytes {
  const all: Pinned<Vec<u8>> = pinned(new Vec<u8>());
  for (let item = 0; item < 256; item++) {
    if (fnsN1At_U32256(cpu, counts, item) === 0) continue;
    all.push(item);
  }
  const all2 = all;
  const all3: Lasting<u8[]> = all2.all();
  const count = Math.min(256, all3.length);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const it = all3[i];
    room[i] = it;
    count2++;
  }
  return room.subarray(0, count2);
}

/** Moves the best marks to the front, and returns them. */
export function postSplitChoose(cpu: D, marks: Lasting<Pinned<Mark>[]>, literals: Bytes, rate: usize): Lasting<Pinned<Mark>[]> {
  const histogram: Lasting<u32[]> = filledFew<u32>(256, 0);
  let counted: usize = 0 as usize;
  for (const mark of marks) {
    const piece: Bytes = counted <= mark.literals && mark.literals <= literals.length ? literals.subarray(counted, mark.literals) : NOTHING;
    const size = 0 + Math.trunc(piece.length / SAMPLES) + 1;
    const count = Math.trunc((piece.length + size - 1) / size);
    for (let i = 0; i < count; i++) {
      const part = piece.subarray(i * size, Math.min(i * size + size, piece.length));
      const part2 = part;
      const at = divCeil(part2.length, rate);
      histogramAdd(cpu, histogram, part2.subarray(0, at));
    }
    mark.histogram = histogram.slice();
    counted = mark.literals;
  }
  if (!(marks.length > 0)) return marks;
  const last = marks[marks.length - 1];
  const bytes: Bytes = zeros(256);
  const codes: Bytes = zeros(256);
  const all: Lasting<Bytes[]> = chunkBy(postSplitUsed(cpu, last.codes, codes), (a: u8, b: u8): boolean => (a ^ b) < SYMBOLS);
  let codes2: Lasting<Bytes[]> = all;
  const left: Lasting<Bytes[]> = codes2;
  if (left.length > 0) codes2 = subarray(left, 1);
  const x: Bytes = left.length > 0 ? left[0] : NOTHING;
  const left2: Lasting<Bytes[]> = codes2;
  if (left2.length > 0) codes2 = subarray(left2, 1);
  const x2: Bytes = left2.length > 0 ? left2[0] : NOTHING;
  const left3: Lasting<Bytes[]> = codes2;
  if (left3.length > 0) codes2 = subarray(left3, 1);
  const x3: Bytes = left3.length > 0 ? left3[0] : NOTHING;
  const used: Bytes = postSplitUsed(cpu, last.histogram, bytes);
  const best: Lasting<[u32, usize][]> = filled<[u32, usize]>(16, [0, 0]);
  for (let i = 1; i < marks.length; i++) {
    const end = marks[i];
    const count = Math.min(marks.length, 16);
    const count2 = Math.min(count, i);
    let best2: [u32, usize] | null = null;
    let top: [u32, usize] | null = null;
    for (let i2 = 0; i2 < count2; i2++) {
      const item = (best[i2][0] + postSplitEstimate(cpu, marks[i2], end, [used, x, x2, x3], rate >>> 0)) >>> 0;
      const key: [u32, usize] = [item, i2];
      let x4: boolean;
      if (top === null) {
        x4 = true;
      } else {
        const x5 = key[0];
        const x6 = top[0];
        const x7 = key[1];
        const x8 = top[1];
        x4 = ((x5 < x6 ? -1 : bitOf(x5 > x6)) || (x7 < x8 ? -1 : bitOf(x7 > x8))) < 0;
      }
      if (x4) {
        best2 = [item, i2];
        top = key;
      }
    }
    const found: [u32, usize] | null = best2;
    const at = inRange_16(cpu, i);
    best[at] = found !== null ? found : [0, 0];
  }
  const first = marks.length - 1;
  const at = marks.length - 1;
  let first2: usize = first as usize;
  let at6: usize = at as usize;
  while (at6 !== 0) {
    const next = fnsN1At_U32AndUsize16(cpu, best, at6)[1];
    first2 = first2 - 1;
    at6 = next;
    swap(marks, first2, at6);
  }
  return first2 <= marks.length ? subarray(marks, first2) : [];
}

/** Leaves out what does not matter for the recent offsets at the end. */
export function postSplitDecisive(cpu: D, sequences: Lasting<u32[]>): Lasting<u32[]> {
  const areNew = (it: Lasting<u32[]>): boolean =>
    allFrom(0, 3, i => {
      const self = sequenceOffset(cpu, subarray(it, i * 3, i * 3 + 3));
      return self > OFFSET_VALUE_REPEATS;
    });
  const to = Math.trunc(sequences.length / 3);
  const count = Math.max(to + 1 - 3, 0);
  const start: usize | null = lastPositionFrom(0, count, i => areNew(subarray(sequences, i * 3, (i + 3) * 3)));
  const to2 = Math.trunc(sequences.length / 3);
  const from = start ?? 0;
  const rows: Lasting<u32[]> = from <= to2 ? subarray(sequences, from * 3, to2 * 3) : [];
  return rows;
}

/** A part that ends up uncompressed does not change the recent offsets of a decoder the way the search counted on. */
export function replaceLostRepeats(cpu: D, sequences: Lasting<u32[]>, decoder: Lasting<u32[]>, search: Lasting<u32[]>): void {
  const to = Math.trunc(sequences.length / 3);
  for (let i = 0; i < to; i++) {
    const sequence: Lasting<u32[]> = subarray(sequences, i * 3, i * 3 + 3);
    const found = sequenceOffset(cpu, sequence);
    const hasLiterals = sequenceLiteralLen(cpu, sequence) !== 0;
    const offset = repeatsResolve(cpu, search, found, hasLiterals);
    if (repeatsResolve(cpu, decoder, found, hasLiterals) !== offset) {
      const literalLen = sequenceLiteralLen(cpu, sequence);
      const code = lengthCodeOfLiterals(cpu, literalLen);
      copyOver(
        sequence,
        0,
        sequenceWithCode(cpu, code, literalLen, (offset + OFFSET_VALUE_REPEATS) >>> 0, sequenceMatchBase(cpu, sequence)),
      );
    }
    copyOver(decoder, 0, repeatsAfter(cpu, decoder, sequenceOffset(cpu, sequence), hasLiterals));
    copyOver(search, 0, repeatsAfter(cpu, search, found, hasLiterals));
  }
}

export function postSplitWrite(
  cpu: D,
  writer: Pinned<BlockWriter>,
  bytes: Bytes,
  all: Pinned<Sequences>,
  tuning: Tuning,
  isLast: boolean,
  out: Pinned<Output>,
): void {
  "use noinline";
  const x: [Lasting<u32[]>, Bytes, Lasting<Pinned<Mark>[]>] = sequencesSplitMut(cpu, all);
  const list: Lasting<u32[]> = x[0];
  const literals: Bytes = x[1];
  const marks: Lasting<Pinned<Mark>[]> = x[2];
  const rate = 1 + bitOf(tuning.strategy < Strategy.Optimal) * int(u64(literals.length) >> 14n);
  let searchRepeats: Lasting<u32[]> = writer.repeats.slice();
  const all2: Lasting<Pinned<Mark>[]> = postSplitChoose(cpu, marks, literals, rate);
  const count = Math.max(all2.length + 1 - 2, 0);
  for (let i = 0; i < count; i++) {
    const start = all2[i];
    const end = all2[i + 1];
    const range = (of: (a: Pinned<Mark>) => u32): [usize, usize] => [of(start), of(end)];
    const to2 = Math.trunc(list.length / 3);
    const pair: [usize, usize] = range((it: Pinned<Mark>): u32 => it.sequences);
    const from = pair[0];
    const to3 = pair[1];
    if (!(from <= to3 && to3 <= to2)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
    const sequences: Lasting<u32[]> = subarray(list, from * 3, to3 * 3);
    let repeats: Lasting<u32[]> = writer.repeats.slice();
    let counts: Lasting<u32[]>;
    if (isSameList<u32>(repeats, searchRepeats, (x, y) => x === y) && start.borrowed === 0) {
      const after = (it: Lasting<u32[]>, by: Lasting<u32[]>): Lasting<u32[]> =>
        repeatsAfter(cpu, it, sequenceOffset(cpu, by), sequenceLiteralLen(cpu, by) !== 0);
      const rows: Lasting<u32[]> = postSplitDecisive(cpu, sequences);
      const to4 = Math.trunc(rows.length / 3);
      let sum: Lasting<u32[]> = repeats.slice();
      for (let i2 = 0; i2 < to4; i2++) {
        sum = after(sum, subarray(rows, i2 * 3, i2 * 3 + 3));
      }
      repeats = sum;
      searchRepeats = repeats.slice();
      const all3: Lasting<u32[]> = filledFew<u32>(256, 0);
      for (let i2 = 0; i2 < 256; i2++) {
        all3[i2] = (fnsN1At_U32256(cpu, end.codes, i2) - fnsN1At_U32256(cpu, start.codes, i2)) >>> 0;
      }
      counts = all3;
    } else {
      const to4 = Math.trunc(sequences.length / 3);
      if (to4 > 0) {
        const first: Lasting<u32[]> = subarray(sequences, 0, 3);
        sequenceDropLiterals(cpu, first, start.borrowed);
      }
      replaceLostRepeats(cpu, sequences, repeats, searchRepeats);
      counts = countCodes(cpu, sequences);
    }
    const pair2: [usize, usize] = range((it: Pinned<Mark>): u32 => it.bytes);
    const from2 = pair2[0];
    const to4 = pair2[1];
    if (!(from2 <= to4 && to4 <= bytes.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
    const to6 = Math.trunc(sequences.length / 3);
    const pair3: [usize, usize] = range((it: Pinned<Mark>): u32 => it.literals);
    const from3 = pair3[0];
    const to5 = pair3[1];
    if (!(from3 <= to5 && to5 <= literals.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
    const content = pinned(
      new Content(bytes.subarray(from2, to4), subarray(sequences, 0, to6 * 3), literals.subarray(from3, to5), counts, repeats.slice()),
    );
    const isLast2 = isLast && end.bytes === bytes.length;
    blockWriterWrite(cpu, writer, content, tuning, isLast2, out);
  }
}
