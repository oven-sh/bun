// Made by tools/from-rust/bun.sh.
import { int, u64, wrapU64 } from "dough";
import type { D } from "../../highway/lanes.ts";
import { capacityOfRungs } from "../../highway/ladder/rungs.ts";
import { Vec } from "../../rust/vec.ts";
import { nextMultipleOf, wrappingShrU64 } from "../../rust/integers.ts";
import { Hasher } from "./records.ts";
import { MatchState } from "./records-2.ts";
import { ThrownAllocError, ThrownZstdDecoderErrorError, ZstdDecoderErrorError } from "./records-3.ts";
import { ladderStateFinalLen } from "./zstd-encoder-matches-ladder.ts";
import { tryZeroed_U32 } from "./zstd-model-bun-core-vec.ts";

export function memoryMakeRoom_U32(cpu: D, memory: Pinned<Vec<u32>>, len: usize): void {
  if (memory.length < nextMultipleOf(len, 16)) {
    memory.become(new Vec<u32>());
    let result: Pinned<Vec<u32>>;
    try {
      result = tryZeroed_U32(cpu, nextMultipleOf(len, 16));
    } catch (e) {
      if (!(e instanceof ThrownAllocError)) throw e;
      throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.MemoryAllocation);
    }
    memory.become(result);
  }
}

export function tablesLen(cpu: D, it: Pinned<MatchState>): [usize, usize] {
  const ladder = it.ladder;
  if (ladder !== null) {
    const len = capacityOfRungs(ladder.ladder);
    return [len * 4, ladderStateFinalLen(cpu, ladder, it.tuning) * 4];
  }
  return [it.tables.indices.capacity() * 4, (it.tables.hashLen + it.tables.chainLen) * 4];
}

export function hasherHash(cpu: D, it: Hasher, word: u64): usize {
  "use inline";
  return int(wrappingShrU64(wrapU64(word * it.multiplier), it.shift) & 0xffffffffffn);
}
