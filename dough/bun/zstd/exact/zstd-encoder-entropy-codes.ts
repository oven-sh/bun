// Made by tools/from-rust/bun.sh.
import { bitOf, int, subarray, u64, wrapU64 } from "dough";
import { Ref, USIZE_MAX } from "../../rust/core.ts";
import { with3 } from "../../rust/lists.ts";
import { NOTHING, kept } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { listed, zeros } from "../../rust/buf.ts";
import { filledFew, isSameList, pinned } from "../../rust/vec.ts";
import { reversed } from "../../rust/formatting.ts";
import { guessCost } from "../../highway/stages/entropy.ts";
import { FEW, LONG_SEQUENCE_COUNT, SYMBOLS } from "./constants.ts";
import { Alphabet, Chosen, CodeKind, CodeTables, CodesPlan, Distribution, FormatEncoding, Histogram64 } from "./records.ts";
import { Normalized, Reuse, Shape, Strategy } from "./records-2.ts";
import { TableSet, ThrownZstdDecoderErrorError, ZstdDecoderErrorError } from "./records-3.ts";
import { INVERSE_PROBABILITY_LOG, START_FRAME_TABLE } from "./tables.ts";
import {
  ALPHABETS,
  CODES_CHOICE_PREDEFINED,
  CODES_CHOICE_REPEATED,
  CODE_KIND_ALL,
  DEFAULT_OFFSETS,
  PREDEFINED,
  SHAPE_EMPTY,
} from "./tables-2.ts";
import {
  arrayGetOrAllocate_TableSetFn,
  fnsN1At_Alphabet3,
  fnsN1At_FormatEncoding3,
  fnsN1At_Reuse3,
  fnsN1At_Shape3,
  fnsN1At_U16256,
  fnsN1At_U32256,
  inRange_3,
  inRange_64,
} from "./zstd-decoder-array.ts";
import { bytesPut } from "./zstd-encoder-bytes.ts";
import { newHistogram_64 } from "./zstd-encoder-entropy-histogram.ts";
import {
  FSE_TABLES_EMPTY_2048256,
  fseTablesBuildForOne_2048256,
  fseTablesBuild_2048256,
  fseTablesCopyFrom_2048256,
  fseTablesCost_2048256,
  fseTablesMaxBits_2048256,
  newNormalized,
  normalizedPredefined,
  normalizedWrite,
  tableLogFor,
} from "./zstd-encoder-entropy-fse.ts";
import { buildAndDescribe_204825664, writeStream } from "./zstd-model-bun-zstd-encoder-entropy.ts";
import { sequenceCode, sequenceSymbols } from "./zstd-model-bun-zstd-encoder-sequences.ts";

export function codesPadded(bits: Bytes): Bytes {
  const padded: Bytes = zeros(64);
  padded.set(bits);
  return kept(padded);
}

export function codesHistogram(cpu: D, kind: CodeKind, counts: Lasting<u32[]>): Pinned<Histogram64> {
  const count = Math.trunc(256 / 64);
  const byKind: Lasting<u32[]> | null = kind < count ? subarray(counts, kind * 64, kind * 64 + 64) : null;
  return newHistogram_64(cpu, byKind !== null ? byKind : filledFew<u32>(64, 0));
}

export function newAlphabet(tableLogMax: u32, predefined: Distribution, extraBits: Bytes): Pinned<Alphabet> {
  const predefined2 = normalizedPredefined(predefined);
  const predefinedCosts: Lasting<u32[]> = filledFew<u32>(64, 0);
  let symbol: usize = 0 as usize;
  while (symbol < SYMBOLS) {
    const share = (Math.abs(predefined2.counts[symbol]) << ((8 - predefined2.tableLog) >>> 0)) & 0xffff;
    predefinedCosts[symbol] = INVERSE_PROBABILITY_LOG()[share];
    symbol++;
  }
  return pinned(new Alphabet(tableLogMax, predefined2.copy(), predefinedCosts.slice(), codesPadded(extraBits).slice()));
}

/** In bits. */
export function alphabetPredefinedCost(cpu: D, alphabet: Pinned<Alphabet>, counts: Lasting<u32[]>): usize | null {
  if (counts.length > alphabet.predefined.maxSymbol + 1) return null;
  const count = Math.min(counts.length, 64);
  let sum: u32 = 0;
  for (let i = 0; i < count; i++) {
    sum = sum + (Math.imul(counts[i], alphabet.predefinedCosts[i]) >>> 0);
  }
  return sum >>> 8;
}

/** In bits, with the description of the table. */
export function alphabetCompressedCost(cpu: D, alphabet: Pinned<Alphabet>, counts: Lasting<u32[]>, total: usize): usize {
  const log = tableLogFor(cpu, alphabet.tableLogMax, total, Math.max(counts.length - 1, 0), 2);
  const normalized = newNormalized(cpu, counts, total, log, total >= 0x800);
  const room: Bytes = zeros(128);
  const descriptionLen = normalizedWrite(cpu, normalized, room);
  const x = descriptionLen * 8;
  let sum: u32 = 0;
  for (const item of counts) {
    const share = Math.max(0 + Math.trunc((0x100 * item) / total), 1);
    sum = sum + (Math.imul(item, fnsN1At_U16256(cpu, INVERSE_PROBABILITY_LOG(), share)) >>> 0);
  }
  return x + (sum >>> 8);
}

export function TABLE_SET_EMPTY(cpu: D): Pinned<TableSet> {
  return pinned(new TableSet(FSE_TABLES_EMPTY_2048256().moved(), [SHAPE_EMPTY, SHAPE_EMPTY, SHAPE_EMPTY]));
}

export function tableSetCopyFrom(cpu: D, tableSet: Pinned<TableSet>, other: Pinned<TableSet>, kind: CodeKind): void {
  const shape = fnsN1At_Shape3(cpu, [other.shapes[0], other.shapes[1], other.shapes[2]], kind);
  const at = inRange_3(cpu, kind);
  tableSet.shapes[at] = shape;
  fseTablesCopyFrom_2048256(cpu, tableSet.tables, other.tables, shape);
}

export function tableSetBuild(cpu: D, tableSet: Pinned<TableSet>, kind: CodeKind, normalized: Pinned<Normalized>): void {
  const next = fseTablesBuild_2048256(tableSet.tables, kind, normalized);
  const at = inRange_3(cpu, kind);
  tableSet.shapes[at] = next;
}

/** How many bytes it takes to tell the number of sequences. */
export function countLen(cpu: D, count: usize): usize {
  return 1 + bitOf(count >= 128) + bitOf(count >= LONG_SEQUENCE_COUNT);
}

/** Also checks that there is room for what has to follow. */
export function writeCount(cpu: D, count: usize, out: Bytes): usize {
  if (!(out.length >= 4)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DstSizeTooSmall);
  const x = out.subarray(0, 4);
  const len = countLen(cpu, count);
  if (len === 1) {
    x[0] = count & 255;
  } else if (len === 2) {
    const x2 = ((count & 0xffff) + 0x8000) & 0xffff;
    const x3: Bytes = reversed(listed([(x2 >>> 0) & 255, (x2 >>> 8) & 255]));
    const lhs = x3[0];
    const lhs2 = x3[1];
    x[0] = lhs;
    x[1] = lhs2;
  } else {
    x[0] = 255;
    const x2 = (count - LONG_SEQUENCE_COUNT) & 0xffff;
    const lhs = (x2 >>> 0) & 255;
    const lhs2 = (x2 >>> 8) & 255;
    x[1] = lhs as u8;
    x[2] = lhs2 as u8;
  }
  return len;
}

export function codesChoiceModes(cpu: D, codesChoice: [FormatEncoding, FormatEncoding, FormatEncoding]): u8 {
  const literalLengths = codesChoice[0];
  const offsets = codesChoice[1];
  const matchLengths = codesChoice[2];
  return ((literalLengths << 6) & 255) | ((offsets << 4) & 255) | ((matchLengths << 2) & 255);
}

export function CHOSEN_PREDEFINED(cpu: D): Pinned<Chosen> {
  return pinned(new Chosen(CODES_CHOICE_PREDEFINED, 0, 0));
}

/** https://github.com/facebook/zstd/pull/1146 */
export function chosenTripsOldDecoders(cpu: D, chosen: Pinned<Chosen>, streamLen: usize): boolean {
  return chosen.lastCompressedLen !== 0 && chosen.lastCompressedLen + streamLen < 4;
}

export function codesSelect_Fn(
  cpu: D,
  alphabet: Pinned<Alphabet>,
  reuse: Reuse,
  repeatedCost: (a: Lasting<u32[]>) => usize | null,
  histogram: Pinned<Histogram64>,
  total: usize,
  strategy: Strategy,
): FormatEncoding {
  const to = histogram.maxSymbol + 1;
  const counts: Lasting<u32[]> = to <= 64 ? subarray(histogram.counts, 0, to) : [];
  const allowsPredefined = histogram.maxSymbol <= alphabet.predefined.maxSymbol;
  if (histogram.largestCount === total) return allowsPredefined && total <= 2 ? FormatEncoding.Basic : FormatEncoding.Rle;
  const isClose = strategy < Strategy.Optimal && reuse !== Reuse.Always && total >= FEW && total < 1000;
  let x: usize | null | undefined;
  if (isClose) {
    const x2 = guessCost(cpu, histogram.counts);
    x = x2 !== 0 ? x2 : null;
  } else {
    x = undefined;
  }
  const estimate: usize | null = x !== undefined ? x : null;
  if (strategy < Strategy.Lazy && estimate === null) {
    if (allowsPredefined) {
      const log = alphabet.predefined.tableLog;
      if ((reuse as Reuse) === Reuse.Always && total < 1000) return FormatEncoding.Repeat;
      const minTotal = int(u64(int(wrapU64(u64(10 - strategy) << u64(log)))) >> 3n);
      if (total < minTotal || histogram.largestCount < int(u64(total) >> u64((log - 1) >>> 0))) return FormatEncoding.Basic;
    }
    return FormatEncoding.Compressed;
  }
  const predefined = alphabetPredefinedCost(cpu, alphabet, counts) ?? USIZE_MAX;
  const x2 = reuse as Reuse;
  const repeated2: usize | null = x2 === Reuse.Never ? null : repeatedCost(counts);
  const repeated3 = repeated2 ?? USIZE_MAX;
  const compressed = estimate !== null ? estimate : alphabetCompressedCost(cpu, alphabet, counts, total);
  return predefined <= repeated3 && predefined <= compressed
    ? FormatEncoding.Basic
    : repeated3 <= compressed
      ? FormatEncoding.Repeat
      : FormatEncoding.Compressed;
}

export function CODE_TABLES_EMPTY(cpu: D): Pinned<CodeTables> {
  return pinned(new CodeTables(null, null, [Reuse.Never, Reuse.Never, Reuse.Never]));
}

export function codeTablesLoad(cpu: D, codeTables: Pinned<CodeTables>, kind: CodeKind, normalized: Pinned<Normalized>, reuse: Reuse): void {
  const lent = new Ref<Pinned<TableSet> | null>(codeTables.current);
  let given: Pinned<TableSet>;
  try {
    given = arrayGetOrAllocate_TableSetFn(cpu, lent, (): Pinned<TableSet> => TABLE_SET_EMPTY(cpu));
  } finally {
    codeTables.current = lent.value;
  }
  const result: Pinned<TableSet> = given;
  tableSetBuild(cpu, result, kind, normalized);
  const at = inRange_3(cpu, kind);
  codeTables.reuse[at] = reuse;
}

/** See [`fse::Tables::max_bits`]. */
export function codeTablesMaxBits(cpu: D, codeTables: Pinned<CodeTables>, kind: CodeKind, code: usize): u32 {
  const x = codeTables.current ?? PREDEFINED();
  const tables = x.tables;
  const shapes: [Shape, Shape, Shape] = [x.shapes[0], x.shapes[1], x.shapes[2]];
  return fseTablesMaxBits_2048256(cpu, tables, fnsN1At_Shape3(cpu, shapes, kind), code);
}

export function codeTablesCopyFrom(cpu: D, codeTables: Pinned<CodeTables>, other: Pinned<CodeTables>): void {
  const from = other.current;
  if (from !== null) {
    const lent = new Ref<Pinned<TableSet> | null>(codeTables.current);
    let given: Pinned<TableSet>;
    try {
      given = arrayGetOrAllocate_TableSetFn(cpu, lent, (): Pinned<TableSet> => TABLE_SET_EMPTY(cpu));
    } finally {
      codeTables.current = lent.value;
    }
    const result: Pinned<TableSet> = given;
    for (const kind of [CODE_KIND_ALL[0], CODE_KIND_ALL[1], CODE_KIND_ALL[2]] as const) {
      tableSetCopyFrom(cpu, result, from, kind);
    }
  }
  const group: [Reuse, Reuse, Reuse] = [other.reuse[0], other.reuse[1], other.reuse[2]];
  codeTables.reuse[0] = group[0];
  codeTables.reuse[1] = group[1];
  codeTables.reuse[2] = group[2];
}

export function codeTablesChosen(
  cpu: D,
  codeTables: Pinned<CodeTables>,
  choice: [FormatEncoding, FormatEncoding, FormatEncoding],
): Pinned<TableSet> {
  const built: Pinned<TableSet> | null =
    choice[0] === FormatEncoding.Basic && choice[1] === FormatEncoding.Basic && choice[2] === FormatEncoding.Basic
      ? null
      : choice[0] === FormatEncoding.Repeat && choice[1] === FormatEncoding.Repeat && choice[2] === FormatEncoding.Repeat
        ? codeTables.current
        : codeTables.next;
  return built ?? PREDEFINED();
}

export function codeTablesAccept(cpu: D, codeTables: Pinned<CodeTables>, choice: [FormatEncoding, FormatEncoding, FormatEncoding]): void {
  if (!(choice[0] === CODES_CHOICE_REPEATED[0] && choice[1] === CODES_CHOICE_REPEATED[1] && choice[2] === CODES_CHOICE_REPEATED[2])) {
    const old = codeTables.current;
    codeTables.current = codeTables.next;
    codeTables.next = old;
  }
  const all: Lasting<FormatEncoding[]> = [choice[0], choice[1], choice[2]];
  for (let i = 0; i < 3; i++) {
    const encoding = all[i];
    switch (encoding) {
      case FormatEncoding.Basic:
      case FormatEncoding.Rle: {
        codeTables.reuse[i] = Reuse.Never as Reuse;
        break;
      }
      case FormatEncoding.Compressed: {
        codeTables.reuse[i] = Reuse.IfComplete as Reuse;
        break;
      }
      default: {
        break;
      }
    }
  }
}

/** Builds the tables for `sequences`, of which there are some, and writes their descriptions. */
export function codeTablesChoose(
  cpu: D,
  codeTables: Pinned<CodeTables>,
  sequences: Lasting<u32[]>,
  counts: Lasting<u32[]>,
  strategy: Strategy,
  out: Bytes,
): Pinned<Chosen> {
  const chosen = CHOSEN_PREDEFINED(cpu);
  const to = Math.trunc(sequences.length / 3);
  if (!(to > 0)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const total = Math.trunc(sequences.length / 3);
  const last: Lasting<u32[]> = subarray(sequences, (to - 1) * 3, (to - 1) * 3 + 3);
  if (
    total < FEW &&
    strategy < Strategy.Lazy &&
    !(Reuse.Always === codeTables.reuse[0] || Reuse.Always === codeTables.reuse[1] || Reuse.Always === codeTables.reuse[2])
  ) {
    const isAlone = (symbol: u8): boolean => fnsN1At_U32256(cpu, counts, symbol) === total;
    const undefined_ = CodeKind.Offset * SYMBOLS + DEFAULT_OFFSETS.counts.length;
    let holds: boolean = total <= 2;
    if (!holds) {
      const all = sequenceSymbols(cpu, last);
      holds = !all.some(x => isAlone(x));
    }
    let holds2: boolean = holds;
    if (holds2) {
      const to2 = undefined_ + 3;
      holds2 = undefined_ <= to2 && to2 <= 256 && isSameList<u32>(subarray(counts, undefined_, to2), filledFew<u32>(3, 0), (x, y) => x === y);
    }
    if (holds2) return chosen;
  }
  const current = codeTables.current ?? PREDEFINED();
  const first = CODE_KIND_ALL[0];
  const second = CODE_KIND_ALL[1];
  const third = CODE_KIND_ALL[2];
  const histograms: Lasting<Pinned<Histogram64>[]> = [
    codesHistogram(cpu, first, counts),
    codesHistogram(cpu, second, counts),
    codesHistogram(cpu, third, counts),
  ];
  const all: Lasting<CodeKind[]> = [CODE_KIND_ALL[0], CODE_KIND_ALL[1], CODE_KIND_ALL[2]];
  for (let i = 0; i < 3; i++) {
    const kind = all[i];
    const histogram = histograms[i];
    const alphabet = fnsN1At_Alphabet3(cpu, ALPHABETS(), kind);
    const reuse = fnsN1At_Reuse3(cpu, [codeTables.reuse[0], codeTables.reuse[1], codeTables.reuse[2]], kind);
    const repeatedCost = (counts2: Lasting<u32[]>): usize | null =>
      fseTablesCost_2048256(
        cpu,
        current.tables,
        fnsN1At_Shape3(cpu, [current.shapes[0], current.shapes[1], current.shapes[2]], kind),
        counts2,
      );
    const next = codesSelect_Fn(cpu, alphabet, reuse, repeatedCost, histogram, total, strategy);
    const at = inRange_3(cpu, kind);
    chosen.choice = with3(chosen.choice, at, next);
  }
  const x = chosen.choice;
  if (
    (x[0] === FormatEncoding.Basic && x[1] === FormatEncoding.Basic && x[2] === FormatEncoding.Basic) ||
    (x[0] === FormatEncoding.Repeat && x[1] === FormatEncoding.Repeat && x[2] === FormatEncoding.Repeat)
  )
    return chosen;
  const lent = new Ref<Pinned<TableSet> | null>(codeTables.next);
  let given: Pinned<TableSet>;
  try {
    given = arrayGetOrAllocate_TableSetFn(cpu, lent, (): Pinned<TableSet> => TABLE_SET_EMPTY(cpu));
  } finally {
    codeTables.next = lent.value;
  }
  const result: Pinned<TableSet> = given;
  const all2: Lasting<CodeKind[]> = [CODE_KIND_ALL[0], CODE_KIND_ALL[1], CODE_KIND_ALL[2]];
  const all3: Lasting<FormatEncoding[]> = [chosen.choice[0], chosen.choice[1], chosen.choice[2]];
  for (let i = 0; i < 3; i++) {
    const kind = all2[i];
    const encoding = all3[i];
    const histogram = histograms[i];
    const alphabet = fnsN1At_Alphabet3(cpu, ALPHABETS(), kind);
    const last2 = sequenceCode(cpu, last, kind);
    if (!(chosen.len <= out.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
    const out2: Bytes = out.subarray(chosen.len);
    switch (encoding) {
      case FormatEncoding.Basic: {
        tableSetCopyFrom(cpu, result, PREDEFINED(), kind);
        break;
      }
      case FormatEncoding.Repeat: {
        tableSetCopyFrom(cpu, result, current, kind);
        break;
      }
      case FormatEncoding.Rle: {
        const next = fseTablesBuildForOne_2048256(cpu, result.tables, kind, last2);
        const at = inRange_3(cpu, kind);
        result.shapes[at] = next;
        if (!(out2.length > 0)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DstSizeTooSmall);
        out2[0] = last2 & 255;
        chosen.len++;
        break;
      }
      default: {
        let total2: usize = Math.trunc(sequences.length / 3);
        const log = tableLogFor(cpu, alphabet.tableLogMax, total2, histogram.maxSymbol, 2);
        const at = inRange_64(cpu, last2);
        const had = histogram.counts[at];
        if (histogram.counts[at] > 1) {
          histogram.counts[at] = (histogram.counts[at] - 1) >>> 0;
          total2--;
        }
        const isHurried = strategy < Strategy.Optimal;
        let x2: [Shape, usize];
        try {
          x2 = buildAndDescribe_204825664(cpu, result.tables, kind, histogram, total2, log, isHurried, out2);
        } finally {
          histogram.counts[at] = had;
        }
        const lhs = x2[0];
        const lhs2 = x2[1];
        const at6 = inRange_3(cpu, kind);
        result.shapes[at6] = lhs;
        chosen.lastCompressedLen = lhs2;
        chosen.len += chosen.lastCompressedLen;
        break;
      }
    }
  }
  return chosen;
}

export function codeTablesPlan(
  cpu: D,
  codeTables: Pinned<CodeTables>,
  sequences: Lasting<u32[]>,
  counts: Lasting<u32[]>,
  strategy: Strategy,
): Pinned<CodesPlan> {
  const descriptions: Bytes = zeros(160);
  const chosen =
    Math.trunc(sequences.length / 3) === 0
      ? CHOSEN_PREDEFINED(cpu)
      : codeTablesChoose(cpu, codeTables, sequences, counts, strategy, descriptions);
  return pinned(new CodesPlan(chosen.moved(), descriptions.slice()));
}

/** Of the descriptions and the stream. */
export function codeTablesEstimatedLen(cpu: D, codeTables: Pinned<CodeTables>, plan: Pinned<CodesPlan>, counts: Lasting<u32[]>): usize {
  const all: Lasting<CodeKind[]> = [CODE_KIND_ALL[0], CODE_KIND_ALL[1], CODE_KIND_ALL[2]];
  const x = plan.chosen.len;
  let sum: usize = 0;
  for (const item of all) {
    const alphabet = fnsN1At_Alphabet3(cpu, ALPHABETS(), item);
    const histogram = codesHistogram(cpu, item, counts);
    const x = fnsN1At_FormatEncoding3(cpu, plan.chosen.choice, item);
    let bits: usize | null;
    if (x === FormatEncoding.Basic) {
      const to = histogram.maxSymbol + 1;
      bits = alphabetPredefinedCost(cpu, alphabet, to <= 64 ? subarray(histogram.counts, 0, to) : []);
    } else if (x === FormatEncoding.Rle) {
      bits = 0;
    } else {
      const result = codeTablesChosen(cpu, codeTables, plan.chosen.choice);
      const to = histogram.maxSymbol + 1;
      bits = fseTablesCost_2048256(
        cpu,
        result.tables,
        fnsN1At_Shape3(cpu, [result.shapes[0], result.shapes[1], result.shapes[2]], item),
        to <= 64 ? subarray(histogram.counts, 0, to) : [],
      );
    }
    let sum2: u32 = 0;
    for (let i = 0; i < 64; i++) {
      sum2 = sum2 + (Math.imul(histogram.counts[i], alphabet.extraBits[i]) >>> 0);
    }
    sum = sum + (0 + Math.trunc(((bits ?? 0) + sum2) / 8));
  }
  return x + sum;
}

/** For a part of the sequences of `plan`. Also tells whether later parts can repeat its tables. */
export function codeTablesWritePart(
  cpu: D,
  codeTables: Pinned<CodeTables>,
  plan: Pinned<CodesPlan>,
  sequences: Lasting<u32[]>,
  describesTables: boolean,
  out: Bytes,
): [usize, boolean] | null {
  const countLen2 = writeCount(cpu, Math.trunc(sequences.length / 3), out);
  if (Math.trunc(sequences.length / 3) === 0) return [countLen2, false];
  const out2: Bytes = countLen2 <= out.length ? out.subarray(countLen2) : NOTHING;
  if (!(out2.length > 0)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const out3 = out2.subarray(1);
  const out4 = out3;
  let choice: [FormatEncoding, FormatEncoding, FormatEncoding];
  let descriptions: Bytes;
  if (describesTables) {
    const descriptions2: Bytes | null = plan.chosen.len <= 160 ? plan.descriptions.subarray(0, plan.chosen.len) : null;
    choice = plan.chosen.choice;
    descriptions = descriptions2 ?? NOTHING;
  } else {
    choice = [FormatEncoding.Repeat, FormatEncoding.Repeat, FormatEncoding.Repeat];
    descriptions = START_FRAME_TABLE();
  }
  out2[0] = codesChoiceModes(cpu, choice);
  const x: true | null = bytesPut(cpu, out4, descriptions);
  if (x === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DstSizeTooSmall);
  const out5: Bytes = descriptions.length <= out4.length ? out4.subarray(descriptions.length) : NOTHING;
  const x2: usize | null = writeStream(cpu, codeTablesChosen(cpu, codeTables, plan.chosen.choice), sequences, out5);
  if (x2 === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.DstSizeTooSmall);
  const len = 1 + descriptions.length + x2;
  if (len < 4 || (describesTables && chosenTripsOldDecoders(cpu, plan.chosen, x2))) return null;
  return [countLen2 + len, true];
}
