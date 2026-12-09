// Made by tools/from-rust/bun.sh.
import { bitOf, int, u64, wrapU64 } from "dough";
import { unreachable } from "../../rust/core.ts";
import type { D } from "../../highway/lanes.ts";
import { pinned } from "../../rust/vec.ts";
import { usizeOfInt } from "../../rust/integers.ts";
import {
  BLOCK_LEN_MAX,
  CHAIN_LOG,
  CHECKSUM_FLAG,
  COMPRESSION_LEVEL,
  CONTENT_SIZE_FLAG,
  DEFAULT_LEVEL,
  DICTIONARY_ID_FLAG,
  ENABLE_LONG_DISTANCE_MATCHING,
  FORMAT,
  HASH_LOG,
  HASH_LOG_MAX,
  HASH_LOG_MIN,
  JOB_LEN_MAX,
  JOB_LEN_MIN,
  JOB_SIZE,
  KEY_MIN_MATCH,
  LDM_BUCKET_SIZE_LOG,
  LDM_HASH_LOG,
  LDM_HASH_RATE_LOG,
  LDM_MIN_MATCH,
  MAX_LEVEL,
  MIN_LEVEL,
  OVERLAP_LOG,
  RESIZED_UP_TO,
  SEARCH_LOG,
  STRATEGY,
  TAG_BITS,
  TARGET_BLOCK_LEN_MIN,
  TARGET_BLOCK_SIZE,
  TARGET_LENGTH,
  WINDOW_LOG,
  WINDOW_LOG_LIMIT_DEFAULT,
  WINDOW_LOG_MAX,
  WINDOW_LOG_MIN,
  WORKERS,
  WORKERS_MAX,
} from "./constants.ts";
import { HeaderFlags } from "./records.ts";
import { LongDistance, LongMatchesKind, Plan, PurposeKind, Request, Strategy } from "./records-2.ts";
import type { Purpose } from "./records-2.ts";
import { ThrownZstdDecoderErrorError, Tuning, ZstdDecoderErrorError } from "./records-3.ts";
import { LEVELS } from "./tables.ts";
import { fnsN1At_U16s6AndStrategy23, fnsN1At_U16s6AndStrategys234 } from "./zstd-decoder-array.ts";

export function newStrategy(cpu: D, value: i32): Strategy | null {
  const all: Lasting<Strategy[]> = [
    Strategy.Fast,
    Strategy.DoubleFast,
    Strategy.Greedy,
    Strategy.Lazy,
    Strategy.Lazy2,
    Strategy.TreeLazy2,
    Strategy.Optimal,
    Strategy.Ultra,
    Strategy.Ultra2,
  ];
  let found: Strategy | null = null;
  for (const item of all) {
    if (item === value) {
      found = item;
      break;
    }
  }
  const result: Strategy | null = found;
  return result;
}

/** How small `len` bytes have to get. */
export function strategyWorthItBelow(cpu: D, strategy: Strategy, len: usize): usize {
  const log = strategy >= Strategy.Ultra ? (strategy - 1) >>> 0 : 6;
  return Math.max(len - (int(u64(len) >> u64(log)) + 2), 0);
}

export function tuningForLevel(cpu: D, level: i32, inputLen: u64 | null, purpose: Purpose): Tuning {
  const len =
    purpose.kind === PurposeKind.Frame ? purpose.dictionaryLen : purpose.kind === PurposeKind.Dictionary ? purpose.len : unreachable();
  const dictionaryLen: u64 = u64(len);
  let size: u64;
  if (inputLen === null && dictionaryLen === 0n) {
    size = 0xffffffffffffffffn;
  } else if (inputLen === null) {
    size = wrapU64(dictionaryLen + 499n);
  } else {
    if (inputLen === null) unreachable();
    size = wrapU64(inputLen + dictionaryLen);
  }
  const class_ = bitOf(size <= 0x40000n);
  const class2 = bitOf(size <= 0x20000n);
  const class3 = bitOf(size <= 0x4000n);
  const row = usizeOfInt(Math.min(Math.max(level, 0), MAX_LEVEL));
  let sum: usize = 0;
  for (const item of [class_, class2, class3] as const) {
    sum = sum + item;
  }
  const x = fnsN1At_U16s6AndStrategy23(cpu, fnsN1At_U16s6AndStrategys234(cpu, LEVELS, sum), row);
  const values: Lasting<u16[]> = x[0].slice();
  const strategy = x[1];
  const all2: Lasting<u16[]> = values.slice();
  const window = all2[0];
  const chain = all2[1];
  const hash = all2[2];
  const search = all2[3];
  const minMatch = all2[4];
  const target = all2[5];
  const tuning = new Tuning(window, chain, hash, search, minMatch, level < 0 ? Math.abs(Math.max(level, MIN_LEVEL)) : target, strategy);
  return tuningFitted(cpu, tuning, inputLen, purpose);
}

/** With smaller tables where the input does not need large ones. */
export function tuningFitted(cpu: D, tuning: Tuning, inputLen: u64 | null, purpose: Purpose): Tuning {
  const len =
    purpose.kind === PurposeKind.Frame ? purpose.dictionaryLen : purpose.kind === PurposeKind.Dictionary ? purpose.len : unreachable();
  const dictionaryLen: u64 = u64(len);
  const x = purpose as Purpose;
  const isForDictionary = x.kind === PurposeKind.Dictionary;
  const inputLen2: u64 | null = inputLen !== null ? inputLen : isForDictionary && dictionaryLen !== 0n ? 0x201n : null;
  if (inputLen2 !== null) {
    if (inputLen2 <= RESIZED_UP_TO && dictionaryLen <= RESIZED_UP_TO) {
      const total = int(wrapU64(inputLen2 + dictionaryLen) & 0xffffffffn);
      const log = total < 1 << HASH_LOG_MIN ? HASH_LOG_MIN : ((Math.clz32((total - 1) >>> 0) ^ 31) + 1) >>> 0;
      tuning = tuning.withWindowLog(Math.min(tuning.windowLog, log));
    }
    const reachLog = tuningReachLog(cpu, tuning, inputLen2, dictionaryLen);
    tuning = tuning.withHashLog(Math.min(tuning.hashLog, (reachLog + 1) >>> 0));
    tuning = tuning.withChainLog(
      (tuning.chainLog - Math.max(((tuning.chainLog - bitOf(tuning.strategy >= Strategy.TreeLazy2)) >>> 0) - reachLog, 0)) >>> 0,
    );
  }
  tuning = tuning.withWindowLog(Math.max(tuning.windowLog, WINDOW_LOG_MIN));
  if (isForDictionary && tuning.strategy <= Strategy.DoubleFast) {
    tuning = tuning.withHashLog(Math.min(tuning.hashLog, 32 - TAG_BITS));
    tuning = tuning.withChainLog(Math.min(tuning.chainLog, 32 - TAG_BITS));
  }
  return tuning;
}

/** All of a dictionary is within reach as long as its last byte is in the window. */
export function tuningReachLog(cpu: D, tuning: Tuning, inputLen: u64, dictionaryLen: u64): u32 {
  const windowLen: u64 = wrapU64(1n << u64(tuning.windowLog));
  const reach: u64 = wrapU64(dictionaryLen + windowLen);
  if (dictionaryLen === 0n || windowLen >= wrapU64(dictionaryLen + inputLen)) return tuning.windowLog;
  if (reach >= wrapU64(1n << u64(WINDOW_LOG_MAX))) return WINDOW_LOG_MAX;
  return ((Math.clz32((int(reach & 0xffffffffn) - 1) >>> 0) ^ 31) + 1) >>> 0;
}

/** With what is 0 derived from `tuning`. */
export function longDistanceCompleted(cpu: D, longDistance: LongDistance, tuning: Tuning): LongDistance {
  const strategy = tuning.strategy;
  if (longDistance.hashRateLog === 0)
    longDistance = longDistance.withHashRateLog(
      longDistance.hashLog > 0 ? Math.max(tuning.windowLog - longDistance.hashLog, 0) : (7 - (0 + Math.trunc(strategy / 3))) >>> 0,
    );
  if (longDistance.hashLog === 0) {
    const log = Math.max(tuning.windowLog - longDistance.hashRateLog, 0);
    longDistance = longDistance.withHashLog(Math.min(Math.max(log, HASH_LOG_MIN), HASH_LOG_MAX));
  }
  if (longDistance.minMatch === 0) longDistance = longDistance.withMinMatch(64 >> bitOf(tuning.strategy >= Strategy.Ultra));
  if (longDistance.bucketLog === 0) longDistance = longDistance.withBucketLog(Math.min(Math.max(strategy, 4), 8));
  longDistance = longDistance.withBucketLog(Math.min(longDistance.bucketLog, longDistance.hashLog));
  return longDistance;
}

export function newRequest(cpu: D, level: i32): Pinned<Request> {
  return pinned(
    new Request(
      level === 0 ? DEFAULT_LEVEL : level,
      0,
      0,
      0,
      0,
      0,
      0,
      null,
      null,
      new LongDistance(0, 0, 0, 0),
      new HeaderFlags(true, true, false, true),
      0,
      0,
      0,
      0,
    ),
  );
}

/** `key` is a `ZSTD_cParameter`. */
export function requestSet(cpu: D, request: Pinned<Request>, key: u32, value: i32): void {
  const within = (range: [u32, u32]): u32 => {
    if (value >= 0 && (value === 0 || (value >= range[0] && value <= range[1]))) return value;
    throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.ParameterOutOfBound);
  };
  switch (key) {
    case FORMAT: {
      const next = within([0, 1]) === 0;
      request.header = request.header.withHasMagic(next);
      break;
    }
    case COMPRESSION_LEVEL: {
      request.level = newRequest(cpu, value).level;
      break;
    }
    case WINDOW_LOG: {
      request.windowLog = within([WINDOW_LOG_MIN, WINDOW_LOG_MAX]);
      break;
    }
    case HASH_LOG: {
      request.hashLog = within([HASH_LOG_MIN, HASH_LOG_MAX]);
      break;
    }
    case CHAIN_LOG: {
      request.chainLog = within([HASH_LOG_MIN, HASH_LOG_MAX]);
      break;
    }
    case SEARCH_LOG: {
      request.searchLog = within([1, WINDOW_LOG_MAX - 1]);
      break;
    }
    case KEY_MIN_MATCH: {
      request.minMatch = within([3, 7]);
      break;
    }
    case TARGET_LENGTH: {
      request.targetLength = within([0, BLOCK_LEN_MAX]);
      break;
    }
    case STRATEGY: {
      const x = within([1, 9]);
      request.strategy = newStrategy(cpu, value);
      break;
    }
    case TARGET_BLOCK_SIZE: {
      if (value > BLOCK_LEN_MAX) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.ParameterOutOfBound);
      if (value === 0) {
        request.targetBlockLen = 0;
        break;
      }
      request.targetBlockLen = Math.max(value, TARGET_BLOCK_LEN_MIN);
      break;
    }
    case ENABLE_LONG_DISTANCE_MATCHING: {
      request.matchesLongDistance = within([0, 2]) !== 0 ? value === 1 : null;
      break;
    }
    case LDM_HASH_LOG: {
      const next = within([HASH_LOG_MIN, HASH_LOG_MAX]);
      request.longDistance = request.longDistance.withHashLog(next);
      break;
    }
    case LDM_MIN_MATCH: {
      const next = within([4, 0x1000]);
      request.longDistance = request.longDistance.withMinMatch(next);
      break;
    }
    case LDM_BUCKET_SIZE_LOG: {
      const next = within([1, 8]);
      request.longDistance = request.longDistance.withBucketLog(next);
      break;
    }
    case LDM_HASH_RATE_LOG: {
      const next = within([0, WINDOW_LOG_MAX - HASH_LOG_MIN]);
      request.longDistance = request.longDistance.withHashRateLog(next);
      break;
    }
    case CONTENT_SIZE_FLAG: {
      request.header = request.header.withHasContentSize(value !== 0);
      break;
    }
    case CHECKSUM_FLAG: {
      request.header = request.header.withHasChecksum(value !== 0);
      break;
    }
    case DICTIONARY_ID_FLAG: {
      request.header = request.header.withHasDictionaryId(value !== 0);
      break;
    }
    case WORKERS: {
      request.workers = usizeOfInt(Math.min(Math.max(value, 0), WORKERS_MAX));
      break;
    }
    case JOB_SIZE: {
      if (value === 0) {
        request.jobLen = 0;
        break;
      }
      request.jobLen = usizeOfInt(Math.min(Math.max(value, JOB_LEN_MIN), JOB_LEN_MAX));
      break;
    }
    case OVERLAP_LOG: {
      request.overlapLog = Math.min(Math.max(value, 0), 9) >>> 0;
      break;
    }
    default: {
      throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.ParameterUnsupported);
    }
  }
}

export function requestTuning(cpu: D, request: Pinned<Request>, inputLen: u64 | null, purpose: Purpose): Tuning {
  const ofLevel = tuningForLevel(cpu, request.level, inputLen, purpose);
  const or = (asked: u32, ofLevel2: u32): u32 => {
    if (asked !== 0) return asked;
    return ofLevel2;
  };
  const windowLog = request.matchesLongDistance === true ? WINDOW_LOG_LIMIT_DEFAULT : ofLevel.windowLog;
  const tuning = new Tuning(
    or(request.windowLog, windowLog),
    or(request.chainLog, ofLevel.chainLog),
    or(request.hashLog, ofLevel.hashLog),
    or(request.searchLog, ofLevel.searchLog),
    or(request.minMatch, ofLevel.minMatch),
    or(request.targetLength, ofLevel.targetLength),
    request.strategy ?? ofLevel.strategy,
  );
  return tuningFitted(cpu, tuning, inputLen, purpose);
}

export function requestPlan(cpu: D, request: Pinned<Request>, tuning: Tuning): Pinned<Plan> {
  const it = tuning.strategy;
  const isOutOfReach =
    !(it === Strategy.Fast || it === Strategy.DoubleFast) &&
    (it < Strategy.Optimal ? tuning.windowLog >= 24 : tuning.windowLog >= WINDOW_LOG_LIMIT_DEFAULT);
  const matchesLongDistance = request.matchesLongDistance ?? isOutOfReach;
  const asked = (request.chainLog | request.hashLog | request.searchLog | request.minMatch) >>> 0;
  const isFree = (asked | request.targetLength) === 0 && request.strategy === null;
  const isStaged2 = isFree && !matchesLongDistance && !(tuning.windowLog >= 24) && request.level > 0;
  return pinned(
    new Plan(
      tuning,
      isStaged2 ? (Math.min(request.level, MAX_LEVEL) << 24) >> 24 : null,
      matchesLongDistance ? { kind: LongMatchesKind.Own, value: request.longDistance } : { kind: LongMatchesKind.None },
      request.targetBlockLen,
      request.header,
    ),
  );
}

/** Once the matches are known. */
export function planSplitsBlocks(cpu: D, plan: Pinned<Plan>): boolean {
  const isThorough = plan.stagedLevel === null && plan.tuning.strategy >= Strategy.Lazy2;
  return isThorough && plan.targetBlockLen === 0;
}

/** The strategy whose way to split blocks early is used. */
export function planSplitsLike(cpu: D, plan: Pinned<Plan>): Strategy {
  const x = plan.stagedLevel;
  if (x !== null && x <= 4) return Strategy.Fast;
  if (x !== null) return Strategy.DoubleFast;
  if (x === null && planSplitsBlocks(cpu, plan)) return Strategy.Fast;
  return plan.tuning.strategy;
}
