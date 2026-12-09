// Made by tools/from-rust/bun.sh.
import { copyOver, int, subarray, u64 } from "dough";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { pinned } from "../../rust/vec.ts";
import { indexInStages, repeatAfterStages, searchInStages, setEffort } from "../../highway/stages/search.ts";
import { hurryCodes, sampleCounts } from "../../highway/stages/entropy.ts";
import {
  bitCountOfSequences,
  bitsOfSequences,
  endOfSequences,
  startSequences,
  stateOfSequences,
  writeSequences,
} from "../../highway/stages/writing.ts";
import { Effort, FoundSequence } from "./records.ts";
import { ZstdStagesProgress, ZstdStagesSearcher, ZstdStagesTables } from "./records-3.ts";

export function TREND_UNKNOWN(cpu: D): Lasting<u32[]> {
  return [0xffffffff, 0, 0xffffffff, 48, 0, 0, 0, 0, 0, 0, 0, 96];
}

export function setEfforts(cpu: D, efforts: [Pinned<Effort>, Pinned<Effort>]): void {
  const all: Lasting<Pinned<Effort>[]> = [pinned(efforts[0].copy()), pinned(efforts[1].copy())];
  for (let i = 0; i < 2; i++) {
    const it = all[i];
    const shares = it.narrowFrom;
    const shares2 = it.allFrom;
    const shares3 = it.secondFrom;
    const shares4 = it.repeatsFrom;
    const shares5 = it.recordsFrom;
    setEffort(i, it.isSingle, it.isHasty, it.isNarrow, it.shortLen, it.cut, it.wideBelow, [shares, shares2, shares3, shares4, shares5]);
  }
}

export function searcherIndex(cpu: D, it: Pinned<ZstdStagesSearcher>, start: usize): true | null {
  const x = it.tables;
  const long: Lasting<u32[]> = x[0];
  const short: Lasting<u32[]> = x[1];
  setEfforts(cpu, it.efforts);
  indexInStages(cpu, it.bytes, long, short, it.index, Math.min(start, it.bytes.length));
  return true;
}

export function searcherSearch_Sequence(cpu: D, it: Pinned<ZstdStagesSearcher>, start: usize, found: Pinned<FoundSequence>): usize | null {
  const x = it.tables;
  const long: Lasting<u32[]> = x[0];
  const short: Lasting<u32[]> = x[1];
  setEfforts(cpu, it.efforts);
  const trend: Lasting<u32[]> = found.trend;
  const sequences = found.sequences;
  const counts: Lasting<u32[]> = found.counts;
  const all: Lasting<u32[]> = found.repeats.slice();
  const offset = all[0];
  const x2 = offset > it.maxDistance ? 0 : offset;
  const offset2 = all[1];
  const x3 = offset2 > it.maxDistance ? 0 : offset2;
  const offset3 = all[2];
  const x4 = offset3 > it.maxDistance ? 0 : offset3;
  const before = Math.trunc(found.sequences.length / 3);
  const end = searchInStages(cpu, it.bytes, long, short, it.index, it.maxDistance, start, sequences, found.literals, counts, trend, [
    x2,
    x3,
    x4,
  ]);
  if (Math.trunc(found.sequences.length / 3) !== before)
    copyOver(found.repeats, 0, [repeatAfterStages(0), repeatAfterStages(1), repeatAfterStages(2)]);
  return end;
}

export function zstdStagesWriteSequences_Sequence(
  cpu: D,
  tables: Pinned<ZstdStagesTables>,
  sequences: Lasting<u32[]>,
  out: Bytes,
  progress: Pinned<ZstdStagesProgress>,
): usize {
  const a = tables.logs[0];
  const b = tables.logs[1];
  const c = tables.logs[2];
  const d = progress.states[0];
  const e = progress.states[1];
  const f = progress.states[2];
  startSequences([a, b, c], [d, e, f], progress.position, progress.bits, progress.bitCount);
  const left = writeSequences(cpu, tables.nextStates, subarray(tables.ranges, 0, 384), sequences, out);
  if (left !== Math.trunc(sequences.length / 3)) {
    copyOver(progress.states, 0, [stateOfSequences(0), stateOfSequences(1), stateOfSequences(2)]);
    const next = endOfSequences();
    const next2: u64 = bitsOfSequences();
    const next3 = bitCountOfSequences();
    progress.position = next;
    progress.bits = next2;
    progress.bitCount = next3;
  }
  return left;
}

export function estimateCounts(cpu: D, bytes: Bytes, sampleLog: u32, counts: Lasting<u32[]>): [u32, u32] | null {
  const weight = Math.min(Math.max(int(u64(bytes.length) >> u64(Math.min(Math.max(sampleLog, 6), 14))), 1), 6);
  const highest = sampleCounts(cpu, bytes, weight, counts);
  return highest !== 0 ? [highest % 0x100, 0 + Math.trunc(highest / 0x100)] : null;
}

export function assignCodes(
  cpu: D,
  counts: Lasting<u32[]>,
  used: usize,
  limit: u32,
  codes: Lasting<u64[]>,
  lens: Bytes,
  perLen: Lasting<u16[]>,
): u32 | null {
  const x = hurryCodes(cpu, counts, used, limit, codes, lens, perLen);
  return x !== 0 ? x : null;
}
