// Made by tools/from-rust/bun.sh.
import { ctz64, load64, subarray, u64 } from "dough";
import { Ref } from "../../rust/core.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { pinned } from "../../rust/vec.ts";
import { oneOf } from "../../rust/pointers.ts";
import type { One } from "../../rust/pointers.ts";
import { CACHED_UP_TO } from "./constants.ts";
import { Attached, DoubleFastSearcher, Hasher } from "./records.ts";
import { History, MatchState, MatchesProgress, Near, Sequences } from "./records-2.ts";
import { TablesMut, Tuning } from "./records-3.ts";
import { u32Plus } from "./zstd-decoder-bounded.ts";
import { chunkAt_10 } from "./zstd-encoder-bytes.ts";
import {
  doubleFastSearcherRunOnLongInput_NeverFn,
  doubleFastSearcherRunOnLongInput_U32Fn,
  doubleFastSearcherScanPrefix_AnyFalse,
  doubleFastSearcherScanPrefix_AnyTrue,
  doubleFastSearcherScanPrefix_PositionsTrue,
} from "./zstd-encoder-matches-double-fast-2.ts";
import {
  doubleFastSearcherSearchWithAttached_False,
  doubleFastSearcherSearchWithAttached_True,
  doubleFastSearcherSearchWithOlder,
} from "./zstd-encoder-matches-double-fast-3.ts";
import { fillGap_False, fillGap_True, hashInsert_Dictionary, hashInsert_Frame, newHasher } from "./zstd-encoder-matches-hash.ts";
import { nearHasRepeats, nearSearch_OptionU32Fn } from "./zstd-encoder-matches-near.ts";
import { historyFromOlder, historyPart } from "./zstd-encoder-window.ts";
import { matchStateBounds, matchesProgressFinish, matchesTablesSplitMut } from "./zstd-encoder-matches.ts";
import { u64At } from "./zstd-model-bun-zstd-encoder-bytes.ts";
import { hasherHash } from "./zstd-model-bun-zstd-encoder-matches.ts";

/** Indexes the history up to its end. */
export function doubleFastFill_Dictionary(cpu: D, state: Pinned<MatchState>, history: Pinned<History>): void {
  const tuning = state.tuning;
  const short = newHasher(cpu, tuning.minMatch, tuning.chainLog);
  const position = (state.nextToIndex - history.prefixIndex) >>> 0;
  const history2 = pinned(history.copy());
  const tables = matchesTablesSplitMut(cpu, state.tables);
  if (tuning.hashLog === 16 && tuning.chainLog === 15) {
    const f = (): never | null => {
      if (!(0x10000 <= tables.hash.length)) return null;
      tables.hash = subarray(tables.hash, 0, 0x10000);
      if (!(0x8000 <= tables.chain.length)) return null;
      tables.chain = subarray(tables.chain, 0, 0x8000);
      const hashers = newHasher(cpu, 8, 16);
      const hashers2 = new Hasher(short.multiplier, (64 - 15) >>> 0);
      return fillAll_Dictionary(cpu, tables, [hashers, hashers2], history2, position);
    };
    f();
    return;
  }
  const hashers = newHasher(cpu, 8, tuning.hashLog);
  fillAll_Dictionary(cpu, tables, [hashers, short], history2, position);
}

/** Indexes the history up to its end. */
export function doubleFastFill_Frame(cpu: D, state: Pinned<MatchState>, history: Pinned<History>): void {
  const tuning = state.tuning;
  const short = newHasher(cpu, tuning.minMatch, tuning.chainLog);
  const position = (state.nextToIndex - history.prefixIndex) >>> 0;
  const history2 = pinned(history.copy());
  const tables = matchesTablesSplitMut(cpu, state.tables);
  const hashers = newHasher(cpu, 8, tuning.hashLog);
  fillAll_Frame(cpu, tables, [hashers, short], history2, position);
}

export function zstdEncoderMatchesDoubleFastFillFillFillFrom_DictionaryFalse(
  cpu: D,
  given: Pinned<TablesMut>,
  given2: [Hasher, Hasher],
  history: Pinned<History>,
  position: Ref<u32>,
): never | null {
  "use inline";
  const long = given2[0];
  const short = given2[1];
  for (;;) {
    const found: Bytes | null = chunkAt_10(cpu, history.prefix, position.value);
    if (found === null) {
    }
    if (found === null) return null;
    const index = (history.prefixIndex + position.value) >>> 0;
    const word: u64 = load64(found, 0);
    const x: true | null = hashInsert_Dictionary(cpu, given.chain, short, word, index);
    if (x === null) return null;
    const x2: true | null = hashInsert_Dictionary(cpu, given.hash, long, word, index);
    if (x2 === null) return null;
    const second = u32Plus(cpu, index, 1);
    const third = u32Plus(cpu, index, 2);
    const x3: true | null = fillGap_False(cpu, given.hash, long, load64(found, 1), second);
    if (x3 === null) return null;
    const x4: true | null = fillGap_False(cpu, given.hash, long, load64(found, 2), third);
    if (x4 === null) return null;
    position.value = u32Plus(cpu, position.value, 3);
  }
}

export function zstdEncoderMatchesDoubleFastFillFillFillFrom_DictionaryTrue(
  cpu: D,
  given: Pinned<TablesMut>,
  given2: [Hasher, Hasher],
  history: Pinned<History>,
  position: Ref<u32>,
): never | null {
  "use inline";
  const long = given2[0];
  const short = given2[1];
  for (;;) {
    const found: Bytes | null = chunkAt_10(cpu, history.prefix, position.value);
    if (found === null) {
    }
    if (found === null) return null;
    const index = (history.prefixIndex + position.value) >>> 0;
    const word: u64 = load64(found, 0);
    const x: true | null = hashInsert_Dictionary(cpu, given.chain, short, word, index);
    if (x === null) return null;
    const x2: true | null = hashInsert_Dictionary(cpu, given.hash, long, word, index);
    if (x2 === null) return null;
    const second = u32Plus(cpu, index, 1);
    const third = u32Plus(cpu, index, 2);
    const x3: true | null = fillGap_True(cpu, given.hash, long, load64(found, 1), second);
    if (x3 === null) return null;
    const x4: true | null = fillGap_True(cpu, given.hash, long, load64(found, 2), third);
    if (x4 === null) return null;
    position.value = u32Plus(cpu, position.value, 3);
  }
}

export function zstdEncoderMatchesDoubleFastFillFillFillFrom_FrameFalse(
  cpu: D,
  given: Pinned<TablesMut>,
  given2: [Hasher, Hasher],
  history: Pinned<History>,
  position: Ref<u32>,
): never | null {
  "use inline";
  const long = given2[0];
  const short = given2[1];
  for (;;) {
    const found: Bytes | null = chunkAt_10(cpu, history.prefix, position.value);
    if (found === null) {
    }
    if (found === null) return null;
    const index = (history.prefixIndex + position.value) >>> 0;
    const word: u64 = load64(found, 0);
    const x: true | null = hashInsert_Frame(cpu, given.chain, short, word, index);
    if (x === null) return null;
    const x2: true | null = hashInsert_Frame(cpu, given.hash, long, word, index);
    if (x2 === null) return null;
    position.value = u32Plus(cpu, position.value, 3);
  }
}

export function fillAll_Dictionary(
  cpu: D,
  tables: Pinned<TablesMut>,
  hashers: [Hasher, Hasher],
  history: Pinned<History>,
  position: u32,
): never | null {
  "use inline";
  const first = historyPart(cpu, history, 0, (position + tables.hash.length) >>> 0);
  const lent = new Ref<u32>(position);
  const result = zstdEncoderMatchesDoubleFastFillFillFillFrom_DictionaryTrue(cpu, tables, hashers, first, lent);
  position = lent.value;
  const lent2 = new Ref<u32>(position);
  const result2 = zstdEncoderMatchesDoubleFastFillFillFillFrom_DictionaryFalse(cpu, tables, hashers, history, lent2);
  position = lent2.value;
  return result2;
}

export function fillAll_Frame(
  cpu: D,
  tables: Pinned<TablesMut>,
  hashers: [Hasher, Hasher],
  history: Pinned<History>,
  position: u32,
): never | null {
  "use inline";
  const lent = new Ref<u32>(position);
  const result = zstdEncoderMatchesDoubleFastFillFillFillFrom_FrameFalse(cpu, tables, hashers, history, lent);
  position = lent.value;
  return result;
}

export function doubleFastSearch_Attached(
  cpu: D,
  state: Pinned<MatchState>,
  history: Pinned<History>,
  attached: Pinned<Attached>,
  sequences: Pinned<Sequences>,
  repeats: Lasting<u32[]>,
): u32 {
  const tuning = state.tuning;
  const tables = matchesTablesSplitMut(cpu, state.tables);
  const searcher = pinned(
    new DoubleFastSearcher(
      history.copy(),
      tables.hash,
      tables.chain,
      newHasher(cpu, 8, tuning.hashLog),
      newHasher(cpu, tuning.minMatch, tuning.chainLog),
    ),
  );
  const all: Lasting<u32[]> = repeats.slice();
  const offset = all[0];
  const x = offset > 0xffffffff ? 0 : offset;
  const offset2 = all[1];
  const x2 = offset2 > 0xffffffff ? 0 : offset2;
  const progress = pinned(new MatchesProgress(sequences, history.start, x, x2));
  const logs = (tuning2: Tuning): [u32, u32] => [tuning2.hashLog, tuning2.chainLog];
  const pair: [u32, u32] = logs(tuning);
  const pair2: [u32, u32] = logs(attached.tuning);
  if (pair[0] === pair2[0] && pair[1] === pair2[1]) {
    doubleFastSearcherSearchWithAttached_True(cpu, searcher, attached, progress);
  } else {
    doubleFastSearcherSearchWithAttached_False(cpu, searcher, attached, progress);
  }
  return matchesProgressFinish(cpu, progress, repeats, 0xffffffff);
}

export function doubleFastSearch_Older(
  cpu: D,
  state: Pinned<MatchState>,
  history: Pinned<History>,
  attached: Pinned<Attached>,
  sequences: Pinned<Sequences>,
  repeats: Lasting<u32[]>,
): u32 {
  const bounds = matchStateBounds(cpu, state);
  const tuning = state.tuning;
  const tables = matchesTablesSplitMut(cpu, state.tables);
  const searcher = pinned(
    new DoubleFastSearcher(
      history.copy(),
      tables.hash,
      tables.chain,
      newHasher(cpu, 8, tuning.hashLog),
      newHasher(cpu, tuning.minMatch, tuning.chainLog),
    ),
  );
  const lowest = Math.max(
    bounds.olderStart,
    Math.max(((history.prefixIndex + (history.prefix.length >>> 0)) >>> 0) - bounds.maxDistance, 0),
  );
  if (lowest < history.prefixIndex) {
    searcher.history.become(historyFromOlder(cpu, history, lowest));
    const all: Lasting<u32[]> = repeats.slice();
    const offset = all[0];
    const x = offset > 0xffffffff ? 0 : offset;
    const offset2 = all[1];
    const x2 = offset2 > 0xffffffff ? 0 : offset2;
    const progress = pinned(new MatchesProgress(sequences, history.start, x, x2));
    doubleFastSearcherRunOnLongInput_NeverFn(cpu, searcher, (searcher2: Pinned<DoubleFastSearcher>): never | null =>
      doubleFastSearcherSearchWithOlder(cpu, searcher2, progress),
    );
    return matchesProgressFinish(cpu, progress, repeats, 0xffffffff);
  }
  return nearSearch_OptionU32Fn(
    cpu,
    history,
    bounds,
    sequences,
    repeats,
    (near: Pinned<Near>, progress: Pinned<MatchesProgress>): u32 | null => doubleFastSearcherSearchPrefix(cpu, searcher, near, progress),
  );
}

export function doubleFastSearch_Prefix(
  cpu: D,
  state: Pinned<MatchState>,
  history: Pinned<History>,
  attached: Pinned<Attached>,
  sequences: Pinned<Sequences>,
  repeats: Lasting<u32[]>,
): u32 {
  const bounds = matchStateBounds(cpu, state);
  const tuning = state.tuning;
  const tables = matchesTablesSplitMut(cpu, state.tables);
  const searcher = pinned(
    new DoubleFastSearcher(
      history.copy(),
      tables.hash,
      tables.chain,
      newHasher(cpu, 8, tuning.hashLog),
      newHasher(cpu, tuning.minMatch, tuning.chainLog),
    ),
  );
  return nearSearch_OptionU32Fn(
    cpu,
    history,
    bounds,
    sequences,
    repeats,
    (near: Pinned<Near>, progress: Pinned<MatchesProgress>): u32 | null => doubleFastSearcherSearchPrefix(cpu, searcher, near, progress),
  );
}

/** For where the search goes on, so that they are on their way while a match is stored. */
export function doubleFastSearcherPrefetchEntries(cpu: D, doubleFastSearcher: Pinned<DoubleFastSearcher>, at: u32): void {
  "use inline";
  if (doubleFastSearcher.longTable.length > CACHED_UP_TO) {
    const found: u64 | null = u64At(cpu, doubleFastSearcher.history.prefix, at);
    if (found === null) {
    }
    if (found !== null) return;
  }
}

/** Some positions of a match that was found at `searched` and ends at `end`. */
export function doubleFastSearcherInsertMatch(
  cpu: D,
  doubleFastSearcher: Pinned<DoubleFastSearcher>,
  searched: u32,
  end: u32,
): true | null {
  "use inline";
  const history = doubleFastSearcher.history;
  const found: Bytes | null = chunkAt_10(cpu, history.prefix, (end - 2) >>> 0);
  if (found === null) {
  }
  if (found === null) return null;
  const found2: u64 | null = u64At(cpu, history.prefix, (searched + 2) >>> 0);
  if (found2 === null) {
  }
  if (found2 === null) return null;
  const insideIndex = (history.prefixIndex + ((searched + 2) >>> 0)) >>> 0;
  const endIndex = (history.prefixIndex + end) >>> 0;
  const at = hasherHash(cpu, doubleFastSearcher.longHasher, found2);
  const found3: One<u32> | null = at < doubleFastSearcher.longTable.length ? oneOf<u32>(doubleFastSearcher.longTable, at) : null;
  if (found3 === null) {
  }
  if (found3 === null) return null;
  found3[0] = insideIndex as u32;
  const at6 = hasherHash(cpu, doubleFastSearcher.longHasher, load64(found, 0));
  const found4: One<u32> | null = at6 < doubleFastSearcher.longTable.length ? oneOf<u32>(doubleFastSearcher.longTable, at6) : null;
  if (found4 === null) {
  }
  if (found4 === null) return null;
  found4[0] = (endIndex - 2) >>> 0;
  const at7 = hasherHash(cpu, doubleFastSearcher.shortHasher, found2);
  const found5: One<u32> | null = at7 < doubleFastSearcher.shortTable.length ? oneOf<u32>(doubleFastSearcher.shortTable, at7) : null;
  if (found5 === null) {
  }
  if (found5 === null) return null;
  found5[0] = insideIndex as u32;
  const at8 = hasherHash(cpu, doubleFastSearcher.shortHasher, load64(found, 1));
  const found6: One<u32> | null = at8 < doubleFastSearcher.shortTable.length ? oneOf<u32>(doubleFastSearcher.shortTable, at8) : null;
  if (found6 === null) {
  }
  if (found6 === null) return null;
  found6[0] = (endIndex - 1) >>> 0;
  return true;
}

export function doubleFastSearcherSearchPrefix(
  cpu: D,
  doubleFastSearcher: Pinned<DoubleFastSearcher>,
  near: Pinned<Near>,
  progress: Pinned<MatchesProgress>,
): u32 | null {
  let at: u32 = near.history.start;
  if (!nearHasRepeats(cpu, progress, at)) {
    const x: u32 | null = doubleFastSearcherStartPrefix(cpu, doubleFastSearcher, near, progress);
    if (x === null) return null;
    at = x;
  }
  if (near.history.prefixIndex === 0) {
    const end: u32 | null | undefined = doubleFastSearcherRunFromStart_U32Fn(
      cpu,
      doubleFastSearcher,
      (it: Pinned<DoubleFastSearcher>): u32 | null => doubleFastSearcherScanPrefix_PositionsTrue(cpu, it, near, at, progress),
    );
    if (end !== undefined) return end;
  }
  return doubleFastSearcherRunOnLongInput_U32Fn(cpu, doubleFastSearcher, (it: Pinned<DoubleFastSearcher>): u32 | null =>
    doubleFastSearcherScanPrefix_AnyTrue(cpu, it, near, at, progress),
  );
}

export function doubleFastSearcherStartPrefix(
  cpu: D,
  doubleFastSearcher: Pinned<DoubleFastSearcher>,
  near: Pinned<Near>,
  progress: Pinned<MatchesProgress>,
): u32 | null {
  "use noinline";
  return doubleFastSearcherScanPrefix_AnyFalse(cpu, doubleFastSearcher, near, near.history.start, progress);
}

export function doubleFastSearcherTableLogs(cpu: D, doubleFastSearcher: Pinned<DoubleFastSearcher>): [u32, u32] {
  const log = (table: Lasting<u32[]>): u32 => ctz64(u64(table.length));
  return [log(doubleFastSearcher.longTable), log(doubleFastSearcher.shortTable)];
}

/** If the sizes are those of a level. */
export function doubleFastSearcherRunFromStart_U32Fn(
  cpu: D,
  doubleFastSearcher: Pinned<DoubleFastSearcher>,
  search: (a: Pinned<DoubleFastSearcher>) => u32 | null,
): u32 | null | undefined {
  "use inline";
  const x2: [u32, u32] = doubleFastSearcherTableLogs(cpu, doubleFastSearcher);
  let x: u32 | null;
  if (x2[0] === 11 && x2[1] === 10) {
    const f = (): u32 | null => {
      if (!(0x800 <= doubleFastSearcher.longTable.length)) return null;
      if (!(0x400 <= doubleFastSearcher.shortTable.length)) return null;
      return search(
        pinned(
          new DoubleFastSearcher(
            doubleFastSearcher.history.copy(),
            subarray(doubleFastSearcher.longTable, 0, 0x800),
            subarray(doubleFastSearcher.shortTable, 0, 0x400),
            newHasher(cpu, 8, 11),
            new Hasher(doubleFastSearcher.shortHasher.multiplier, (64 - 10) >>> 0),
          ),
        ),
      );
    };
    x = f();
  } else if (x2[0] === 12 && x2[1] === 11) {
    const f = (): u32 | null => {
      if (!(0x1000 <= doubleFastSearcher.longTable.length)) return null;
      if (!(0x800 <= doubleFastSearcher.shortTable.length)) return null;
      return search(
        pinned(
          new DoubleFastSearcher(
            doubleFastSearcher.history.copy(),
            subarray(doubleFastSearcher.longTable, 0, 0x1000),
            subarray(doubleFastSearcher.shortTable, 0, 0x800),
            newHasher(cpu, 8, 12),
            new Hasher(doubleFastSearcher.shortHasher.multiplier, (64 - 11) >>> 0),
          ),
        ),
      );
    };
    x = f();
  } else if (x2[0] === 13 && x2[1] === 12) {
    const f = (): u32 | null => {
      if (!(0x2000 <= doubleFastSearcher.longTable.length)) return null;
      if (!(0x1000 <= doubleFastSearcher.shortTable.length)) return null;
      return search(
        pinned(
          new DoubleFastSearcher(
            doubleFastSearcher.history.copy(),
            subarray(doubleFastSearcher.longTable, 0, 0x2000),
            subarray(doubleFastSearcher.shortTable, 0, 0x1000),
            newHasher(cpu, 8, 13),
            new Hasher(doubleFastSearcher.shortHasher.multiplier, (64 - 12) >>> 0),
          ),
        ),
      );
    };
    x = f();
  } else if (x2[0] === 14 && x2[1] === 13) {
    const f = (): u32 | null => {
      if (!(0x4000 <= doubleFastSearcher.longTable.length)) return null;
      if (!(0x2000 <= doubleFastSearcher.shortTable.length)) return null;
      return search(
        pinned(
          new DoubleFastSearcher(
            doubleFastSearcher.history.copy(),
            subarray(doubleFastSearcher.longTable, 0, 0x4000),
            subarray(doubleFastSearcher.shortTable, 0, 0x2000),
            newHasher(cpu, 8, 14),
            new Hasher(doubleFastSearcher.shortHasher.multiplier, (64 - 13) >>> 0),
          ),
        ),
      );
    };
    x = f();
  } else if (x2[0] === 14 && x2[1] === 14) {
    const f = (): u32 | null => {
      if (!(0x4000 <= doubleFastSearcher.longTable.length)) return null;
      if (!(0x4000 <= doubleFastSearcher.shortTable.length)) return null;
      return search(
        pinned(
          new DoubleFastSearcher(
            doubleFastSearcher.history.copy(),
            subarray(doubleFastSearcher.longTable, 0, 0x4000),
            subarray(doubleFastSearcher.shortTable, 0, 0x4000),
            newHasher(cpu, 8, 14),
            new Hasher(doubleFastSearcher.shortHasher.multiplier, (64 - 14) >>> 0),
          ),
        ),
      );
    };
    x = f();
  } else if (x2[0] === 15 && x2[1] === 14) {
    const f = (): u32 | null => {
      if (!(0x8000 <= doubleFastSearcher.longTable.length)) return null;
      if (!(0x4000 <= doubleFastSearcher.shortTable.length)) return null;
      return search(
        pinned(
          new DoubleFastSearcher(
            doubleFastSearcher.history.copy(),
            subarray(doubleFastSearcher.longTable, 0, 0x8000),
            subarray(doubleFastSearcher.shortTable, 0, 0x4000),
            newHasher(cpu, 8, 15),
            new Hasher(doubleFastSearcher.shortHasher.multiplier, (64 - 14) >>> 0),
          ),
        ),
      );
    };
    x = f();
  } else if (x2[0] === 16 && x2[1] === 15) {
    const f = (): u32 | null => {
      if (!(0x10000 <= doubleFastSearcher.longTable.length)) return null;
      if (!(0x8000 <= doubleFastSearcher.shortTable.length)) return null;
      return search(
        pinned(
          new DoubleFastSearcher(
            doubleFastSearcher.history.copy(),
            subarray(doubleFastSearcher.longTable, 0, 0x10000),
            subarray(doubleFastSearcher.shortTable, 0, 0x8000),
            newHasher(cpu, 8, 16),
            new Hasher(doubleFastSearcher.shortHasher.multiplier, (64 - 15) >>> 0),
          ),
        ),
      );
    };
    x = f();
  } else if (x2[0] === 16 && x2[1] === 16) {
    const f = (): u32 | null => {
      if (!(0x10000 <= doubleFastSearcher.longTable.length)) return null;
      if (!(0x10000 <= doubleFastSearcher.shortTable.length)) return null;
      return search(
        pinned(
          new DoubleFastSearcher(
            doubleFastSearcher.history.copy(),
            subarray(doubleFastSearcher.longTable, 0, 0x10000),
            subarray(doubleFastSearcher.shortTable, 0, 0x10000),
            newHasher(cpu, 8, 16),
            new Hasher(doubleFastSearcher.shortHasher.multiplier, (64 - 16) >>> 0),
          ),
        ),
      );
    };
    x = f();
  } else if (x2[0] === 17 && x2[1] === 16) {
    const f = (): u32 | null => {
      if (!(0x20000 <= doubleFastSearcher.longTable.length)) return null;
      if (!(0x10000 <= doubleFastSearcher.shortTable.length)) return null;
      return search(
        pinned(
          new DoubleFastSearcher(
            doubleFastSearcher.history.copy(),
            subarray(doubleFastSearcher.longTable, 0, 0x20000),
            subarray(doubleFastSearcher.shortTable, 0, 0x10000),
            newHasher(cpu, 8, 17),
            new Hasher(doubleFastSearcher.shortHasher.multiplier, (64 - 16) >>> 0),
          ),
        ),
      );
    };
    x = f();
  } else if (x2[0] === 17 && x2[1] === 17) {
    const f = (): u32 | null => {
      if (!(0x20000 <= doubleFastSearcher.longTable.length)) return null;
      if (!(0x20000 <= doubleFastSearcher.shortTable.length)) return null;
      return search(
        pinned(
          new DoubleFastSearcher(
            doubleFastSearcher.history.copy(),
            subarray(doubleFastSearcher.longTable, 0, 0x20000),
            subarray(doubleFastSearcher.shortTable, 0, 0x20000),
            newHasher(cpu, 8, 17),
            new Hasher(doubleFastSearcher.shortHasher.multiplier, (64 - 17) >>> 0),
          ),
        ),
      );
    };
    x = f();
  } else if (x2[0] === 18 && x2[1] === 18) {
    const f = (): u32 | null => {
      if (!(0x40000 <= doubleFastSearcher.longTable.length)) return null;
      if (!(0x40000 <= doubleFastSearcher.shortTable.length)) return null;
      return search(
        pinned(
          new DoubleFastSearcher(
            doubleFastSearcher.history.copy(),
            subarray(doubleFastSearcher.longTable, 0, 0x40000),
            subarray(doubleFastSearcher.shortTable, 0, 0x40000),
            newHasher(cpu, 8, 18),
            new Hasher(doubleFastSearcher.shortHasher.multiplier, (64 - 18) >>> 0),
          ),
        ),
      );
    };
    x = f();
  } else {
    return undefined;
  }
  return x;
}
