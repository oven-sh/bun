// Made by tools/from-rust/bun.sh.
import { int, subarray, u64, wrapU64 } from "dough";
import { NOTHING } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { minU64 } from "../../rust/integers.ts";
import { saturatingAddUsize } from "../../rust/formatting.ts";
import { BLOCK_LEN_MAX, INDEX_BITS, INDEX_GAP, REACH_MAX, ZSTD_STAGES_SCRATCH_LEN } from "./constants.ts";
import { History, Sequences, Staged, StagedMemory, Stages } from "./records-2.ts";
import { ThrownAllocError, ThrownZstdDecoderErrorError, ZstdDecoderErrorError, ZstdStagesSearcher } from "./records-3.ts";
import { searcherIndex } from "./zstd-model-bun-highway-zstd-stages.ts";
import { sequencesFill } from "./zstd-encoder-sequences.ts";
import { makeRoom_U32 } from "./zstd-model-bun-zstd-encoder-vec.ts";
import { stagesFor } from "./zstd-encoder-levels.ts";
import { tryZeroed_U32 } from "./zstd-model-bun-core-vec.ts";

export function stagedMemoryDefault(cpu: D): Pinned<StagedMemory> {
  return pinned(new StagedMemory(new Vec<u32>(), new Vec<u32>(), 0));
}

/** Makes `kept` the index of the next byte. */
export function stagedMemoryLowerIndices(cpu: D, stagedMemory: Pinned<StagedMemory>, kept2: usize): void {
  "use cold";
  const by = Math.min(stagedMemory.next - kept2, 1 << INDEX_BITS);
  const all: Lasting<u32[]> = stagedMemory.entries.all();
  for (let i = 0; i < all.length; i++) {
    const isKept = all[i] % (1 << INDEX_BITS) >= by;
    all[i] = isKept ? (all[i] - by) >>> 0 : 0;
  }
  stagedMemory.next = kept2;
}

/** The table for short matches comes first. */
export function stagedGrow(cpu: D, staged: Pinned<Staged>, memory: Pinned<StagedMemory>, logs: [u32, u32]): void {
  const x = staged.logs;
  const oldLong = x[0];
  const oldShort = x[1];
  const long = logs[0];
  const short = logs[1];
  const len = int(wrapU64(1n << u64(long))) + int(wrapU64(1n << u64(short)));
  if (staged.seen === 0 && memory.entries.length < len) {
    memory.entries.become(new Vec<u32>());
    let result: Pinned<Vec<u32>>;
    try {
      result = tryZeroed_U32(cpu, len);
    } catch (e) {
      if (!(e instanceof ThrownAllocError)) throw e;
      throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.MemoryAllocation);
    }
    memory.entries.become(result);
  } else if ((staged.seen as usize) !== 0) {
    if (memory.entries.length < len) {
      makeRoom_U32(cpu, memory.entries, len);
      memory.entries.resize(len, 0);
    }
    const tables: [[usize, usize, u32, u32], [usize, usize, u32, u32]] = [
      [int(wrapU64(1n << u64(oldShort))), int(wrapU64(1n << u64(short))), long, (long - oldLong) >>> 0],
      [0, 0, short, (short - oldShort) >>> 0],
    ];
    const all: Lasting<[usize, usize, u32, u32][]> = [tables[0], tables[1]];
    for (const item of all) {
      const from = item[0];
      const to = item[1];
      const log = item[2];
      const shift = item[3];
      if (from === to && shift === 0) continue;
      const end = int(wrapU64(1n << u64(log)));
      for (let at = end - 1; at >= 0; at--) {
        const at6 = from + int(u64(at) >> u64(shift));
        const entry: u32 | null = at6 < memory.entries.length ? memory.entries.room[at6] : null;
        const at7 = to + at;
        if (at7 < memory.entries.length && entry !== null) memory.entries.room[at7] = entry;
      }
    }
  }
  staged.logs = logs as [u32, u32];
}

/** For what is from `start` of `bytes` on. Also returns where that is in what the searcher has. */
export function stagedSearcher(
  cpu: D,
  staged: Pinned<Staged>,
  memory: Pinned<StagedMemory>,
  bytes: Bytes,
  start: usize,
  stages: Pinned<Stages>,
): [Pinned<ZstdStagesSearcher>, usize] {
  const x = staged.logs;
  const len = Math.max(bytes.length - start, 0);
  const long = x[0];
  const short = x[1];
  const long2 = Math.max(long, stages.logs[0]);
  const short2 = Math.max(short, stages.logs[1]);
  if (!(long2 === staged.logs[0] && short2 === staged.logs[1])) stagedGrow(cpu, staged, memory, [long2, short2]);
  makeRoom_U32(cpu, memory.scratch, ZSTD_STAGES_SCRATCH_LEN);
  if (staged.seen === 0) memory.next += INDEX_GAP;
  const maxDistance = Math.min(REACH_MAX, int(wrapU64(1n << u64(staged.windowLog))));
  const known = Math.min(Math.min(start, staged.seen), maxDistance);
  if (memory.next + len > 1 << INDEX_BITS) stagedMemoryLowerIndices(cpu, memory, known + INDEX_GAP);
  const index = (memory.next - known) >>> 0;
  const next = saturatingAddUsize(staged.seen, len);
  memory.next = memory.next + len;
  staged.seen = next;
  const at = int(wrapU64(1n << u64(short2)));
  const tables: [Lasting<u32[]>, Lasting<u32[]>] | null =
    at <= memory.entries.length ? [subarray(memory.entries.room, 0, at), subarray(memory.entries.room, at, memory.entries.length)] : null;
  if (tables === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const short3: Lasting<u32[]> = tables[0];
  const rest: Lasting<u32[]> = tables[1];
  const from = start - known;
  if (!(from <= bytes.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const to = int(wrapU64(1n << u64(long2)));
  if (!(to <= rest.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const searcher = pinned(
    new ZstdStagesSearcher(bytes.subarray(from), index, maxDistance, stages.efforts, [subarray(rest, 0, to), short3]),
  );
  return [searcher, known];
}

/** For what precedes the input. */
export function stagedLoad(cpu: D, staged: Pinned<Staged>, memory: Pinned<StagedMemory>, earlier: Bytes): void {
  const stages = stagesFor(cpu, staged.level, wrapU64(1n << u64(staged.windowLog)));
  const x = stages.efforts;
  const x2 = stages.logs;
  const effort = pinned(x[0].copy());
  const long = x2[0];
  const short = x2[1];
  const log = effort.isHasty ? short : long;
  const start = Math.max(earlier.length - int(wrapU64(8n << u64(log))), 0);
  const x3: [Pinned<ZstdStagesSearcher>, usize] = stagedSearcher(cpu, staged, memory, earlier, start, stages);
  const searcher = x3[0];
  const start2 = x3[1];
  const x4: true | null = searcherIndex(cpu, searcher, start2);
  if (x4 === null) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
}

export function stagedSkip(cpu: D, staged: Pinned<Staged>, memory: Pinned<StagedMemory>, len: usize): void {
  if (staged.seen !== 0) {
    const next = saturatingAddUsize(staged.seen, len);
    memory.next = memory.next + len;
    staged.seen = next;
    return;
  }
}

/** `total_len` is that of the frame. Returns how far the sequences go. */
export function stagedSearch(
  cpu: D,
  staged: Pinned<Staged>,
  memory: Pinned<StagedMemory>,
  history: Pinned<History>,
  totalLen: u64 | null,
  sequences: Pinned<Sequences>,
  repeats: Lasting<u32[]>,
): u32 {
  const len = (history.start <= history.prefix.length ? history.prefix.subarray(history.start) : NOTHING).length;
  const expectedLen: u64 =
    totalLen !== null ? totalLen : totalLen === null && staged.seen + len >= BLOCK_LEN_MAX ? 0xffffffffffffffffn : u64(BLOCK_LEN_MAX);
  const stages = stagesFor(cpu, staged.level, minU64(expectedLen, wrapU64(1n << u64(staged.windowLog))));
  const x: [Pinned<ZstdStagesSearcher>, usize] = stagedSearcher(cpu, staged, memory, history.prefix, history.start, stages);
  const searcher = x[0];
  const start = x[1];
  return sequencesFill(cpu, sequences, searcher, start, repeats, staged.trend);
}
