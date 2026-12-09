// Made by tools/from-rust/bun.sh.
import { Ref } from "../rust/core.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { absDiff } from "../rust/integers.ts";
import { MIN_CACHED_LENGTH } from "./constants-2.ts";
import { CacheLookupKind, CachedSegments } from "./records.ts";
import type { CacheLookup } from "./records.ts";
import { Decomposed } from "./records-3.ts";
import { ThrownUErrorCode } from "./records-11.ts";

export function cachedSegmentsDefault(): CachedSegments {
  "use inline";
  return new CachedSegments(null, null, new Vec<u16>(), null, null);
}

/** Returns the cached segment at `pos` in this direction. May swap `normalized`, which must not be in use. */
export function segmentCacheLookup(
  segmentCache: Ref<Pinned<CachedSegments> | null>,
  normalized: Pinned<Vec<u16>>,
  pos: usize,
  isBackward: boolean,
): CacheLookup | null {
  const x: Pinned<CachedSegments> | null = segmentCache.value;
  if (x === null) return null;
  const matches = (segment: Decomposed): boolean =>
    segment.isBackward === isBackward && pos === (isBackward ? segment.limit : segment.start);
  const x2: Decomposed | null = x.previous;
  if (x2 !== null && matches(x2)) {
    const old = x.current;
    x.current = x.previous;
    x.previous = old;
    const old2 = pinned(normalized.moved());
    normalized.become(x.previousNormalized.moved());
    x.previousNormalized.become(old2);
  }
  const x3: Decomposed | null = x.current;
  if (x3 !== null && matches(x3)) {
    return { kind: CacheLookupKind.Decomposed, first: x3.start, second: x3.limit };
  }
  let passed: [usize, usize] | null;
  if (isBackward) {
    const x4: [usize, usize] | null = x.passedBackward;
    passed = x4 !== null && x4[0] === pos ? x4 : null;
  } else {
    const x4: [usize, usize] | null = x.passedForward;
    passed = x4 !== null && pos >= x4[0] && pos < x4[1] ? x4 : null;
  }
  return passed !== null ? { kind: CacheLookupKind.Passed, value: passed[1] } : null;
}

/** Returns `None` for a short segment, which is cheaper to compute again, or if allocation fails. */
export function segmentCacheSegmentsFor(
  segmentCache: Ref<Pinned<CachedSegments> | null>,
  from: usize,
  to: usize,
): Pinned<CachedSegments> | null {
  if (absDiff(from, to) < MIN_CACHED_LENGTH) return null;
  if (segmentCache.value === null) {
    let result: Pinned<CachedSegments> | null;
    try {
      result = pinned(cachedSegmentsDefault());
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = null;
    }
    segmentCache.value = result;
  }
  return segmentCache.value;
}
