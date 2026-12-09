// Made by tools/from-rust/bun.sh.
import { bitOf, int, subarray, u64, wrapU64 } from "dough";
import { Ref } from "../../rust/core.ts";
import { NOTHING } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { Vec, filledFew, pinned } from "../../rust/vec.ts";
import { nextMultipleOf } from "../../rust/integers.ts";
import { FIRST_INDEX, HINTS_MAX, INDEX_MAX, TAG_BITS, WINDOW_WORD_LEN } from "./constants.ts";
import { Attached, Bounds, Counts } from "./records.ts";
import {
  History,
  Input,
  LadderState,
  MatchState,
  MatchesProgress,
  MatchesTables,
  Parser,
  Search,
  Sequences,
  Strategy,
} from "./records-2.ts";
import { TablesMut, Tuning, Window } from "./records-3.ts";
import { SHORTEST, START_FRAME_TABLE } from "./tables.ts";
import {
  fastFill_Dictionary,
  fastFill_Frame,
  fastSearch_Attached,
  fastSearch_Older,
  fastSearch_Prefix,
} from "./zstd-encoder-matches-fast.ts";
import {
  doubleFastFill_Dictionary,
  doubleFastFill_Frame,
  doubleFastSearch_Attached,
  doubleFastSearch_Older,
  doubleFastSearch_Prefix,
} from "./zstd-encoder-matches-double-fast.ts";
import { historyPart, windowAdmit, windowHistory, windowLowerIndices } from "./zstd-encoder-window.ts";
import { makeRoom_U32s3 } from "./zstd-model-bun-zstd-encoder-vec.ts";
import {
  ladderStateCopyFrom,
  ladderStateFill_Fn,
  ladderStateReserve,
  ladderStateReset,
  ladderStateSearch,
} from "./zstd-encoder-matches-ladder.ts";
import { ladderDefault } from "./zstd-model-bun-highway-zstd-ladder.ts";
import { splitOffMut_U32RangeToUsize } from "./zstd-model-core-slice.ts";
import { memoryMakeRoom_U32 } from "./zstd-model-bun-zstd-encoder-matches.ts";
import { sequencesPush } from "./zstd-model-bun-zstd-encoder-sequences.ts";

export function matchesTablesDefault(cpu: D): Pinned<MatchesTables> {
  return pinned(new MatchesTables(new Vec<u32>(), 0, 0));
}

export function matchesTablesSplitMut(cpu: D, matchesTables: Pinned<MatchesTables>): Pinned<TablesMut> {
  let indices: Lasting<u32[]> = matchesTables.indices.all();
  const len = matchesTables.hashLen;
  const lent = new Ref<Lasting<u32[]>>(indices);
  const result = splitOffMut_U32RangeToUsize(cpu, lent, [len, len]);
  indices = lent.value;
  const x: Lasting<u32[]> = result !== null ? result : [];
  const len2 = matchesTables.chainLen;
  const lent2 = new Ref<Lasting<u32[]>>(indices);
  const result2 = splitOffMut_U32RangeToUsize(cpu, lent2, [len2, len2]);
  indices = lent2.value;
  const x2: Lasting<u32[]> = result2 !== null ? result2 : [];
  return pinned(new TablesMut(x, x2));
}

export function matchesProgressStore(cpu: D, matchesProgress: Pinned<MatchesProgress>, offset: u32, matched: [u32, u32]): void {
  "use inline";
  const literalLen = (matched[0] - matchesProgress.anchor) >>> 0;
  sequencesPush(cpu, matchesProgress.sequences, literalLen, offset, (matched[1] - matched[0]) >>> 0);
  matchesProgress.anchor = matched[1];
}

export function matchesProgressNoteOffset(cpu: D, matchesProgress: Pinned<MatchesProgress>, offset: u32): void {
  "use inline";
  const next = matchesProgress.recent;
  matchesProgress.recent = offset;
  matchesProgress.second = next;
}

export function matchesProgressSwapOffsets(cpu: D, matchesProgress: Pinned<MatchesProgress>): void {
  "use inline";
  const next = matchesProgress.recent;
  matchesProgress.recent = matchesProgress.second;
  matchesProgress.second = next;
}

/** `repeats` and `max_offset` are those that it started with. Returns the anchor. */
export function matchesProgressFinish(cpu: D, matchesProgress: Pinned<MatchesProgress>, repeats: Lasting<u32[]>, maxOffset: u32): u32 {
  if (matchesProgress.second !== 0) {
    repeats[1] = matchesProgress.second as u32;
  } else if (matchesProgress.recent !== 0 && repeats[0] > maxOffset) {
    repeats[1] = repeats[0];
  } else if (repeats[1] <= maxOffset) {
    repeats[1] = 0;
  }
  if ((matchesProgress.recent as u32) !== 0 || repeats[0] <= maxOffset) repeats[0] = matchesProgress.recent as u32;
  return matchesProgress.anchor;
}

/** What the tables hold stays, out of reach. */
export function matchStateForget(cpu: D, matchState: Pinned<MatchState>, tuning: Tuning, loadedLen: usize): void {
  if (matchState.window.next + (loadedLen + 0x1000000) > INDEX_MAX) {
    matchState.tables.indices.length = 0;
    matchState.window = matchState.window.withNext(FIRST_INDEX);
  }
  matchState.tuning = tuning;
  const index = Math.max(matchState.window.next, FIRST_INDEX);
  matchState.window = new Window(index, index, index);
  matchState.dictionaryEnd = 0;
  matchState.nextToIndex = matchState.window.next;
}

/** Takes over from another search, and indexes the last of what precedes the start of `history`. */
export function matchStateResume(cpu: D, matchState: Pinned<MatchState>, history: Pinned<History>): void {
  const start = Math.max(history.start - 0x8000, 0);
  matchState.nextToIndex = (history.prefixIndex + start) >>> 0;
  matchStateFreeTables(cpu, matchState);
  matchStateResetTables(cpu, matchState);
  matchStateFill_FrameFn(cpu, matchState, historyPart(cpu, history, start, history.start), (): boolean => false);
}

export function matchStateResetTables(cpu: D, matchState: Pinned<MatchState>): void {
  const tuning = matchState.tuning;
  if (tuning.strategy > Strategy.DoubleFast) {
    matchState.tables.become(matchesTablesDefault(cpu));
    const ladder2 = matchState.ladder;
    let ladder: Pinned<LadderState>;
    if (ladder2 !== null) {
      ladder = ladder2;
    } else {
      matchState.ladder = pinned(
        new LadderState(
          ladderDefault(cpu),
          new Array<[u8, u8]>(16).fill(SHORTEST),
          0,
          Parser.Linked,
          1,
          new Counts(filledFew<u32>(256, 0), new Array<u32>(40).fill(0), new Array<u32>(56).fill(0), new Array<u32>(32).fill(0)),
          false,
          false,
          0,
          new Vec<u32>(),
          0,
          0,
        ),
      );
      ladder = matchState.ladder!;
    }
    ladderStateReset(cpu, ladder, tuning, tuning.windowLog, matchState.nextToIndex);
    return;
  }
  matchState.ladder = null as Pinned<LadderState> | null;
  const tables = matchState.tables;
  tables.hashLen = int(wrapU64(1n << u64(tuning.hashLog)));
  tables.chainLen = int(wrapU64(u64(bitOf(tuning.strategy !== Strategy.Fast)) << u64(tuning.chainLog)));
  memoryMakeRoom_U32(cpu, tables.indices, tables.hashLen + tables.chainLen);
}

/** For when only the window is needed, which starts with `loaded_len` bytes. */
export function matchStateResetWindow(cpu: D, matchState: Pinned<MatchState>, tuning: Tuning, loadedLen: usize): void {
  matchStateForget(cpu, matchState, tuning, loadedLen);
  matchState.ladder = null as Pinned<LadderState> | null;
  matchState.tables.hashLen = 0;
  matchState.tables.chainLen = 0;
  matchState.window = matchState.window.withNext((matchState.window.next + (loadedLen >>> 0)) >>> 0);
}

export function matchStateFreeTables(cpu: D, matchState: Pinned<MatchState>): void {
  matchState.tables.become(matchesTablesDefault(cpu));
  matchState.ladder = null as Pinned<LadderState> | null;
}

/** For when only searches index. The fast ones leave out the first byte, so 0 can still stand for nothing. */
export function matchStateStartAt0(cpu: D, matchState: Pinned<MatchState>, inputLen: u64 | null): void {
  if (matchState.tuning.strategy > Strategy.DoubleFast) return;
  if (matchState.window.next !== FIRST_INDEX) {
    const indices: Lasting<u32[]> = matchState.tables.indices.all();
    const isWorthClearing = (len: u64): boolean => {
      const x = u64(indices.length) / 8n;
      return x >= 0x100n && x <= len;
    };
    if (!(inputLen !== null && isWorthClearing(inputLen))) return;
    indices.fill(0);
  }
  matchState.window = new Window(0, 0, 0);
  matchState.nextToIndex = 0;
}

/** Makes room for searching `len` bytes. */
export function matchStateReserve(cpu: D, matchState: Pinned<MatchState>, len: usize, hasLongMatches: boolean): void {
  const ladder = matchState.ladder;
  if (ladder === null) return;
  if (hasLongMatches) {
    ladder.hints.length = 0;
    makeRoom_U32s3(cpu, ladder.hints, HINTS_MAX);
  }
  ladderStateReserve(cpu, ladder, matchState.tuning, len);
}

/** For a history whose prefix starts at `prefix_index`. */
export function matchStateAsAttached(cpu: D, matchState: Pinned<MatchState>, prefixIndex: u32): Pinned<Attached> {
  const tables = matchState.tables;
  const end = matchState.window.next;
  const at = tables.hashLen;
  const indices: [Lasting<u32[]>, Lasting<u32[]>] | null =
    at <= tables.indices.length ? [subarray(tables.indices.room, 0, at), subarray(tables.indices.room, at, tables.indices.length)] : null;
  const x: [Lasting<u32[]>, Lasting<u32[]>] = indices !== null ? indices : [[], []];
  const hash: Lasting<u32[]> = x[0];
  const chain: Lasting<u32[]> = x[1];
  return pinned(new Attached(hash, chain, matchState.tuning, (prefixIndex - end) >>> 0));
}

/** Goes on from where the tables of a dictionary, which have the same sizes, are. */
export function matchStateCopyFrom(cpu: D, matchState: Pinned<MatchState>, dictionary: Pinned<MatchState>): void {
  const to = matchState.ladder;
  const from = dictionary.ladder;
  if (to !== null && from !== null) ladderStateCopyFrom(cpu, to, from);
  const x = matchStateAsAttached(cpu, dictionary, 0);
  const hash: Lasting<u32[]> = x.hash;
  const chain: Lasting<u32[]> = x.chain;
  const used = nextMultipleOf(matchState.tables.hashLen + matchState.tables.chainLen, 16);
  matchState.tables.indices.truncate(used);
  const to2 = matchesTablesSplitMut(cpu, matchState.tables);
  const all: Lasting<[Lasting<u32[]>, Lasting<u32[]>][]> = [
    [to2.hash, hash],
    [to2.chain, chain],
  ];
  for (const item of all) {
    const to3: Lasting<u32[]> = item[0];
    const from2: Lasting<u32[]> = item[1];
    const count = Math.min(to3.length, from2.length);
    for (let i = 0; i < count; i++) {
      const from3 = from2[i];
      to3[i] = from3 >>> TAG_BITS;
    }
  }
  matchState.window = dictionary.window;
  matchState.nextToIndex = dictionary.nextToIndex;
  matchState.dictionaryEnd = dictionary.dictionaryEnd;
}

/** Leaves room below the input for the indices of a dictionary. */
export function matchStateAttach(cpu: D, matchState: Pinned<MatchState>, dictionary: Pinned<MatchState>): void {
  const index = Math.max(dictionary.window.next, matchState.window.next);
  matchState.window = new Window(index, index, index);
  matchState.dictionaryEnd = matchState.window.next;
  const ladder = matchState.ladder;
  if (ladder !== null) {
    ladderStateReset(cpu, ladder, matchState.tuning, Math.max(matchState.tuning.windowLog, 23), matchState.window.next);
    return;
  }
}

/** The end of `content` that the tables of a dictionary can tell apart. */
export function matchStateLoadable(cpu: D, matchState: Pinned<MatchState>, content: Bytes): Bytes {
  const endMax = matchState.tuning.strategy <= Strategy.DoubleFast ? 1 << (32 - TAG_BITS) : INDEX_MAX;
  const excess = Math.max(content.length - (endMax - FIRST_INDEX), 0);
  return excess <= content.length ? content.subarray(excess) : NOTHING;
}

/** Indexes `content`, which nothing precedes. */
export function matchStateLoad_DictionaryFn(cpu: D, matchState: Pinned<MatchState>, content: Bytes, isAbandoned: () => boolean): void {
  const tuning = matchState.tuning;
  const ladder = matchState.ladder;
  if (ladder !== null) ladderStateReset(cpu, ladder, tuning, Math.max(tuning.windowLog, 23), matchState.window.next);
  const worthLog = Math.min(Math.max((tuning.hashLog + 3) >>> 0, (tuning.chainLog + 1) >>> 0), 31);
  const start = Math.max(content.length - int(wrapU64(1n << u64(worthLog))), 0);
  const history = windowHistory(cpu, matchState.window, new Input(content, content.length, false, START_FRAME_TABLE()), 0, content.length);
  const end = (history.prefixIndex + (history.prefix.length >>> 0)) >>> 0;
  matchState.window = matchState.window.withNext(end);
  matchState.nextToIndex = (history.prefixIndex + (start >>> 0)) >>> 0;
  matchState.dictionaryEnd = end;
  matchStateFill_DictionaryFn(cpu, matchState, historyPart(cpu, history, start >>> 0, history.prefix.length >>> 0), isAbandoned);
}

/** Indexes `content`, which nothing precedes. */
export function matchStateLoad_FrameFn(cpu: D, matchState: Pinned<MatchState>, content: Bytes, isAbandoned: () => boolean): void {
  const tuning = matchState.tuning;
  const worthLog = Math.min(Math.max((tuning.hashLog + 3) >>> 0, (tuning.chainLog + 1) >>> 0), 31);
  const start = Math.max(content.length - int(wrapU64(1n << u64(worthLog))), 0);
  const history = windowHistory(cpu, matchState.window, new Input(content, content.length, false, START_FRAME_TABLE()), 0, content.length);
  const end = (history.prefixIndex + (history.prefix.length >>> 0)) >>> 0;
  matchState.window = matchState.window.withNext(end);
  matchState.nextToIndex = (history.prefixIndex + (start >>> 0)) >>> 0;
  matchStateFill_FrameFn(cpu, matchState, historyPart(cpu, history, start >>> 0, history.prefix.length >>> 0), isAbandoned);
}

export function matchStateFill_DictionaryFn(
  cpu: D,
  matchState: Pinned<MatchState>,
  history: Pinned<History>,
  isAbandoned: () => boolean,
): void {
  const len = (history.start <= history.prefix.length ? history.prefix.subarray(history.start) : NOTHING).length;
  const tuning = matchState.tuning;
  if (len <= WINDOW_WORD_LEN) return;
  const ladder = matchState.ladder;
  if (ladder !== null) {
    ladderStateReserve(cpu, ladder, tuning, len);
    ladderStateFill_Fn(cpu, ladder, history, isAbandoned);
  } else if (ladder === null && tuning.strategy === Strategy.Fast) {
    fastFill_Dictionary(cpu, matchState, history);
  } else {
    doubleFastFill_Dictionary(cpu, matchState, history);
  }
  matchState.nextToIndex = (history.prefixIndex + (history.prefix.length >>> 0)) >>> 0;
}

export function matchStateFill_FrameFn(cpu: D, matchState: Pinned<MatchState>, history: Pinned<History>, isAbandoned: () => boolean): void {
  const len = (history.start <= history.prefix.length ? history.prefix.subarray(history.start) : NOTHING).length;
  const tuning = matchState.tuning;
  if (len <= WINDOW_WORD_LEN) return;
  const ladder = matchState.ladder;
  if (ladder !== null) {
    ladderStateReserve(cpu, ladder, tuning, len);
    ladderStateFill_Fn(cpu, ladder, history, isAbandoned);
  } else if (ladder === null && tuning.strategy === Strategy.Fast) {
    fastFill_Frame(cpu, matchState, history);
  } else {
    doubleFastFill_Frame(cpu, matchState, history);
  }
  matchState.nextToIndex = (history.prefixIndex + (history.prefix.length >>> 0)) >>> 0;
}

export function matchStateAdmit(cpu: D, matchState: Pinned<MatchState>, input: Input): void {
  const lent = new Ref<Window>(matchState.window);
  windowAdmit(cpu, lent, input);
  matchState.window = lent.value;
  if (!input.followsLast) {
    matchState.nextToIndex = matchState.window.prefixStart;
    return;
  }
}

/** Drops what is out of reach for the next `len` bytes. */
export function matchStatePrepareFor(cpu: D, matchState: Pinned<MatchState>, len: usize): void {
  if (matchState.window.next + len > INDEX_MAX) matchStateLowerIndices(cpu, matchState);
  const maxDistance: u64 = wrapU64(1n << u64(matchState.tuning.windowLog));
  const reachEnd: u64 = wrapU64(u64(matchState.dictionaryEnd) + maxDistance);
  const blockEnd: u64 = u64(matchState.window.next) + u64(len);
  if (blockEnd > reachEnd || matchState.dictionaryEnd !== matchState.window.prefixStart) matchState.dictionaryEnd = 0;
  if ((matchState.dictionaryEnd as u32) === 0) {
    const lowest = Math.max(matchState.window.next - int(maxDistance & 0xffffffffn), 0);
    matchState.window = matchState.window.withOlderStart(Math.max(matchState.window.olderStart, lowest));
    matchState.window = matchState.window.withPrefixStart(Math.max(matchState.window.prefixStart, matchState.window.olderStart));
  }
  matchState.nextToIndex = Math.max(matchState.nextToIndex, matchState.window.olderStart);
}

export function matchStateLowerIndices(cpu: D, matchState: Pinned<MatchState>): void {
  "use cold";
  const lent = new Ref<Window>(matchState.window);
  const result = windowLowerIndices(
    cpu,
    lent,
    (matchState.tuning.chainLog - bitOf(matchState.tuning.strategy >= Strategy.TreeLazy2)) >>> 0,
    matchState.tuning.windowLog,
  );
  matchState.window = lent.value;
  const lower = (index: u32): u32 => {
    if (index < (result + FIRST_INDEX) >>> 0) return 0;
    return (index - result) >>> 0;
  };
  const used = nextMultipleOf(matchState.tables.hashLen + matchState.tables.chainLen, 16);
  matchState.tables.indices.truncate(used);
  const all: Lasting<u32[]> = matchState.tables.indices.all();
  for (let i = 0; i < all.length; i++) {
    const next = lower(all[i]);
    all[i] = next;
  }
  const ladder = matchState.ladder;
  if (ladder !== null) ladder.bias = (ladder.bias + result) >>> 0;
  matchState.nextToIndex = Math.max(matchState.nextToIndex - result, 0);
}

/** After a long match, leaves most of it out of the tables. */
export function matchStateSkipIndexing(cpu: D, matchState: Pinned<MatchState>, current: u32, tolerated: u32): void {
  const y = (matchState.nextToIndex + tolerated) >>> 0;
  if (current >= y) {
    const excess = current - y;
    if (excess > 0) {
      matchState.nextToIndex = (current - Math.min(excess, 0 + Math.trunc(tolerated / 2))) >>> 0;
      return;
    }
  }
}

export function matchStateBounds(cpu: D, matchState: Pinned<MatchState>): Bounds {
  return new Bounds(
    matchState.window.prefixStart,
    matchState.window.olderStart,
    matchState.dictionaryEnd !== 0 ? 0xffffffff : (1 << matchState.tuning.windowLog) >>> 0,
  );
}

/** Where a long match was taken without a search, for the strategies that do not catch up by themselves. */
export function matchStateIndexUpTo(cpu: D, matchState: Pinned<MatchState>, history: Pinned<History>, end: u32): void {
  matchStateSkipIndexing(cpu, matchState, (history.prefixIndex + end) >>> 0, 0x400);
  const history2 = historyPart(cpu, history, end, end);
  const x = matchState.tuning.strategy;
  if (x === Strategy.Fast) {
    fastFill_Frame(cpu, matchState, history2);
    return;
  }
  if (x === Strategy.DoubleFast) {
    doubleFastFill_Frame(cpu, matchState, history2);
    return;
  }
}

/** Returns where the literals start that follow the last match. */
export function matchStateSearch(
  cpu: D,
  matchState: Pinned<MatchState>,
  search: Pinned<Search>,
  sequences: Pinned<Sequences>,
  repeats: Lasting<u32[]>,
): u32 {
  const maxDistance = matchStateBounds(cpu, matchState).maxDistance;
  const ladder = matchState.ladder;
  if (ladder !== null) return ladderStateSearch(cpu, ladder, matchState.tuning, maxDistance, search, sequences, repeats);
  const dictionary = search.attached;
  if (matchState.window.olderStart < matchState.window.prefixStart) {
    const none = pinned(new Attached([], [], matchState.tuning, 0));
    return matchStateSearchIn_Older(cpu, matchState, search, none, sequences, repeats);
  }
  if (dictionary !== null) {
    const attached = matchStateAsAttached(cpu, dictionary, search.history.prefixIndex);
    return matchStateSearchIn_Attached(cpu, matchState, search, attached, sequences, repeats);
  }
  const none = pinned(new Attached([], [], matchState.tuning, 0));
  return matchStateSearchIn_Prefix(cpu, matchState, search, none, sequences, repeats);
}

export function matchStateSearchIn_Attached(
  cpu: D,
  matchState: Pinned<MatchState>,
  search: Pinned<Search>,
  attached: Pinned<Attached>,
  sequences: Pinned<Sequences>,
  repeats: Lasting<u32[]>,
): u32 {
  const history = search.history;
  const x = matchState.tuning.strategy;
  if (x === Strategy.Fast) return fastSearch_Attached(cpu, matchState, history, attached, sequences, repeats);
  return doubleFastSearch_Attached(cpu, matchState, history, attached, sequences, repeats);
}

export function matchStateSearchIn_Older(
  cpu: D,
  matchState: Pinned<MatchState>,
  search: Pinned<Search>,
  attached: Pinned<Attached>,
  sequences: Pinned<Sequences>,
  repeats: Lasting<u32[]>,
): u32 {
  const history = search.history;
  const x = matchState.tuning.strategy;
  if (x === Strategy.Fast) return fastSearch_Older(cpu, matchState, history, attached, sequences, repeats);
  return doubleFastSearch_Older(cpu, matchState, history, attached, sequences, repeats);
}

export function matchStateSearchIn_Prefix(
  cpu: D,
  matchState: Pinned<MatchState>,
  search: Pinned<Search>,
  attached: Pinned<Attached>,
  sequences: Pinned<Sequences>,
  repeats: Lasting<u32[]>,
): u32 {
  const history = search.history;
  const x = matchState.tuning.strategy;
  if (x === Strategy.Fast) return fastSearch_Prefix(cpu, matchState, history, attached, sequences, repeats);
  return doubleFastSearch_Prefix(cpu, matchState, history, attached, sequences, repeats);
}
