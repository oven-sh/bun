// Made by tools/from-rust/bun.sh.
import { ctz64, load64, subarray, u64 } from "dough";
import { Ref } from "../../rust/core.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { pinned } from "../../rust/vec.ts";
import { oneOf } from "../../rust/pointers.ts";
import type { One } from "../../rust/pointers.ts";
import { Attached, FastSearcher, Hasher } from "./records.ts";
import { History, MatchState, MatchesProgress, Near, Sequences } from "./records-2.ts";
import { u32Plus } from "./zstd-decoder-bounded.ts";
import { chunkAt_10 } from "./zstd-encoder-bytes.ts";
import {
  fastSearcherScanPrefix_AnyFalse,
  fastSearcherScanPrefix_AnyTrue,
  fastSearcherScanPrefix_MostlyNearTrue,
} from "./zstd-encoder-matches-fast-2.ts";
import {
  fastSearcherScanPrefix_PositionsTrue,
  fastSearcherSearchWithAttached,
  fastSearcherSearchWithOlder,
} from "./zstd-encoder-matches-fast-3.ts";
import { fillGap_False, fillGap_True, hashInsert_Dictionary, hashInsert_Frame, newHasher } from "./zstd-encoder-matches-hash.ts";
import { nearHasRepeats, nearSearch_OptionU32Fn } from "./zstd-encoder-matches-near.ts";
import { historyFromOlder, historyPart } from "./zstd-encoder-window.ts";
import { matchStateBounds, matchesProgressFinish, matchesTablesSplitMut } from "./zstd-encoder-matches.ts";
import { u64At } from "./zstd-model-bun-zstd-encoder-bytes.ts";
import { hasherHash } from "./zstd-model-bun-zstd-encoder-matches.ts";

/** Indexes the history up to its end. */
export function fastFill_Dictionary(cpu: D, state: Pinned<MatchState>, history: Pinned<History>): void {
  const hasher = newHasher(cpu, state.tuning.minMatch, state.tuning.hashLog);
  const position = (state.nextToIndex - history.prefixIndex) >>> 0;
  const history2 = pinned(history.copy());
  let position2: u32 = position as u32;
  const tablesmut = matchesTablesSplitMut(cpu, state.tables);
  const table: Lasting<u32[]> = tablesmut.hash;
  const first = historyPart(cpu, history2, 0, (position2 + table.length) >>> 0);
  const lent = new Ref<u32>(position2);
  const result = zstdEncoderMatchesFastFillFillFillFrom_DictionaryTrue(cpu, table, hasher, first, lent);
  position2 = lent.value;
  const lent2 = new Ref<u32>(position2);
  const result2 = zstdEncoderMatchesFastFillFillFillFrom_DictionaryFalse(cpu, table, hasher, history2, lent2);
  position2 = lent2.value;
}

/** Indexes the history up to its end. */
export function fastFill_Frame(cpu: D, state: Pinned<MatchState>, history: Pinned<History>): void {
  const hasher = newHasher(cpu, state.tuning.minMatch, state.tuning.hashLog);
  const position = (state.nextToIndex - history.prefixIndex) >>> 0;
  const history2 = pinned(history.copy());
  let position2: u32 = position as u32;
  const tablesmut = matchesTablesSplitMut(cpu, state.tables);
  const table: Lasting<u32[]> = tablesmut.hash;
  const lent = new Ref<u32>(position2);
  const result = zstdEncoderMatchesFastFillFillFillFrom_FrameFalse(cpu, table, hasher, history2, lent);
  position2 = lent.value;
}

export function zstdEncoderMatchesFastFillFillFillFrom_DictionaryFalse(
  cpu: D,
  table: Lasting<u32[]>,
  hasher: Hasher,
  history: Pinned<History>,
  position: Ref<u32>,
): never | null {
  "use inline";
  for (;;) {
    const found: Bytes | null = chunkAt_10(cpu, history.prefix, position.value);
    if (found === null) {
    }
    if (found === null) return null;
    const index = (history.prefixIndex + position.value) >>> 0;
    const x: true | null = hashInsert_Dictionary(cpu, table, hasher, load64(found, 0), index);
    if (x === null) return null;
    const second = u32Plus(cpu, index, 1);
    const third = u32Plus(cpu, index, 2);
    const x2: true | null = fillGap_False(cpu, table, hasher, load64(found, 1), second);
    if (x2 === null) return null;
    const x3: true | null = fillGap_False(cpu, table, hasher, load64(found, 2), third);
    if (x3 === null) return null;
    position.value = u32Plus(cpu, position.value, 3);
  }
}

export function zstdEncoderMatchesFastFillFillFillFrom_DictionaryTrue(
  cpu: D,
  table: Lasting<u32[]>,
  hasher: Hasher,
  history: Pinned<History>,
  position: Ref<u32>,
): never | null {
  "use inline";
  for (;;) {
    const found: Bytes | null = chunkAt_10(cpu, history.prefix, position.value);
    if (found === null) {
    }
    if (found === null) return null;
    const index = (history.prefixIndex + position.value) >>> 0;
    const x: true | null = hashInsert_Dictionary(cpu, table, hasher, load64(found, 0), index);
    if (x === null) return null;
    const second = u32Plus(cpu, index, 1);
    const third = u32Plus(cpu, index, 2);
    const x2: true | null = fillGap_True(cpu, table, hasher, load64(found, 1), second);
    if (x2 === null) return null;
    const x3: true | null = fillGap_True(cpu, table, hasher, load64(found, 2), third);
    if (x3 === null) return null;
    position.value = u32Plus(cpu, position.value, 3);
  }
}

export function zstdEncoderMatchesFastFillFillFillFrom_FrameFalse(
  cpu: D,
  table: Lasting<u32[]>,
  hasher: Hasher,
  history: Pinned<History>,
  position: Ref<u32>,
): never | null {
  "use inline";
  for (;;) {
    const found: Bytes | null = chunkAt_10(cpu, history.prefix, position.value);
    if (found === null) {
    }
    if (found === null) return null;
    const index = (history.prefixIndex + position.value) >>> 0;
    const x: true | null = hashInsert_Frame(cpu, table, hasher, load64(found, 0), index);
    if (x === null) return null;
    position.value = u32Plus(cpu, position.value, 3);
  }
}

export function fastSearch_Attached(
  cpu: D,
  state: Pinned<MatchState>,
  history: Pinned<History>,
  attached: Pinned<Attached>,
  sequences: Pinned<Sequences>,
  repeats: Lasting<u32[]>,
): u32 {
  const tuning = state.tuning;
  const searcher = pinned(
    new FastSearcher(
      history.copy(),
      matchesTablesSplitMut(cpu, state.tables).hash,
      newHasher(cpu, tuning.minMatch, tuning.hashLog),
      Math.max(tuning.targetLength, 1),
    ),
  );
  const all: Lasting<u32[]> = repeats.slice();
  const offset = all[0];
  const x = offset > 0xffffffff ? 0 : offset;
  const offset2 = all[1];
  const x2 = offset2 > 0xffffffff ? 0 : offset2;
  const progress = pinned(new MatchesProgress(sequences, history.start, x, x2));
  fastSearcherSearchWithAttached(cpu, searcher, attached, progress);
  return matchesProgressFinish(cpu, progress, repeats, 0xffffffff);
}

export function fastSearch_Older(
  cpu: D,
  state: Pinned<MatchState>,
  history: Pinned<History>,
  attached: Pinned<Attached>,
  sequences: Pinned<Sequences>,
  repeats: Lasting<u32[]>,
): u32 {
  const bounds = matchStateBounds(cpu, state);
  const tuning = state.tuning;
  const searcher = pinned(
    new FastSearcher(
      history.copy(),
      matchesTablesSplitMut(cpu, state.tables).hash,
      newHasher(cpu, tuning.minMatch, tuning.hashLog),
      Math.max(tuning.targetLength, 1),
    ),
  );
  const lowest = Math.max(
    bounds.olderStart,
    Math.max(((history.prefixIndex + (history.prefix.length >>> 0)) >>> 0) - bounds.maxDistance, 0),
  );
  if (lowest < history.prefixIndex) {
    searcher.history.become(historyFromOlder(cpu, history, lowest));
    const maxOffset = (((((history.prefixIndex + history.start) >>> 0) - lowest) >>> 0) - 1) >>> 0;
    const all: Lasting<u32[]> = repeats.slice();
    const offset = all[0];
    const x = offset > maxOffset ? 0 : offset;
    const offset2 = all[1];
    const x2 = offset2 > maxOffset ? 0 : offset2;
    const progress = pinned(new MatchesProgress(sequences, history.start, x, x2));
    fastSearcherRunOnLongInput_NeverFn(cpu, searcher, (searcher2: Pinned<FastSearcher>): never | null =>
      fastSearcherSearchWithOlder(cpu, searcher2, progress),
    );
    return matchesProgressFinish(cpu, progress, repeats, maxOffset);
  }
  return nearSearch_OptionU32Fn(
    cpu,
    history,
    bounds,
    sequences,
    repeats,
    (near: Pinned<Near>, progress: Pinned<MatchesProgress>): u32 | null =>
      fastSearcherSearchPrefix(cpu, searcher, near, progress, tuning.windowLog),
  );
}

export function fastSearch_Prefix(
  cpu: D,
  state: Pinned<MatchState>,
  history: Pinned<History>,
  attached: Pinned<Attached>,
  sequences: Pinned<Sequences>,
  repeats: Lasting<u32[]>,
): u32 {
  const bounds = matchStateBounds(cpu, state);
  const tuning = state.tuning;
  const searcher = pinned(
    new FastSearcher(
      history.copy(),
      matchesTablesSplitMut(cpu, state.tables).hash,
      newHasher(cpu, tuning.minMatch, tuning.hashLog),
      Math.max(tuning.targetLength, 1),
    ),
  );
  return nearSearch_OptionU32Fn(
    cpu,
    history,
    bounds,
    sequences,
    repeats,
    (near: Pinned<Near>, progress: Pinned<MatchesProgress>): u32 | null =>
      fastSearcherSearchPrefix(cpu, searcher, near, progress, tuning.windowLog),
  );
}

export function fastSearcherInsert(cpu: D, fastSearcher: Pinned<FastSearcher>, position: u32): true | null {
  "use inline";
  const found: u64 | null = u64At(cpu, fastSearcher.history.prefix, position);
  if (found === null) {
  }
  if (found === null) return null;
  const at = hasherHash(cpu, fastSearcher.hasher, found);
  const found2: One<u32> | null = at < fastSearcher.table.length ? oneOf<u32>(fastSearcher.table, at) : null;
  if (found2 === null) {
  }
  if (found2 === null) return null;
  found2[0] = (fastSearcher.history.prefixIndex + position) >>> 0;
  return true;
}

export function fastSearcherSearchPrefix(
  cpu: D,
  fastSearcher: Pinned<FastSearcher>,
  near: Pinned<Near>,
  progress: Pinned<MatchesProgress>,
  windowLog: u32,
): u32 | null {
  let at: u32 = near.history.start;
  if (!nearHasRepeats(cpu, progress, at)) {
    const x: u32 | null = fastSearcherStartPrefix(cpu, fastSearcher, near, progress);
    if (x === null) return null;
    at = x;
  }
  if (near.history.prefixIndex === 0) {
    const end: u32 | null | undefined = fastSearcherRunFromStart_U32Fn(cpu, fastSearcher, (it: Pinned<FastSearcher>): u32 | null =>
      fastSearcherScanPrefix_PositionsTrue(cpu, it, near, at, progress),
    );
    if (end !== undefined) return end;
  }
  if ((near.history.prefixIndex as u32) !== 0 && windowLog >= 19)
    return fastSearcherRunOnLongInput_U32Fn(cpu, fastSearcher, (it: Pinned<FastSearcher>): u32 | null =>
      fastSearcherScanPrefix_MostlyNearTrue(cpu, it, near, at, progress),
    );
  return fastSearcherScanPrefix_AnyTrue(cpu, fastSearcher, near, at, progress);
}

export function fastSearcherStartPrefix(
  cpu: D,
  fastSearcher: Pinned<FastSearcher>,
  near: Pinned<Near>,
  progress: Pinned<MatchesProgress>,
): u32 | null {
  "use noinline";
  return fastSearcherScanPrefix_AnyFalse(cpu, fastSearcher, near, near.history.start, progress);
}

/** If the size is that of a level. */
export function fastSearcherRunFromStart_U32Fn(
  cpu: D,
  fastSearcher: Pinned<FastSearcher>,
  search: (a: Pinned<FastSearcher>) => u32 | null,
): u32 | null | undefined {
  "use inline";
  const x2 = ctz64(u64(fastSearcher.table.length));
  let x: u32 | null;
  switch (x2) {
    case 11: {
      const f = (): u32 | null => {
        if (!(0x800 <= fastSearcher.table.length)) return null;
        return search(
          pinned(
            new FastSearcher(
              fastSearcher.history.copy(),
              subarray(fastSearcher.table, 0, 0x800),
              new Hasher(fastSearcher.hasher.multiplier, (64 - 11) >>> 0),
              fastSearcher.step,
            ),
          ),
        );
      };
      x = f();
      break;
    }
    case 12: {
      const f = (): u32 | null => {
        if (!(0x1000 <= fastSearcher.table.length)) return null;
        return search(
          pinned(
            new FastSearcher(
              fastSearcher.history.copy(),
              subarray(fastSearcher.table, 0, 0x1000),
              new Hasher(fastSearcher.hasher.multiplier, (64 - 12) >>> 0),
              fastSearcher.step,
            ),
          ),
        );
      };
      x = f();
      break;
    }
    case 13: {
      const f = (): u32 | null => {
        if (!(0x2000 <= fastSearcher.table.length)) return null;
        return search(
          pinned(
            new FastSearcher(
              fastSearcher.history.copy(),
              subarray(fastSearcher.table, 0, 0x2000),
              new Hasher(fastSearcher.hasher.multiplier, (64 - 13) >>> 0),
              fastSearcher.step,
            ),
          ),
        );
      };
      x = f();
      break;
    }
    case 14: {
      const f = (): u32 | null => {
        if (!(0x4000 <= fastSearcher.table.length)) return null;
        return search(
          pinned(
            new FastSearcher(
              fastSearcher.history.copy(),
              subarray(fastSearcher.table, 0, 0x4000),
              new Hasher(fastSearcher.hasher.multiplier, (64 - 14) >>> 0),
              fastSearcher.step,
            ),
          ),
        );
      };
      x = f();
      break;
    }
    case 15: {
      const f = (): u32 | null => {
        if (!(0x8000 <= fastSearcher.table.length)) return null;
        return search(
          pinned(
            new FastSearcher(
              fastSearcher.history.copy(),
              subarray(fastSearcher.table, 0, 0x8000),
              new Hasher(fastSearcher.hasher.multiplier, (64 - 15) >>> 0),
              fastSearcher.step,
            ),
          ),
        );
      };
      x = f();
      break;
    }
    case 16: {
      const f = (): u32 | null => {
        if (!(0x10000 <= fastSearcher.table.length)) return null;
        return search(
          pinned(
            new FastSearcher(
              fastSearcher.history.copy(),
              subarray(fastSearcher.table, 0, 0x10000),
              new Hasher(fastSearcher.hasher.multiplier, (64 - 16) >>> 0),
              fastSearcher.step,
            ),
          ),
        );
      };
      x = f();
      break;
    }
    default: {
      return undefined;
    }
  }
  return x;
}

export function fastSearcherRunOnLongInput_NeverFn(
  cpu: D,
  fastSearcher: Pinned<FastSearcher>,
  search: (a: Pinned<FastSearcher>) => never | null,
): never | null {
  "use inline";
  const x = ctz64(u64(fastSearcher.table.length));
  switch (x) {
    case 13: {
      const f = (): never | null => {
        if (!(0x2000 <= fastSearcher.table.length)) return null;
        return search(
          pinned(
            new FastSearcher(
              fastSearcher.history.copy(),
              subarray(fastSearcher.table, 0, 0x2000),
              new Hasher(fastSearcher.hasher.multiplier, (64 - 13) >>> 0),
              fastSearcher.step,
            ),
          ),
        );
      };
      return f();
    }
    case 14: {
      const f = (): never | null => {
        if (!(0x4000 <= fastSearcher.table.length)) return null;
        return search(
          pinned(
            new FastSearcher(
              fastSearcher.history.copy(),
              subarray(fastSearcher.table, 0, 0x4000),
              new Hasher(fastSearcher.hasher.multiplier, (64 - 14) >>> 0),
              fastSearcher.step,
            ),
          ),
        );
      };
      return f();
    }
    case 16: {
      const f = (): never | null => {
        if (!(0x10000 <= fastSearcher.table.length)) return null;
        return search(
          pinned(
            new FastSearcher(
              fastSearcher.history.copy(),
              subarray(fastSearcher.table, 0, 0x10000),
              new Hasher(fastSearcher.hasher.multiplier, (64 - 16) >>> 0),
              fastSearcher.step,
            ),
          ),
        );
      };
      return f();
    }
    default: {
      return search(fastSearcher);
    }
  }
}

export function fastSearcherRunOnLongInput_U32Fn(
  cpu: D,
  fastSearcher: Pinned<FastSearcher>,
  search: (a: Pinned<FastSearcher>) => u32 | null,
): u32 | null {
  "use inline";
  const x = ctz64(u64(fastSearcher.table.length));
  switch (x) {
    case 13: {
      const f = (): u32 | null => {
        if (!(0x2000 <= fastSearcher.table.length)) return null;
        return search(
          pinned(
            new FastSearcher(
              fastSearcher.history.copy(),
              subarray(fastSearcher.table, 0, 0x2000),
              new Hasher(fastSearcher.hasher.multiplier, (64 - 13) >>> 0),
              fastSearcher.step,
            ),
          ),
        );
      };
      return f();
    }
    case 14: {
      const f = (): u32 | null => {
        if (!(0x4000 <= fastSearcher.table.length)) return null;
        return search(
          pinned(
            new FastSearcher(
              fastSearcher.history.copy(),
              subarray(fastSearcher.table, 0, 0x4000),
              new Hasher(fastSearcher.hasher.multiplier, (64 - 14) >>> 0),
              fastSearcher.step,
            ),
          ),
        );
      };
      return f();
    }
    case 16: {
      const f = (): u32 | null => {
        if (!(0x10000 <= fastSearcher.table.length)) return null;
        return search(
          pinned(
            new FastSearcher(
              fastSearcher.history.copy(),
              subarray(fastSearcher.table, 0, 0x10000),
              new Hasher(fastSearcher.hasher.multiplier, (64 - 16) >>> 0),
              fastSearcher.step,
            ),
          ),
        );
      };
      return f();
    }
    default: {
      return search(fastSearcher);
    }
  }
}
