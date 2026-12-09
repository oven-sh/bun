// Made by tools/from-rust/bun.sh.
import { clz64, u64 } from "dough";
import { Ref } from "../../rust/core.ts";
import { NOTHING } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { matchLength } from "../../highway/lanes.ts";
import type { D } from "../../highway/lanes.ts";
import { pinned } from "../../rust/vec.ts";
import { FIRST_INDEX, WINDOW_WORD_LEN } from "./constants.ts";
import { AtLeast8 } from "./records.ts";
import { History, Input } from "./records-2.ts";
import { Window } from "./records-3.ts";
import { commonSuffix, newAtLeast_8 } from "./zstd-encoder-bytes.ts";
import { u32At, u64At } from "./zstd-model-bun-zstd-encoder-bytes.ts";
import { matchLenIn } from "./zstd-model-bun-zstd-encoder-window.ts";

export function windowAdmit(cpu: D, window: Ref<Window>, input: Input): void {
  if (!input.followsLast) {
    window.value = window.value.withOlderStart(window.value.prefixStart);
    window.value = window.value.withPrefixStart(window.value.next);
    if ((window.value.prefixStart - window.value.olderStart) >>> 0 < WINDOW_WORD_LEN) {
      window.value = window.value.withOlderStart(window.value.prefixStart);
    }
  } else if (input.segment.length - input.len < (window.value.next - window.value.prefixStart) >>> 0) {
    window.value = window.value.withOlderStart(
      Math.max(window.value.olderStart, (window.value.next - ((input.segment.length - input.len) >>> 0)) >>> 0),
    );
    window.value = window.value.withPrefixStart(Math.max(window.value.prefixStart, window.value.olderStart));
  }
  const olderLen = (window.value.prefixStart - window.value.olderStart) >>> 0;
  window.value = window.value.withOlderStart((window.value.olderStart + (Math.max(olderLen - input.older.length, 0) >>> 0)) >>> 0);
}

/** Returns by how much. Indices keep their lowest `cycle_log` bits. */
export function windowLowerIndices(cpu: D, window: Ref<Window>, cycleLog: u32, windowLog: u32): u32 {
  const cycleLen = (1 << cycleLog) >>> 0;
  const inCycle = (window.value.next & (cycleLen - 1)) >>> 0;
  const margin = inCycle < FIRST_INDEX ? Math.max(cycleLen, FIRST_INDEX) : 0;
  const lowered = (((inCycle + margin) >>> 0) + Math.max(cycleLen, (1 << windowLog) >>> 0)) >>> 0;
  const by = (window.value.next - lowered) >>> 0;
  window.value = window.value.withNext(lowered);
  window.value = window.value.withPrefixStart(Math.max(Math.max(window.value.prefixStart - by, 0), FIRST_INDEX));
  window.value = window.value.withOlderStart(Math.max(Math.max(window.value.olderStart - by, 0), FIRST_INDEX));
  return by;
}

/** For the `len` bytes at `start` of the segment, which are next. */
export function windowHistory(cpu: D, window: Window, input: Input, start: usize, len: usize): Pinned<History> {
  const prefixLen = (window.next - window.prefixStart) >>> 0;
  const olderLen = (window.prefixStart - window.olderStart) >>> 0;
  const prefix: usize | null = start >= prefixLen ? start - prefixLen : null;
  const older: usize | null = input.older.length >= olderLen ? input.older.length - olderLen : null;
  let x: Bytes | null;
  if (prefix !== null) {
    const to = start + len;
    x = prefix <= to && to <= input.segment.length ? input.segment.subarray(prefix, to) : null;
  } else {
    x = null;
  }
  const x2: Bytes | null = older !== null ? (older <= input.older.length ? input.older.subarray(older) : null) : null;
  return pinned(new History(x ?? NOTHING, window.prefixStart, x2 ?? NOTHING, prefixLen));
}

export function historyPart(cpu: D, history: Pinned<History>, start: u32, end: u32): Pinned<History> {
  return pinned(
    new History(end <= history.prefix.length ? history.prefix.subarray(0, end) : history.prefix, history.prefixIndex, history.older, start),
  );
}

/** Without what precedes `index`, which is in the older run. */
export function historyFromOlder(cpu: D, history: Pinned<History>, index: u32): Pinned<History> {
  const from = (index - ((history.prefixIndex - (history.older.length >>> 0)) >>> 0)) >>> 0;
  const older: Bytes | null = from <= history.older.length ? history.older.subarray(from) : null;
  return pinned(new History(history.prefix, history.prefixIndex, older ?? NOTHING, history.start));
}

/** See [`AtLeast`]. */
export function historyWithPrefixOf_8(cpu: D, history: Pinned<History>): Pinned<History> | null {
  "use inline";
  const x: AtLeast8 | null = newAtLeast_8(cpu, history.prefix);
  if (x === null) return null;
  const prefix: Bytes = x.bytes;
  return pinned(new History(prefix, history.prefixIndex, history.older, history.start));
}

/** The run that `index` would be in, and where. */
export function historyLocate(cpu: D, history: Pinned<History>, index: u32): [Bytes, u32] {
  "use inline";
  return index < history.prefixIndex
    ? [history.older, (index - ((history.prefixIndex - (history.older.length >>> 0)) >>> 0)) >>> 0]
    : [history.prefix, (index - history.prefixIndex) >>> 0];
}

/** Positions wrap around for what is in the older run. */
export function historyHasAt(cpu: D, history: Pinned<History>, position: u32, value: u32): boolean {
  "use inline";
  const found: u32 | null = u32At(cpu, history.prefix, position);
  if (found !== null) return found === value;
  return u32At(cpu, history.older, (position + (history.older.length >>> 0)) >>> 0) === value;
}

/** For the ends of runs. After the older one, the prefix follows. */
export function historyCompareBytes(cpu: D, prefix: Bytes, position: u32, run: Bytes, at: u32): u32 {
  "use cold";
  const bytes: Bytes = position <= prefix.length ? prefix.subarray(position) : NOTHING;
  const beyond = Math.max(at - run.length, 0);
  const run2: Bytes = at <= run.length ? run.subarray(at) : NOTHING;
  const len = matchLength(cpu, bytes, run2);
  if (len !== run2.length) return len >>> 0;
  const from = (start: usize): Bytes => (start <= prefix.length ? prefix.subarray(start) : NOTHING);
  const more = matchLength(cpu, from(position + len), from(beyond));
  return (len + more) >>> 0;
}

/** `known` bytes need no comparing. */
export function historyMatchLenAtIndex(cpu: D, history: Pinned<History>, position: u32, index: u32, known: u32): u32 {
  "use inline";
  const x: [Bytes, u32] = historyLocate(cpu, history, index);
  const run: Bytes = x[0];
  const at = x[1];
  return (known + matchLenIn(cpu, history, (position + known) >>> 0, run, (at + known) >>> 0)) >>> 0;
}

export function historyCompareBytesBefore(cpu: D, bytes: Bytes, position: u32, run: Bytes, at: u32, max: u32): u32 {
  "use cold";
  const before = (end: u32): [usize, usize] => [Math.max(end - max, 0), end];
  const pair: [usize, usize] = before(position);
  const from = pair[0];
  const to = pair[1];
  const x: Bytes | null = from <= to && to <= bytes.length ? bytes.subarray(from, to) : null;
  const pair2: [usize, usize] = before(at);
  const from2 = pair2[0];
  const to2 = pair2[1];
  if (x !== null && from2 <= to2 && to2 <= run.length) {
    const b: Bytes = run.subarray(from2, to2);
    return commonSuffix(cpu, x, b) >>> 0;
  }
  return 0;
}

/** How many bytes before `position` equal those before `at` of `run`, up to `max`. */
export function historyMatchLenBeforeIn(cpu: D, history: Pinned<History>, position: u32, run: Bytes, at: u32, max: u32): u32 {
  "use inline";
  const wordBefore = (run2: Bytes, end: u32): u64 | null => u64At(cpu, run2, (end - WINDOW_WORD_LEN) >>> 0);
  const found: u64 | null = wordBefore(history.prefix, position);
  if (found === null) {
  }
  if (found !== null) {
    const found2: u64 | null = wordBefore(run, at);
    if (found2 === null) {
    }
    if (found2 !== null && (found !== found2 || max <= WINDOW_WORD_LEN)) return Math.min(max, 0 + Math.trunc(clz64(found ^ found2) / 8));
  }
  return historyCompareBytesBefore(cpu, history.prefix, position, run, at, max);
}
