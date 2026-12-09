// Made by tools/from-rust/bun.sh.
import { bitOf, load32, subarray } from "dough";
import { Ref, wrappingSub } from "../rust/core.ts";
import { cut } from "../rust/bytes.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { aim } from "../rust/pointers.ts";
import { CacheLookupKind, CachedSegments } from "./records.ts";
import type { CacheLookup } from "./records.ts";
import { CheckDirection, CollationData } from "./records-2.ts";
import { Decomposed, FcdUtf16Text } from "./records-3.ts";
import { ReorderingBuffer } from "./records-8.ts";
import { SinkState } from "./records-9.ts";
import { UNormalization2Mode } from "./records-10.ts";
import { ThrownUErrorCode, WritableAlias } from "./records-11.ts";
import { LCCC_BITS_AT_HAND, LCCC_INDEX_AT_HAND, TCCC_BITS_AT_HAND, TCCC_INDEX_AT_HAND } from "./tables-2.ts";
import { GET_NFD_INSTANCE_INSTANCE, INPUT_BUFFER } from "./tables-6.ts";
import { ToPassedBackwardOfCachedSegments, ToPassedForwardOfCachedSegments } from "./behind.ts";
import { getSupplementary } from "./icu-common-utf16.ts";
import { writableAliasTruncate } from "./icu-common-sink.ts";
import {
  getFcd16,
  normalizer2ImplWithBuffer_UnitVecU16Fn,
  normalizer2ImplWithBuffer_UnitWritableAliasFn,
} from "./icu-common-normalizer2impl.ts";
import { normalizer2ImplDecompose } from "./icu-common-normalizer2impl-2.ts";
import { normalizer2ImplCompose } from "./icu-common-normalizer2impl-3.ts";
import { uTrie2IndexRaw } from "./icu-common-utrie2.ts";
import { segmentCacheLookup, segmentCacheSegmentsFor } from "./icu-i18n-collationfcd.ts";

export function newFcdUtf16Text(raw: Lasting<u16[]>, pos: usize): FcdUtf16Text {
  "use inline";
  return new FcdUtf16Text(
    raw,
    false,
    pos,
    pos,
    raw.length,
    pos,
    0,
    new Vec<u16>(),
    new Array<u16>(27).fill(0),
    0,
    null,
    CheckDirection.Forward,
  );
}

export function fcdUtf16TextNormalized(fcdUtf16Text: Pinned<FcdUtf16Text>): Lasting<u16[]> {
  if (fcdUtf16Text.normalized.capacity() === 0) {
    let x: Lasting<u16[]>;
    if (fcdUtf16Text.shortLength <= 27) {
      const value: Lasting<u16[]> = subarray(fcdUtf16Text.short, 0, fcdUtf16Text.shortLength);
      x = value;
    } else {
      x = [];
    }
    return x;
  }
  return fcdUtf16Text.normalized.all();
}

export function fcdUtf16TextUnit(fcdUtf16Text: Pinned<FcdUtf16Text>, index: usize): u16 {
  "use inline";
  if (fcdUtf16Text.inNormalized) {
    const all: Lasting<u16[]> = fcdUtf16TextNormalized(fcdUtf16Text);
    let x: u16;
    if (index < all.length) {
      const value = all[index];
      x = value;
    } else {
      x = 0;
    }
    return x;
  }
  let x: u16;
  if (index < fcdUtf16Text.raw.length) {
    const value = fcdUtf16Text.raw[index];
    x = value;
  } else {
    x = 0;
  }
  return x;
}

/** Called when checking backward or at the end of a segment. */
export function fcdUtf16TextSwitchToForward(fcdUtf16Text: Pinned<FcdUtf16Text>): void {
  if (fcdUtf16Text.check_ === CheckDirection.Backward) {
    fcdUtf16Text.segmentStart = fcdUtf16Text.pos;
    fcdUtf16Text.start = fcdUtf16Text.pos;
    if (fcdUtf16Text.pos !== fcdUtf16Text.segmentLimit) {
      fcdUtf16Text.check_ = CheckDirection.InSegment as CheckDirection;
      return;
    }
  } else if (fcdUtf16Text.inNormalized) {
    const limit = fcdUtf16Text.segmentLimit;
    fcdUtf16Text.segmentStart = limit;
    fcdUtf16Text.start = limit;
    fcdUtf16Text.pos = limit;
    fcdUtf16Text.inNormalized = false as boolean;
  }
  fcdUtf16Text.limit = fcdUtf16Text.raw.length;
  fcdUtf16Text.check_ = CheckDirection.Forward as CheckDirection;
}

/** Called when checking forward or at the start of a segment. */
export function fcdUtf16TextSwitchToBackward(fcdUtf16Text: Pinned<FcdUtf16Text>): void {
  if (fcdUtf16Text.check_ === CheckDirection.Forward) {
    fcdUtf16Text.segmentLimit = fcdUtf16Text.pos;
    fcdUtf16Text.limit = fcdUtf16Text.pos;
    if (fcdUtf16Text.pos !== fcdUtf16Text.segmentStart) {
      fcdUtf16Text.check_ = CheckDirection.InSegment as CheckDirection;
      return;
    }
  } else if (fcdUtf16Text.inNormalized) {
    const start = fcdUtf16Text.segmentStart;
    fcdUtf16Text.segmentLimit = start;
    fcdUtf16Text.limit = start;
    fcdUtf16Text.pos = start;
    fcdUtf16Text.inNormalized = false as boolean;
  }
  fcdUtf16Text.start = 0;
  fcdUtf16Text.check_ = CheckDirection.Backward as CheckDirection;
}

/** Enters the segment that starts at `pos`. */
export function fcdUtf16TextNextSegment(fcdUtf16Text: Pinned<FcdUtf16Text>): void {
  const from = fcdUtf16Text.pos;
  const lent = new Ref<Pinned<CachedSegments> | null>(fcdUtf16Text.cache);
  const result = segmentCacheLookup(lent, fcdUtf16Text.normalized, from, false);
  fcdUtf16Text.cache = lent.value;
  const x: CacheLookup = result !== null ? result : fcdUtf16TextCheckForward(fcdUtf16Text);
  if (x.kind === CacheLookupKind.Passed) {
    const limit = x.value;
    fcdUtf16Text.segmentLimit = limit;
    fcdUtf16Text.limit = limit;
  } else {
    const start = x.first;
    const limit = x.second;
    fcdUtf16TextEnterNormalized(fcdUtf16Text, start, limit);
    fcdUtf16Text.pos = 0;
  }
  fcdUtf16Text.check_ = CheckDirection.InSegment as CheckDirection;
}

export function fcdUtf16TextCheckForward(fcdUtf16Text: Pinned<FcdUtf16Text>): CacheLookup {
  const raw: Lasting<u16[]> = fcdUtf16Text.raw;
  const from = fcdUtf16Text.pos;
  let p: usize = from;
  let prevCc: u8 = 0 as u8;
  let limit: usize;
  for (;;) {
    let q: usize = p;
    const at = p;
    let c: u32 = at < raw.length ? raw[at] : 0;
    p++;
    if ((c & 0xfffffc00) >>> 0 === 55296) {
      const at6 = p;
      if (at6 < raw.length) {
        const c2 = raw[at6];
        if ((c2 & 0xfffffc00) >>> 0 === 56320) {
          p++;
          c = getSupplementary(c, c2);
        }
      }
    }
    const fcd16 = getFcd16(c);
    const leadCc = fcd16 >> 8;
    if (leadCc === 0 && q !== from) {
      limit = q;
      break;
    }
    if (leadCc !== 0 && (prevCc > leadCc || fcd16 === 33154 || fcd16 === 33156)) {
      q = p;
      for (;;) {
        let holds: boolean = p !== raw.length;
        if (holds) {
          const at6 = p;
          let c2: u32 = at6 < raw.length ? raw[at6] : 0;
          p++;
          if ((c2 & 0xfffffc00) >>> 0 === 55296) {
            const at7 = p;
            if (at7 < raw.length) {
              const c22 = raw[at7];
              if ((c22 & 0xfffffc00) >>> 0 === 56320) {
                p++;
                c2 = getSupplementary(c2, c22);
              }
            }
          }
          holds = getFcd16(c2) > 255;
        }
        if (!holds) break;
        q = p;
      }
      return fcdUtf16TextNormalize(fcdUtf16Text, from, q, false);
    }
    prevCc = fcd16 & 255;
    if (p === raw.length || prevCc === 0) {
      limit = p;
      break;
    }
  }
  const lent = new Ref<Pinned<CachedSegments> | null>(fcdUtf16Text.cache);
  const result = segmentCacheSegmentsFor(lent, from, limit);
  fcdUtf16Text.cache = lent.value;
  if (result !== null) {
    const to = new ToPassedForwardOfCachedSegments(result);
    aim<[usize, usize] | null>(to, [from, limit]);
  }
  return { kind: CacheLookupKind.Passed, value: limit };
}

/** Enters the segment that ends at `pos`. */
export function fcdUtf16TextPreviousSegment(fcdUtf16Text: Pinned<FcdUtf16Text>): void {
  const from = fcdUtf16Text.pos;
  const lent = new Ref<Pinned<CachedSegments> | null>(fcdUtf16Text.cache);
  const result = segmentCacheLookup(lent, fcdUtf16Text.normalized, from, true);
  fcdUtf16Text.cache = lent.value;
  const x: CacheLookup = result !== null ? result : fcdUtf16TextCheckBackward(fcdUtf16Text);
  if (x.kind === CacheLookupKind.Passed) {
    const start = x.value;
    fcdUtf16Text.segmentStart = start;
    fcdUtf16Text.start = start;
  } else {
    const start = x.first;
    const limit = x.second;
    fcdUtf16TextEnterNormalized(fcdUtf16Text, start, limit);
    fcdUtf16Text.pos = fcdUtf16Text.limit;
  }
  fcdUtf16Text.check_ = CheckDirection.InSegment as CheckDirection;
}

export function fcdUtf16TextCheckBackward(fcdUtf16Text: Pinned<FcdUtf16Text>): CacheLookup {
  const raw: Lasting<u16[]> = fcdUtf16Text.raw;
  const from = fcdUtf16Text.pos;
  let p: usize = from;
  let nextCc: u8 = 0 as u8;
  let start: usize;
  for (;;) {
    let q: usize = p;
    p = Math.max(p - 1, 0);
    const at = p;
    let c: u32 = at < raw.length ? raw[at] : 0;
    if ((c & 0xfffffc00) >>> 0 === 56320) {
      const at6 = wrappingSub(p, 1);
      if (at6 < raw.length) {
        const c2 = raw[at6];
        if ((c2 & 0xfffffc00) >>> 0 === 55296) {
          p--;
          c = getSupplementary(c2, c);
        }
      }
    }
    let fcd16: u16 = getFcd16(c);
    const trailCc = fcd16 & 255;
    if (trailCc === 0 && q !== from) {
      start = q;
      break;
    }
    if ((nextCc !== 0 && trailCc > nextCc) || fcd16 === 33154 || fcd16 === 33156) {
      q = p;
      while (fcd16 > 255 && p !== 0) {
        p = Math.max(p - 1, 0);
        const at6 = p;
        let c2: u32 = at6 < raw.length ? raw[at6] : 0;
        if ((c2 & 0xfffffc00) >>> 0 === 56320) {
          const at7 = wrappingSub(p, 1);
          if (at7 < raw.length) {
            const c22 = raw[at7];
            if ((c22 & 0xfffffc00) >>> 0 === 55296) {
              p--;
              c2 = getSupplementary(c22, c2);
            }
          }
        }
        fcd16 = getFcd16(c2);
        if (fcd16 !== 0) q = p;
      }
      return fcdUtf16TextNormalize(fcdUtf16Text, q, from, true);
    }
    nextCc = fcd16 >> 8;
    if (p === 0 || nextCc === 0) {
      start = p;
      break;
    }
  }
  const lent = new Ref<Pinned<CachedSegments> | null>(fcdUtf16Text.cache);
  const result = segmentCacheSegmentsFor(lent, from, start);
  fcdUtf16Text.cache = lent.value;
  if (result !== null) {
    const to = new ToPassedBackwardOfCachedSegments(result);
    aim<[usize, usize] | null>(to, [from, start]);
  }
  return { kind: CacheLookupKind.Passed, value: start };
}

export function fcdUtf16TextNormalize(fcdUtf16Text: Pinned<FcdUtf16Text>, start: usize, limit: usize, isBackward: boolean): CacheLookup {
  const units = limit - start;
  const segments = fcdUtf16Text.cache;
  if (segments !== null) {
    const old = segments.current;
    segments.current = null as Decomposed | null;
    if (old !== null) {
      let result: true | null;
      try {
        segments.previousNormalized.resize(units, 0);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = null;
      }
      if (result !== null) {
        const old2 = pinned(fcdUtf16Text.normalized.moved());
        fcdUtf16Text.normalized.become(segments.previousNormalized.moved());
        segments.previousNormalized.become(old2);
        segments.previous = old as Decomposed | null;
      }
    }
  }
  let x: Lasting<u16[]>;
  if (start <= limit && limit <= fcdUtf16Text.raw.length) {
    const value: Lasting<u16[]> = subarray(fcdUtf16Text.raw, start, limit);
    x = value;
  } else {
    x = [];
  }
  const segment: Lasting<u16[]> = x;
  if (fcdUtf16Text.normalized.capacity() === 0) {
    const normalized = pinned(new WritableAlias(fcdUtf16Text.short, Math.min(0, 27), new Vec<u16>(), SinkState.Buffer));
    writableAliasTruncate(normalized, 0);
    const impl_ = GET_NFD_INSTANCE_INSTANCE.impl_;
    normalizer2ImplWithBuffer_UnitWritableAliasFn(impl_, normalized, segment.length, (buffer: Pinned<ReorderingBuffer>): void => {
      const x2 = GET_NFD_INSTANCE_INSTANCE.mode;
      if (x2 === UNormalization2Mode.Compose) {
        normalizer2ImplCompose(impl_, segment, 0, true, buffer);
        return;
      }
      normalizer2ImplDecompose(impl_, segment, 0, buffer);
    });
    fcdUtf16Text.shortLength = normalized.len;
    fcdUtf16Text.normalized.become(normalized.state !== SinkState.Buffer ? normalized.heap : pinned(new Vec<u16>()));
  } else {
    fcdUtf16Text.normalized.truncate(0);
    const impl_ = GET_NFD_INSTANCE_INSTANCE.impl_;
    normalizer2ImplWithBuffer_UnitVecU16Fn(impl_, fcdUtf16Text.normalized, segment.length, (buffer: Pinned<ReorderingBuffer>): void => {
      const x2 = GET_NFD_INSTANCE_INSTANCE.mode as UNormalization2Mode;
      if (x2 === UNormalization2Mode.Compose) {
        normalizer2ImplCompose(impl_, segment, 0, true, buffer);
        return;
      }
      normalizer2ImplDecompose(impl_, segment, 0, buffer);
    });
  }
  const lent = new Ref<Pinned<CachedSegments> | null>(fcdUtf16Text.cache);
  const result = segmentCacheSegmentsFor(lent, start, limit);
  fcdUtf16Text.cache = lent.value;
  if (result !== null) result.current = new Decomposed(isBackward, start, limit);
  return { kind: CacheLookupKind.Decomposed, first: start, second: limit };
}

/** Switches to `normalized`, which holds the input range `from..to`. */
export function fcdUtf16TextEnterNormalized(fcdUtf16Text: Pinned<FcdUtf16Text>, from: usize, to: usize): void {
  "use inline";
  fcdUtf16Text.segmentStart = from;
  fcdUtf16Text.segmentLimit = to;
  const next = fcdUtf16TextNormalized(fcdUtf16Text).length;
  fcdUtf16Text.start = 0;
  fcdUtf16Text.limit = next;
  fcdUtf16Text.inNormalized = true as boolean;
}

export function fcdUtf16TextHasTcccBefore(fcdUtf16Text: Pinned<FcdUtf16Text>, index: usize): boolean {
  let x: Lasting<u16[]>;
  if (index <= fcdUtf16Text.raw.length) {
    const value: Lasting<u16[]> = subarray(fcdUtf16Text.raw, 0, index);
    x = value;
  } else {
    x = [];
  }
  if (x.length >= 2) {
    const lead = x[x.length - 2];
    const trail = x[x.length - 1];
    if ((trail & 0xfffffc00) >>> 0 === 56320 && (lead & 0xfffffc00) >>> 0 === 55296) {
      let holds: boolean = lead >= 192;
      if (holds) {
        const at = lead >>> 5;
        let holds2: boolean;
        if (at < 2048) {
          const at6 = TCCC_INDEX_AT_HAND[at];
          let x2: u32;
          if (at6 < 123) {
            const value = TCCC_BITS_AT_HAND[at6];
            x2 = value;
          } else {
            x2 = 0;
          }
          holds2 = (x2 & (1 << (lead & 31))) !== 0;
        } else {
          holds2 = false;
        }
        holds = holds2;
      }
      return holds;
    }
  }
  if (x.length >= 1) {
    const unit = x[x.length - 1];
    let holds: boolean = unit >= 192;
    if (holds) {
      const at = unit >>> 5;
      let holds2: boolean;
      if (at < 2048) {
        const at6 = TCCC_INDEX_AT_HAND[at];
        let x2: u32;
        if (at6 < 123) {
          const value = TCCC_BITS_AT_HAND[at6];
          x2 = value;
        } else {
          x2 = 0;
        }
        holds2 = (x2 & (1 << (unit & 31))) !== 0;
      } else {
        holds2 = false;
      }
      holds = holds2;
    }
    return holds;
  }
  return false;
}

/** Returns whether there may be no FCD boundary after `c`, the input unit at `pos`. */
export function fcdUtf16TextMayFailFcdAfter(fcdUtf16Text: Pinned<FcdUtf16Text>, c: u16): boolean {
  "use inline";
  let holds: boolean = c >= 192;
  if (holds) {
    const at = c >>> 5;
    let holds2: boolean;
    if (at < 2048) {
      const at6 = TCCC_INDEX_AT_HAND[at];
      let x: u32;
      if (at6 < 123) {
        const value = TCCC_BITS_AT_HAND[at6];
        x = value;
      } else {
        x = 0;
      }
      holds2 = (x & (1 << (c & 31))) !== 0;
    } else {
      holds2 = false;
    }
    holds = holds2;
  }
  let holds2: boolean = holds;
  if (holds2) {
    let holds3: boolean = (c & 0x1fff01) === 3841;
    if (!holds3) {
      const at = fcdUtf16Text.pos + 1;
      let holds4: boolean;
      if (at < fcdUtf16Text.raw.length) {
        const c2 = fcdUtf16Text.raw[at];
        let holds5: boolean = c2 >= 0x300;
        if (holds5) {
          const at6 = c2 >>> 5;
          let holds6: boolean;
          if (at6 < 2048) {
            const at7 = LCCC_INDEX_AT_HAND[at6];
            let x: u32;
            if (at7 < 73) {
              const value = LCCC_BITS_AT_HAND[at7];
              x = value;
            } else {
              x = 0;
            }
            holds6 = (x & (1 << (c2 & 31))) !== 0;
          } else {
            holds6 = false;
          }
          holds5 = holds6;
        }
        holds4 = holds5;
      } else {
        holds4 = false;
      }
      holds3 = holds4;
    }
    holds2 = holds3;
  }
  return holds2;
}

export function fcdUtf16TextNextUnit(fcdUtf16Text: Pinned<FcdUtf16Text>): u16 | null {
  "use inline";
  for (;;) {
    if (fcdUtf16Text.check_ === CheckDirection.Forward) {
      const at = fcdUtf16Text.pos;
      if (!(at < fcdUtf16Text.raw.length)) return null;
      const c = fcdUtf16Text.raw[at];
      if (!fcdUtf16TextMayFailFcdAfter(fcdUtf16Text, c)) {
        fcdUtf16Text.pos++;
        return c;
      }
      fcdUtf16TextNextSegment(fcdUtf16Text);
    } else if ((fcdUtf16Text.check_ as CheckDirection) === CheckDirection.Backward || fcdUtf16Text.pos === fcdUtf16Text.limit) {
      fcdUtf16TextSwitchToForward(fcdUtf16Text);
      continue;
    }
    fcdUtf16Text.pos++;
    return fcdUtf16TextUnit(fcdUtf16Text, fcdUtf16Text.pos - 1);
  }
}

export function fcdUtf16TextPreviousUnit(fcdUtf16Text: Pinned<FcdUtf16Text>): u16 | null {
  for (;;) {
    if (fcdUtf16Text.check_ === CheckDirection.Backward) {
      let x: Lasting<u16[]>;
      if (fcdUtf16Text.pos <= fcdUtf16Text.raw.length) {
        const value: Lasting<u16[]> = subarray(fcdUtf16Text.raw, 0, fcdUtf16Text.pos);
        x = value;
      } else {
        x = [];
      }
      if (!(x.length > 0)) return null;
      const c = x[x.length - 1];
      let holds: boolean = c >= 0x300;
      if (holds) {
        const at = c >>> 5;
        let holds2: boolean;
        if (at < 2048) {
          const at6 = LCCC_INDEX_AT_HAND[at];
          let x2: u32;
          if (at6 < 73) {
            const value = LCCC_BITS_AT_HAND[at6];
            x2 = value;
          } else {
            x2 = 0;
          }
          holds2 = (x2 & (1 << (c & 31))) !== 0;
        } else {
          holds2 = false;
        }
        holds = holds2;
      }
      if (!holds || !((c & 0x1fff01) === 3841 || fcdUtf16TextHasTcccBefore(fcdUtf16Text, fcdUtf16Text.pos - 1))) {
        fcdUtf16Text.pos--;
        return c;
      }
      fcdUtf16TextPreviousSegment(fcdUtf16Text);
    } else if ((fcdUtf16Text.check_ as CheckDirection) === CheckDirection.Forward || fcdUtf16Text.pos === fcdUtf16Text.start) {
      fcdUtf16TextSwitchToBackward(fcdUtf16Text);
      continue;
    }
    fcdUtf16Text.pos--;
    return fcdUtf16TextUnit(fcdUtf16Text, fcdUtf16Text.pos);
  }
}

export function fcdUtf16TextNextCe32(fcdUtf16Text: Pinned<FcdUtf16Text>, data: Pinned<CollationData>): [u32, u32] | null {
  "use inline";
  const x: u16 | null = fcdUtf16TextNextUnit(fcdUtf16Text);
  let x2: [u32, u32] | null;
  if (x !== null) {
    const to = Math.trunc(data.trie.data32.length / 4);
    const at = uTrie2IndexRaw(data.trie, 0, x);
    let x3: u32;
    if (at < to) {
      const bytes = cut(data.trie.data32, at * 4, at * 4 + 4);
      x3 = load32(bytes, 0);
    } else {
      x3 = 0;
    }
    x2 = [x, x3];
  } else {
    x2 = null;
  }
  return x2;
}

export function fcdUtf16TextNextTrailSurrogate(fcdUtf16Text: Pinned<FcdUtf16Text>): u32 | null {
  let x: u32 | null;
  if (fcdUtf16Text.pos !== fcdUtf16Text.limit) {
    const result = fcdUtf16TextUnit(fcdUtf16Text, fcdUtf16Text.pos);
    x = result;
  } else {
    x = null;
  }
  const trail: u32 | null = x !== null && (x & 0xfffffc00) >>> 0 === 56320 ? x : null;
  fcdUtf16Text.pos += bitOf(trail !== null);
  return trail;
}

export function fcdUtf16TextNext(fcdUtf16Text: Pinned<FcdUtf16Text>): u32 | null {
  const x: u16 | null = fcdUtf16TextNextUnit(fcdUtf16Text);
  if (x === null) return null;
  const trail: u32 | null = (x & 0xfffffc00) >>> 0 === 55296 ? fcdUtf16TextNextTrailSurrogate(fcdUtf16Text) : null;
  return trail !== null ? getSupplementary(x, trail) : x;
}

export function fcdUtf16TextPrevious(fcdUtf16Text: Pinned<FcdUtf16Text>): u32 | null {
  const x: u16 | null = fcdUtf16TextPreviousUnit(fcdUtf16Text);
  if (x === null) return null;
  if ((x & 0xfffffc00) >>> 0 === 56320 && fcdUtf16Text.pos !== fcdUtf16Text.start) {
    const lead = fcdUtf16TextUnit(fcdUtf16Text, fcdUtf16Text.pos - 1);
    if ((lead & 0xfffffc00) >>> 0 === 55296) {
      fcdUtf16Text.pos--;
      return getSupplementary(lead, x);
    }
  }
  return x;
}

export function fcdUtf16TextPosition(fcdUtf16Text: Pinned<FcdUtf16Text>): [[usize, usize], usize] {
  "use inline";
  if (fcdUtf16Text.inNormalized) return [[fcdUtf16Text.segmentStart, fcdUtf16Text.segmentLimit], fcdUtf16Text.pos];
  return [INPUT_BUFFER, fcdUtf16Text.pos];
}
