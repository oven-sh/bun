// Made by tools/from-rust/bun.sh.
import { bitOf, int, u64, wrapU64 } from "dough";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { listed } from "../../rust/buf.ts";
import { wrappingShlU64 } from "../../rust/formatting.ts";
import { codeSequences, coded, pushSequence, startCoding } from "../../highway/stages/coding.ts";
import { LENGTH_CODE_BITS_SHIFT, LITERALS_START, OVERCOPY, SYMBOLS } from "./constants.ts";
import { CodeKind } from "./records.ts";
import { Sequences } from "./records-2.ts";
import { ThrownZstdDecoderErrorError, ZstdDecoderErrorError } from "./records-3.ts";
import { lengthCodeOfMatch, sequencesMark } from "./zstd-encoder-sequences.ts";
import { makeRoom_Mark, makeRoom_U8 } from "./zstd-model-bun-zstd-encoder-vec.ts";

export function sequenceWithCode(cpu: D, literals: u32, literalLen: u32, offset: u32, matchBase: u32): Lasting<u32[]> {
  const matched = lengthCodeOfMatch(cpu, matchBase);
  const lengthBits = ((literals >>> LENGTH_CODE_BITS_SHIFT) + (matched >>> LENGTH_CODE_BITS_SHIFT)) >>> 0;
  const extra: u64 =
    (u64(literalLen) & wrapU64(wrappingShlU64(1n, literals >>> LENGTH_CODE_BITS_SHIFT) - 1n)) |
    wrapU64(
      (u64(matchBase) & wrapU64(wrappingShlU64(1n, matched >>> LENGTH_CODE_BITS_SHIFT) - 1n)) << u64(literals >>> LENGTH_CODE_BITS_SHIFT),
    ) |
    wrapU64((u64(offset) & wrapU64(wrappingShlU64(1n, Math.clz32(offset) ^ 31) - 1n)) << u64(lengthBits));
  const symbols = (literals & 255) | (((CodeKind.Offset * SYMBOLS + (Math.clz32(offset) ^ 31)) & 255) << 8) | ((matched & 255) << 16);
  return [int(extra & 0xffffffffn), int(extra >> 32n), (symbols | ((lengthBits + (Math.clz32(offset) ^ 31)) << 24)) >>> 0];
}

export function sequenceSymbols(cpu: D, sequence: Lasting<u32[]>): Bytes {
  return listed([sequence[2] & 255, (sequence[2] >>> 8) & 255, (sequence[2] >>> 16) & 255]);
}

export function sequenceCode(cpu: D, sequence: Lasting<u32[]>, kind: CodeKind): usize {
  return (sequence[2] >>> (8 * kind)) % 64;
}

export function sequenceExtraBits(cpu: D, sequence: Lasting<u32[]>): [u64, u32] {
  return [u64(sequence[0]) | wrapU64(u64(sequence[1]) << 32n), sequence[2] >>> 24];
}

export function sequencesPush(cpu: D, it: Pinned<Sequences>, literalLen: u32, offset: u32, matchLen: u32): void {
  pushSequence(it.list, literalLen, (matchLen - 3) >>> 0, offset);
}

export function literalCount(cpu: D, it: Pinned<Sequences>, block: Bytes): usize | null {
  const to = Math.trunc(it.list.length / 3);
  let x: usize | null;
  if (Math.trunc(it.list.length / 3) <= 0 + Math.trunc(block.length / 64)) {
    const x2 = block.length;
    let sum: usize = 0;
    for (let i = 0; i < to; i++) {
      sum = sum + (it.list.room[i * 3 + 1] + 3);
    }
    x = Math.max(x2 - sum, 0);
  } else {
    x = null;
  }
  return x;
}

export function sequencesFinish(cpu: D, it: Pinned<Sequences>, block: Bytes, end: u32, pieces: usize): void {
  it.marks.length = 0;
  makeRoom_Mark(cpu, it.marks, pieces + bitOf(pieces !== 0));
  if (it.areCoded) {
    if (!(end <= block.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
    it.literals.add(block.subarray(end));
    it.literalsEnd = it.literals.length;
    return;
  }
  const room = LITERALS_START + block.length + 2 * OVERCOPY;
  makeRoom_U8(cpu, it.literals, room);
  it.literals.lengthen(room);
  const marks = it.marks;
  const spacing = (((0 + Math.trunc(block.length / Math.max(pieces, 1))) >>> 0) + 1) >>> 0;
  const firstDue = pieces === 0 ? 0xffffffff : 0;
  const counts: Lasting<u32[]> = it.counts;
  counts.fill(0);
  const count = Math.trunc(it.list.length / 3);
  let due: u32 = firstDue;
  startCoding();
  for (;;) {
    const run = codeSequences(cpu, it.list.all(), block, it.literals.bytes(), counts, due);
    const start: Lasting<u32[]> = [coded(0), coded(2), coded(1)];
    if (start[0] === count) break;
    due = sequencesMark(cpu, marks, counts, start, run, due, spacing);
  }
  const from = coded(1);
  const to = coded(2);
  let x: Bytes | null;
  if (from <= block.length) {
    x = from === end ? block.subarray(from) : null;
  } else {
    x = null;
  }
  if (x === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const last: Bytes = x;
  it.literals.room.set(last, to);
  const run = last.length >>> 0;
  sequencesMark(cpu, marks, counts, [count, to, from], run, due, spacing);
  sequencesMark(cpu, marks, counts, [count, (to + run) >>> 0, (from + run) >>> 0], 0, firstDue, spacing);
  it.literalsEnd = to + last.length;
}
