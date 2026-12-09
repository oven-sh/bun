// Made by tools/from-rust/bun.sh.
import { bitOf, int, u64, wrapU64 } from "dough";
import { Ref } from "../../rust/core.ts";
import { NOTHING } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { Candidates } from "./records.ts";
import { Input, LongMatcher, LongMatchesKind, Plan, Request, Strategy } from "./records-2.ts";
import type { LongMatches } from "./records-2.ts";
import { ThrownZstdDecoderErrorError, Window, ZstdDecoderErrorError } from "./records-3.ts";
import { writeAt } from "./zstd-encoder-vec.ts";
import { candidatesClearFor, finderFind_Fn } from "./zstd-encoder-matches-long-distance.ts";
import { windowAdmit } from "./zstd-encoder-window.ts";

export function longMatcherFind(cpu: D, longMatcher: Pinned<LongMatcher>, section: Bytes, candidates: Pinned<Candidates>): void {
  if (longMatcher.filled + section.length > longMatcher.buffer.room.length) {
    const old = longMatcher.filled;
    longMatcher.filled = 0;
    longMatcher.olderEnd = old;
  }
  const start = longMatcher.filled;
  writeAt(cpu, longMatcher.buffer, start, section);
  longMatcher.filled += section.length;
  const older: Bytes | null =
    longMatcher.filled <= longMatcher.olderEnd && longMatcher.olderEnd <= longMatcher.buffer.length
      ? longMatcher.buffer.room.subarray(longMatcher.filled, longMatcher.olderEnd)
      : null;
  if (!(longMatcher.filled <= longMatcher.buffer.length)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.Internal);
  const input = new Input(longMatcher.buffer.room.subarray(0, longMatcher.filled), section.length, start !== 0, older ?? NOTHING);
  candidatesClearFor(cpu, candidates, longMatcher.sectionLen, longMatcher.parameters);
  const lent = new Ref<Window>(longMatcher.finder.window);
  windowAdmit(cpu, lent, input);
  longMatcher.finder.window = lent.value;
  const isLost = (): boolean => {
    let result: true | ThrownZstdDecoderErrorError;
    try {
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownZstdDecoderErrorError)) throw e;
      result = e;
    }
    const result2: true | ThrownZstdDecoderErrorError = result;
    return result2 instanceof ThrownZstdDecoderErrorError;
  };
  finderFind_Fn(cpu, longMatcher.finder, input, start, section.length, candidates, isLost);
}

/** The lengths of a section, and of what a job indexes of the one before. */
export function sectionAndOverlapLen(cpu: D, plan: Pinned<Plan>, request: Pinned<Request>): [usize, usize] {
  const tuning = plan.tuning;
  const x = plan.longMatches;
  const sectionLog =
    x.kind === LongMatchesKind.None
      ? Math.max((tuning.windowLog + 2) >>> 0, 20)
      : Math.max((((tuning.chainLog - bitOf(tuning.strategy >= Strategy.TreeLazy2)) >>> 0) + 3) >>> 0, 21);
  const sectionLog2 = Math.min(sectionLog, 30);
  const x2 = tuning.strategy;
  let overlapLog: u32;
  if ((request.overlapLog as u32) === 0 && x2 === Strategy.Ultra2) {
    overlapLog = 9;
  } else if ((request.overlapLog as u32) === 0 && (x2 === Strategy.Optimal || x2 === Strategy.Ultra)) {
    overlapLog = 8;
  } else if ((request.overlapLog as u32) === 0 && (x2 === Strategy.Lazy2 || x2 === Strategy.TreeLazy2)) {
    overlapLog = 7;
  } else if ((request.overlapLog as u32) === 0) {
    overlapLog = 6;
  } else {
    const log = request.overlapLog as u32;
    overlapLog = log;
  }
  const x3 = plan.longMatches as LongMatches;
  const overlapLen =
    x3.kind === LongMatchesKind.None && overlapLog > 1
      ? int(wrapU64(1n << u64((tuning.windowLog - ((9 - overlapLog) >>> 0)) >>> 0)))
      : x3.kind === LongMatchesKind.None
        ? 0
        : int(wrapU64(1n << u64((Math.min(tuning.windowLog, sectionLog2 - 2) - ((9 - overlapLog) >>> 0)) >>> 0)));
  let sectionLen: usize;
  if ((request.jobLen as usize) === 0) {
    sectionLen = 1 << sectionLog2;
  } else {
    const len = request.jobLen as usize;
    sectionLen = len;
  }
  return [Math.max(sectionLen, overlapLen), overlapLen];
}
