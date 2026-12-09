// Made by tools/from-rust/bun.sh.
import { bitOf, copyOver, int, subarray, u64, wrapU64 } from "dough";
import { NOTHING } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { Vec, filledFew, pinned } from "../../rust/vec.ts";
import { saturatingAddU32 } from "../../rust/integers.ts";
import { wrappingShlU64 } from "../../rust/formatting.ts";
import {
  CUT_FROM,
  LENGTH_CODE_BITS_SHIFT,
  LITERALS_START,
  OFFSET_VALUE_REPEATS,
  STATE_BITS,
  SYMBOLS,
  ZSTD_STAGES_SLACK,
} from "./constants.ts";
import { CodeKind, FoundSequence } from "./records.ts";
import { Mark, Sequences } from "./records-2.ts";
import { ThrownZstdDecoderErrorError, ZstdDecoderErrorError, ZstdStagesSearcher } from "./records-3.ts";
import {
  INITIAL_REPEAT_OFFSETS,
  LITERAL_LENGTH_BASES,
  LITERAL_LENGTH_BITS,
  MATCH_LENGTH_BASES,
  MATCH_LENGTH_BITS,
  OF_LITERALS_SHORT,
  OF_MATCH_SHORT,
} from "./tables-2.ts";
import { fnsN1At_U3236, fnsN1At_U324, fnsN1At_U3253, fnsN1At_U836, fnsN1At_U853, inRange_256 } from "./zstd-decoder-array.ts";
import { u32Plus } from "./zstd-decoder-bounded.ts";
import { searcherSearch_Sequence } from "./zstd-model-bun-highway-zstd-stages.ts";
import { makeRoom_Sequence, makeRoom_U8 } from "./zstd-model-bun-zstd-encoder-vec.ts";
import { sequenceCode, sequenceExtraBits, sequenceSymbols, sequenceWithCode } from "./zstd-model-bun-zstd-encoder-sequences.ts";

export function REPEATS_INITIAL(cpu: D): Lasting<u32[]> {
  return INITIAL_REPEAT_OFFSETS().slice();
}

/** Without literals in front of a match, the numbers of the repeats are shifted by one. */
export function repeatsGet(cpu: D, repeats: Lasting<u32[]>, number: u32): u32 {
  "use inline";
  const first = repeats[0];
  const second = repeats[1];
  const third = repeats[2];
  return fnsN1At_U324(cpu, [first, second, third, (first - 1) >>> 0], number);
}

export function repeatsResolve(cpu: D, repeats: Lasting<u32[]>, value: u32, hasLiterals: boolean): u32 {
  "use inline";
  if (value > OFFSET_VALUE_REPEATS) {
    const offset = (value - OFFSET_VALUE_REPEATS) >>> 0;
    return offset;
  }
  return repeatsGet(cpu, repeats, (value - bitOf(hasLiterals)) >>> 0);
}

export function repeatsAfter(cpu: D, repeats: Lasting<u32[]>, value: u32, hasLiterals: boolean): Lasting<u32[]> {
  "use inline";
  const first = repeats[0];
  const second = repeats[1];
  const third = repeats[2];
  if (value > OFFSET_VALUE_REPEATS) {
    const offset = (value - OFFSET_VALUE_REPEATS) >>> 0;
    return [offset, first, second];
  }
  const number = (value - bitOf(hasLiterals)) >>> 0;
  if (number === 0) return repeats.slice();
  if (number === 1) return [second, first, third];
  return [repeatsGet(cpu, repeats, number), first, second];
}

export function newLengthCode(kind: CodeKind, code: u32, bits: u32): u32 {
  return (((Math.imul(kind | 0, SYMBOLS | 0) >>> 0) + code) | (bits << LENGTH_CODE_BITS_SHIFT)) >>> 0;
}

/** For the lengths from 0 on, given the bits of each code. */
export function lengthCodeTable_128(kind: CodeKind, bits: Bytes): Lasting<u32[]> {
  const table: Lasting<u32[]> = filledFew<u32>(128, 0);
  let len: usize = 0 as usize;
  let code: usize = 0 as usize;
  let end: usize = 1 as usize;
  while (len < 128) {
    if (len === end) {
      code++;
      end += int(wrapU64(1n << u64(bits[code])));
    }
    table[len] = newLengthCode(kind, code >>> 0, bits[code]);
    len++;
  }
  return table;
}

/** For the lengths from 0 on, given the bits of each code. */
export function lengthCodeTable_64(kind: CodeKind, bits: Bytes): Lasting<u32[]> {
  const table: Lasting<u32[]> = filledFew<u32>(64, 0);
  let len: usize = 0 as usize;
  let code: usize = 0 as usize;
  let end: usize = 1 as usize;
  while (len < 64) {
    if (len === end) {
      code++;
      end += int(wrapU64(1n << u64(bits[code])));
    }
    table[len] = newLengthCode(kind, code >>> 0, bits[code]);
    len++;
  }
  return table;
}

export function lengthCodeOfLiterals(cpu: D, len: u32): u32 {
  "use inline";
  if (len < 64) {
    const code = OF_LITERALS_SHORT()[len];
    return code;
  }
  return newLengthCode(CodeKind.LiteralLength, ((Math.clz32(len) ^ 31) + 19) >>> 0, Math.clz32(len) ^ 31);
}

/** `base` is the length less [`MIN_MATCH`]. */
export function lengthCodeOfMatch(cpu: D, base: u32): u32 {
  "use inline";
  if (base < 128) {
    const code = OF_MATCH_SHORT()[base];
    return code;
  }
  return newLengthCode(CodeKind.MatchLength, ((Math.clz32(base) ^ 31) + 36) >>> 0, Math.clz32(base) ^ 31);
}

export function sequenceLiteralLen(cpu: D, sequence: Lasting<u32[]>): u32 {
  const code = sequenceCode(cpu, sequence, CodeKind.LiteralLength);
  const bits = fnsN1At_U836(cpu, LITERAL_LENGTH_BITS(), code);
  return (
    (fnsN1At_U3236(cpu, LITERAL_LENGTH_BASES(), code) +
      int(sequenceExtraBits(cpu, sequence)[0] & wrapU64(wrappingShlU64(1n, bits) - 1n) & 0xffffffffn)) >>>
    0
  );
}

/** The length less [`MIN_MATCH`]. */
export function sequenceMatchBase(cpu: D, sequence: Lasting<u32[]>): u32 {
  const literals = sequenceCode(cpu, sequence, CodeKind.LiteralLength);
  const code = sequenceCode(cpu, sequence, CodeKind.MatchLength);
  const extra: u64 = sequenceExtraBits(cpu, sequence)[0] >> u64(fnsN1At_U836(cpu, LITERAL_LENGTH_BITS(), literals));
  return (
    (fnsN1At_U3253(cpu, MATCH_LENGTH_BASES(), code) +
      int(extra & wrapU64(wrappingShlU64(1n, fnsN1At_U853(cpu, MATCH_LENGTH_BITS(), code)) - 1n) & 0xffffffffn)) >>>
    0
  );
}

export function sequenceOffset(cpu: D, sequence: Lasting<u32[]>): u32 {
  const code = sequenceCode(cpu, sequence, CodeKind.Offset) >>> 0;
  const x: [u64, u32] = sequenceExtraBits(cpu, sequence);
  const extra: u64 = x[0];
  const count = x[1];
  return ((1 << code) | int((extra >> u64((count - code) >>> 0)) & 0xffffffffn)) >>> 0;
}

export function sequenceDropLiterals(cpu: D, sequence: Lasting<u32[]>, count: u32): void {
  const literalLen = (sequenceLiteralLen(cpu, sequence) - count) >>> 0;
  const code = lengthCodeOfLiterals(cpu, literalLen);
  copyOver(sequence, 0, sequenceWithCode(cpu, code, literalLen, sequenceOffset(cpu, sequence), sequenceMatchBase(cpu, sequence)));
}

export function sequencesCount(cpu: D, counts: Lasting<u32[]>, sequence: Lasting<u32[]>): void {
  "use inline";
  const all = sequenceSymbols(cpu, sequence);
  for (const symbol of all) {
    const at = inRange_256(cpu, symbol);
    counts[at] = u32Plus(cpu, counts[at], 1);
  }
}

export function countCodes(cpu: D, sequences: Lasting<u32[]>): Lasting<u32[]> {
  const counts: Lasting<u32[]> = filledFew<u32>(256, 0);
  const to = Math.trunc(sequences.length / 3);
  for (let i = 0; i < to; i++) {
    const sequence: Lasting<u32[]> = subarray(sequences, i * 3, i * 3 + 3).slice();
    sequencesCount(cpu, counts, sequence);
  }
  return counts;
}

export function highestOffsetCode(cpu: D, counts: Lasting<u32[]>): usize {
  const from = CodeKind.Offset * SYMBOLS;
  const end = 0 + Math.trunc(SYMBOLS / 2);
  const count = Math.min(end, 256 - from);
  let sum: u32 = 0;
  for (let item = 0; item < count; item++) {
    sum = Math.max(sum, counts[from + item] !== 0 ? item : 0);
  }
  return sum;
}

/** On average, states take so much less than they can that it makes up for the extra bits of lengths up to 128. */
export function streamLenMax(cpu: D, sequences: Lasting<u32[]>, counts: Lasting<u32[]>): usize {
  if (Math.trunc(sequences.length / 3) < 64) return Math.trunc(sequences.length / 3) * 12;
  return (
    0 +
    Math.trunc((Math.trunc(sequences.length / 3) * (STATE_BITS + highestOffsetCode(cpu, counts))) / 8) +
    Math.min(Math.trunc(sequences.length / 3), 0x400) * 4
  );
}

/** `run` literals start at `start`, and get to `next`. Returns where the next mark is due. */
export function sequencesMark(
  cpu: D,
  marks: Pinned<Vec<Pinned<Mark>>>,
  codes: Lasting<u32[]>,
  start: Lasting<u32[]>,
  run: u32,
  next: u32,
  spacing: u32,
): u32 {
  "use cold";
  const sequences = start[0];
  const literals = start[1];
  const bytes = start[2];
  while (next <= saturatingAddU32(bytes, run) && marks.length < marks.capacity()) {
    const borrowed = Math.min(Math.max(next - bytes, 0), Math.max(run - CUT_FROM, 0));
    marks.push(
      pinned(
        new Mark(
          sequences,
          (((literals - LITERALS_START) >>> 0) + borrowed) >>> 0,
          (bytes + borrowed) >>> 0,
          borrowed,
          codes.slice(),
          filledFew<u32>(256, 0),
        ),
      ),
    );
    next = (Math.max(next, bytes) + spacing) >>> 0;
  }
  return next;
}

export function sequencesClearFor(cpu: D, sequences: Pinned<Sequences>, blockLen2: usize, minMatch: u32): void {
  const shortest = minMatch === 3 ? 3 : 4;
  sequences.areCoded = false as boolean;
  sequences.list.length = 0;
  makeRoom_Sequence(cpu, sequences.list, 0 + Math.trunc(blockLen2 / shortest) + ZSTD_STAGES_SLACK);
}

/** With what it finds from `start` on. Returns how far that goes. */
export function sequencesFill(
  cpu: D,
  sequences: Pinned<Sequences>,
  searcher: Pinned<ZstdStagesSearcher>,
  start: usize,
  repeats: Lasting<u32[]>,
  trend: Lasting<u32[]>,
): u32 {
  const len = Math.max(searcher.bytes.length - start, 0);
  makeRoom_U8(cpu, sequences.literals, LITERALS_START + len + ZSTD_STAGES_SLACK);
  sequences.literals.resize(LITERALS_START, 0);
  sequences.counts.fill(0);
  sequences.areCoded = true as boolean;
  const found = pinned(new FoundSequence(sequences.list, sequences.literals, sequences.counts, repeats, trend));
  const x: usize | null = searcherSearch_Sequence(cpu, searcher, start, found);
  if (x === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  return (x - start) >>> 0;
}

export function sequencesSplitMut(cpu: D, sequences: Pinned<Sequences>): [Lasting<u32[]>, Bytes, Lasting<Pinned<Mark>[]>] {
  const literals: Bytes | null =
    LITERALS_START <= sequences.literalsEnd && sequences.literalsEnd <= sequences.literals.length
      ? sequences.literals.room.subarray(LITERALS_START, sequences.literalsEnd)
      : null;
  return [sequences.list.all(), literals ?? NOTHING, sequences.marks.all()];
}
