// Made by tools/from-rust/bun.sh.
import { ch, load16, subarray, u64, wrapU64 } from "dough";
import { Ref } from "../rust/core.ts";
import { isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, encodeUtf16 } from "../rust/buf.ts";
import { Vec, isSameList, pinned, roomy, vecCopied } from "../rust/vec.ts";
import { saturatingAddUsize } from "../rust/formatting.ts";
import { DTITVFMT_QUOTE } from "./constants.ts";
import { SUPPRESS_DAY_PERIOD_A, SUPPRESS_DAY_PERIOD_SPACE } from "./constants-2.ts";
import { UDATPG_MATCH_NO_OPTIONS, U_GC_Z_MASK, U_ILLEGAL_ARGUMENT_ERROR } from "./constants-3.ts";
import { BestPatterns } from "./records.ts";
import { DtptngenFields } from "./records-3.ts";
import { IntervalPatternKind } from "./records-4.ts";
import type { IntervalPattern } from "./records-4.ts";
import { LocidFields, LocidStorageKind, MapEntryVecU8ResultArcVecU16UErrorCodeKind } from "./records-5.ts";
import type { MapEntryVecU8ResultArcVecU16UErrorCode } from "./records-5.ts";
import { MapOccupiedEntryVecU8ResultArcVecU16UErrorCode, MapVacantEntryVecU8ResultArcVecU16UErrorCode } from "./records-6.ts";
import { PatternItems } from "./records-8.ts";
import { SkeletonParts, SmpdtfmtPatternItemKind } from "./records-9.ts";
import type { SmpdtfmtPatternItem } from "./records-9.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_0 } from "./literals.ts";
import { SUPPRESS_DAY_PERIOD_TABLE } from "./tables-2.ts";
import { GET_PATTERNS, PROPS_TRIE } from "./tables-6.ts";
import { placesAdd, placesClear, placesFind_Fn } from "./model-entry.ts";
import { fieldWidthsOf } from "./icu-i18n-dtitvinf.ts";
import { localeGetName } from "./icu-common-locid.ts";
import { patternItemsNext } from "./icu-i18n-smpdtfmt.ts";
import { ucharGet16 } from "./icu-common-uchar.ts";
import { trySplice_U16 } from "./icu-common-memory.ts";
import { dtptngenFieldsGetBestPattern, getSkeleton } from "./icu-i18n-dtptngen.ts";
import { newDateTimePatternGenerator } from "./icu-i18n-dtptngen-3.ts";
import { replaceOutsideQuotes } from "./model-bun-icu-i18n.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

export function bestPatternsGet(bestPatterns: Pinned<BestPatterns>, skeleton: Lasting<u16[]>): Vec<u16> {
  const x2 = bestPatterns.locale;
  let x: Pinned<LocidFields>;
  if (x2.kind === LocidStorageKind.Constant) {
    const fields = x2.value;
    x = fields;
  } else {
    const fields = x2.value;
    x = fields;
  }
  if (x.isBogus) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const skeleton2 = pinned(getSkeleton(skeleton));
  const all = localeGetName(bestPatterns.locale);
  const all2: Lasting<u8[]> = [0];
  const all3: Lasting<u16[]> = skeleton2.all();
  const all4 = pinned(new Buf());
  for (const item of all) {
    all4.push(item);
  }
  for (const item of all2) {
    all4.push(item);
  }
  for (const part of all3) {
    const all5: Lasting<u8[]> = [(part >>> 0) & 255, (part >>> 8) & 255];
    for (const item of all5) {
      all4.push(item);
    }
  }
  let state: u32 = 0;
  const all5 = all4.length === 0 ? BYTES_0 : all4.bytes();
  state = Math.imul((state ^ all5.length) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, all5);
  state = lent.value;
  const x3: usize | null = placesFind_Fn(GET_PATTERNS.value.places, u64(state), (i: usize): boolean =>
    isSame(all4.length === 0 ? BYTES_0 : all4.bytes(), GET_PATTERNS.value.keys.room[i].bytes()),
  );
  let x4: Pinned<Vec<u16>>;
  if (x3 !== null) {
    const result = GET_PATTERNS.value.values.room[x3];
    if (result instanceof ThrownUErrorCode) throw result;
    x4 = result;
  } else {
    let result: Pinned<Vec<u16>> | ThrownUErrorCode;
    try {
      let result2: Pinned<DtptngenFields>;
      try {
        if (bestPatterns.generator === null) {
          bestPatterns.generator = null as Pinned<DtptngenFields> | ThrownUErrorCode | null;
          let result3: Pinned<DtptngenFields> | ThrownUErrorCode;
          try {
            result3 = newDateTimePatternGenerator(bestPatterns.locale, true);
          } catch (e) {
            if (!(e instanceof ThrownUErrorCode)) throw e;
            result3 = e;
          }
          bestPatterns.generator = result3;
        }
        const result3 = bestPatterns.generator! as Pinned<DtptngenFields> | ThrownUErrorCode;
        if (result3 instanceof ThrownUErrorCode) throw result3;
        result2 = result3;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        const code = e.error;
        throw new ThrownUErrorCode(code);
      }
      const x5 = pinned(dtptngenFieldsGetBestPattern(result2, skeleton2.all(), UDATPG_MATCH_NO_OPTIONS));
      result = x5;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    if (GET_PATTERNS.value.keys.length >= 1000) {
      placesClear(GET_PATTERNS.value.places);
      GET_PATTERNS.value.keys.length = 0;
      GET_PATTERNS.value.values.length = 0;
    }
    const key = pinned(Buf.of(all4.length === 0 ? BYTES_0 : all4.bytes()));
    let state2: u32 = 0;
    state2 = Math.imul((state2 ^ key.length) >>> 0, 0x1000193) >>> 0;
    const lent2 = new Ref<u32>(state2);
    oneShotHasherWrite(lent2, key.bytes());
    state2 = lent2.value;
    const hash: u64 = u64(state2);
    const at: usize | null = placesFind_Fn(GET_PATTERNS.value.places, hash, (i: usize): boolean =>
      isSame(GET_PATTERNS.value.keys.room[i].bytes(), key.bytes()),
    );
    const x7: MapEntryVecU8ResultArcVecU16UErrorCode =
      at !== null
        ? {
            kind: MapEntryVecU8ResultArcVecU16UErrorCodeKind.Occupied,
            value: new MapOccupiedEntryVecU8ResultArcVecU16UErrorCode(GET_PATTERNS, at),
          }
        : {
            kind: MapEntryVecU8ResultArcVecU16UErrorCodeKind.Vacant,
            value: new MapVacantEntryVecU8ResultArcVecU16UErrorCode(GET_PATTERNS, hash, key),
          };
    let x6: Pinned<Vec<u16>> | ThrownUErrorCode | null;
    if (x7.kind === MapEntryVecU8ResultArcVecU16UErrorCodeKind.Occupied) {
      const it = x7.value;
      let result2: Pinned<Vec<u16>> | ThrownUErrorCode;
      try {
        const to = it.map;
        const at6 = it.at;
        const old = to.value.values.room[at6];
        to.value.values.room[at6] = result;
        result2 = old;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result2 = e;
      }
      x6 = result2;
    } else {
      const it = x7.value;
      const to = it.map;
      const hash2: u64 = it.hash;
      to.value.keys.push(it.key);
      to.value.values.push(result);
      placesAdd(to.value.places, hash2);
      x6 = null;
    }
    if (result instanceof ThrownUErrorCode) throw result;
    x4 = result;
  }
  return vecCopied<u16>(x4.all());
}

export function skeletonPartsDefault(): SkeletonParts {
  "use inline";
  return new SkeletonParts(pinned(new Vec<u16>()), pinned(new Vec<u16>()), pinned(new Vec<u16>()), pinned(new Vec<u16>()));
}

/** Drops `O`, `X` and `x`. ICU4C: dtitvfmt.cpp, DateIntervalFormat::getDateTimeSkeleton */
export function skeletonPartsOf(skeleton: Lasting<u16[]>): SkeletonParts {
  const parts = skeletonPartsDefault();
  let hour: u16 | null = null as u16 | null;
  for (const letter of skeleton) {
    const x = letter <= 255 ? letter : 0;
    switch (x) {
      case ch("E"):
      case ch("d"):
      case ch("M"):
      case ch("y"): {
        parts.date.push(letter);
        break;
      }
      case ch("G"):
      case ch("Y"):
      case ch("u"):
      case ch("Q"):
      case ch("q"):
      case ch("L"):
      case ch("l"):
      case ch("W"):
      case ch("w"):
      case ch("D"):
      case ch("F"):
      case ch("g"):
      case ch("e"):
      case ch("c"):
      case ch("U"):
      case ch("r"): {
        parts.normalizedDate.push(letter);
        parts.date.push(letter);
        break;
      }
      case ch("h"):
      case ch("H"):
      case ch("k"):
      case ch("K"): {
        parts.time.push(letter);
        if (hour === null) hour = letter;
        break;
      }
      case ch("m"):
      case ch("z"):
      case ch("v"): {
        parts.time.push(letter);
        break;
      }
      case ch("a"):
      case ch("V"):
      case ch("Z"):
      case ch("j"):
      case ch("s"):
      case ch("S"):
      case ch("A"):
      case ch("b"):
      case ch("B"): {
        parts.time.push(letter);
        parts.normalizedTime.push(letter);
        break;
      }
    }
  }
  const widths: Lasting<u32[]> = fieldWidthsOf(parts.date.all());
  const at = ("yMEd".charCodeAt(0) - ch("A")) & 255;
  let x: u32;
  if (at < 58) {
    const value = widths[at];
    x = value;
  } else {
    x = 0;
  }
  const at6 = ("yMEd".charCodeAt(1) - ch("A")) & 255;
  let x2: u32;
  if (at6 < 58) {
    const value = widths[at6];
    x2 = value;
  } else {
    x2 = 0;
  }
  const at7 = ("yMEd".charCodeAt(2) - ch("A")) & 255;
  let x3: u32;
  if (at7 < 58) {
    const value = widths[at7];
    x3 = value;
  } else {
    x3 = 0;
  }
  const at8 = ("yMEd".charCodeAt(3) - ch("A")) & 255;
  let x4: u32;
  if (at8 < 58) {
    const value = widths[at8];
    x4 = value;
  } else {
    x4 = 0;
  }
  const all: Lasting<[u8, u32][]> = [
    [ch("y"), x],
    [ch("M"), Math.min(x2, x2 < 3 ? 1 : 5)],
    [ch("E"), Math.min(x3, x3 <= 3 ? 1 : 5)],
    [ch("d"), Math.min(x4, 1)],
  ];
  for (const item of all) {
    const letter = item[0];
    const width = item[1];
    for (let i = 0; i < width; i++) {
      parts.normalizedDate.push(letter);
    }
  }
  const x5: u16 | null = hour;
  if (x5 !== null) parts.normalizedTime.push(x5);
  const all2: Lasting<u16[]> = ["mzv".charCodeAt(0), "mzv".charCodeAt(1), "mzv".charCodeAt(2)];
  for (const item of all2) {
    if (!parts.time.all().includes(item)) continue;
    parts.normalizedTime.push(item);
  }
  return parts;
}

export function intervalPatternDefault(): IntervalPattern {
  "use inline";
  return { kind: IntervalPatternKind.None };
}

export function intervalPatternParts(pattern: Pinned<Vec<u16>>, laterDateFirst: boolean): IntervalPattern {
  const prefixes: [[string, boolean], [string, boolean]] = [
    ["latestFirst:", true],
    ["earliestFirst:", false],
  ];
  const all: Lasting<[string, boolean][]> = [prefixes[0], prefixes[1]];
  let found: [string, boolean] | null = null;
  for (const item of all) {
    const prefix = item[0];
    const all2: Lasting<u16[]> = pattern.all();
    let rest: Lasting<u16[]> = all2;
    const all3: Lasting<u16[]> = encodeUtf16(prefix);
    let found2: boolean = true;
    for (const item2 of all3) {
      const left: Lasting<u16[]> = rest;
      if (left.length > 0) rest = subarray(left, 1);
      if (!(left.length > 0 && left[0] === item2)) {
        found2 = false;
        break;
      }
    }
    if (found2) {
      found = item;
      break;
    }
  }
  const result: [string, boolean] | null = found;
  if (result !== null) {
    const prefix = result[0];
    const order = result[1];
    const all2: Lasting<u16[]> = [];
    let result2: true | ThrownUErrorCode;
    try {
      trySplice_U16(pattern, 0, saturatingAddUsize(0, prefix.length), all2);
      result2 = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    laterDateFirst = order;
  }
  if (pattern.length === 0) {
    return { kind: IntervalPatternKind.None };
  }
  const split = splitPatternInto2Part(pattern.all());
  const laterDateFirst2 = laterDateFirst;
  return { kind: IntervalPatternKind.Parts, pattern, split, laterDateFirst: laterDateFirst2 };
}

/** Returns the length of the first part. `L` counts as `M` unless the second part then repeats a field. */
export function splitPatternInto2Part(pattern: Lasting<u16[]>): usize {
  const split = firstRepeatedField(pattern, ch("M"));
  let x: Lasting<u16[]>;
  if (split <= pattern.length) {
    const value: Lasting<u16[]> = subarray(pattern, split);
    x = value;
  } else {
    x = [];
  }
  const second: Lasting<u16[]> = x;
  if (firstRepeatedField(second, ch("M")) === second.length) return split;
  return firstRepeatedField(pattern, ch("L"));
}

/** Returns the start of the first field whose letter is repeated, or `pattern.len()`. `L` counts as `month`. */
export function firstRepeatedField(pattern: Lasting<u16[]>, month: u8): usize {
  let seen: u64 = 0n;
  const items = pinned(new PatternItems(pattern, false));
  const next = (): [u8, usize, usize] | null => {
    for (;;) {
      const x: SmpdtfmtPatternItem | null = patternItemsNext(items);
      if (x === null) return null;
      if (x.kind === SmpdtfmtPatternItemKind.Field) {
        const letter = x.first;
        const count = x.second;
        return [letter, count, pattern.length - items.rest.length];
      }
    }
  };
  for (;;) {
    const i = next();
    if (i === null) break;
    const letter = i[0];
    const count = i[1];
    const end = i[2];
    const bit: u64 = wrapU64(1n << u64((letter === ch("L") ? month : letter) & 63));
    if ((seen & bit) !== 0n) return end - count;
    seen |= bit;
  }
  return pattern.length;
}

/** `shorter` is not longer than `from`. */
export function shortenOutsideQuotes(pattern: Pinned<Vec<u16>>, from: Lasting<u16[]>, shorter: Lasting<u16[]>): void {
  let i: usize = 0 as usize;
  let inQuote: boolean = false as boolean;
  for (;;) {
    const at = i;
    if (!(at < pattern.length)) break;
    const unit = pattern.room[at];
    let holds: boolean = !inQuote;
    if (holds) {
      let x: Lasting<u16[]>;
      if (i <= pattern.length) {
        const value: Lasting<u16[]> = subarray(pattern.room, i, pattern.length);
        x = value;
      } else {
        x = [];
      }
      holds = x.length >= from.length && isSameList<u16>(subarray(x, 0, from.length), from, (x, y) => x === y);
    }
    if (holds) {
      const start = i;
      let result: true | ThrownUErrorCode;
      try {
        trySplice_U16(pattern, start, saturatingAddUsize(start, from.length), shorter);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      i += shorter.length;
    } else {
      inQuote = inQuote !== (unit === DTITVFMT_QUOTE);
      i++;
    }
  }
}

/** Removes `a`, the spaces beside it, and white space at both ends. */
export function suppressDayPeriod(pattern: Pinned<Vec<u16>>): void {
  "use cold";
  const all: Lasting<Lasting<u16[]>[]> = [
    [160, SUPPRESS_DAY_PERIOD_A],
    [8239, SUPPRESS_DAY_PERIOD_A],
    [SUPPRESS_DAY_PERIOD_A, 160],
    [SUPPRESS_DAY_PERIOD_A, 8239],
    [SUPPRESS_DAY_PERIOD_A],
  ];
  for (const dayPeriod of all) {
    shortenOutsideQuotes(pattern, dayPeriod, []);
  }
  shortenOutsideQuotes(pattern, SUPPRESS_DAY_PERIOD_TABLE, [SUPPRESS_DAY_PERIOD_SPACE]);
  const isSpace2 = (unit: u16): boolean => {
    let x: boolean;
    if (unit <= 160) {
      switch (unit) {
        case 9:
        case 10:
        case 11:
        case 12:
        case 13:
        case 28:
        case 29:
        case 30:
        case 31:
        case 32: {
          x = true;
          break;
        }
        default: {
          x = false;
        }
      }
    } else if (unit === 8199 || unit === 8239) {
      x = false;
    } else {
      x = ((1 << (ucharGet16(PROPS_TRIE, unit) & 31)) & U_GC_Z_MASK) !== 0;
    }
    const x2: boolean = x;
    return x2;
  };
  while ((pattern.length > 0 && isSpace2(pattern.room[pattern.length - 1]) ? (() => pattern.pop())() : null) !== null) {}
  const all2: Lasting<u16[]> = pattern.all();
  let count = 0;
  for (const item of all2) {
    if (!isSpace2(item)) break;
    count++;
  }
  const leading: usize = (
    count <= pattern.length ? [subarray(pattern.room, 0, count), subarray(pattern.room, count, pattern.length)] : [[], []]
  )[0].length;
  const all3: Lasting<u16[]> = [];
  let result: true | ThrownUErrorCode;
  try {
    trySplice_U16(pattern, 0, saturatingAddUsize(0, leading), all3);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
}

/** Adapts a pattern for `best_skeleton` to `skeleton`: restores z, K, k and b, and widens fields. */
export function adjustFieldWidth(
  skeleton: Lasting<u16[]>,
  bestSkeleton: Lasting<u16[]>,
  pattern: Bytes,
  suppressesDayPeriod: boolean,
): Vec<u16> {
  const to = Math.trunc(pattern.length / 2);
  const all = pinned(new Vec<u16>());
  all.reserve(0 + to);
  for (let i = 0; i < to; i++) {
    all.push(load16(pattern, i * 2));
  }
  if (suppressesDayPeriod) suppressDayPeriod(all);
  const widths: Lasting<u32[]> = fieldWidthsOf(skeleton);
  const bestWidths: Lasting<u32[]> = fieldWidthsOf(bestSkeleton);
  const all2: Lasting<[u8, u8][]> = [
    [ch("z"), ch("v")],
    [ch("K"), ch("h")],
    [ch("k"), ch("H")],
    [ch("b"), ch("a")],
  ];
  for (const item of all2) {
    const letter = item[0];
    const substitute = item[1];
    const at = (letter - ch("A")) & 255;
    let x: u32;
    if (at < 58) {
      const value = widths[at];
      x = value;
    } else {
      x = 0;
    }
    if (x > 0) replaceOutsideQuotes(all.all(), substitute, letter);
  }
  const at = (ch("a") - ch("A")) & 255;
  if (at < 58) bestWidths[at] = 1;
  const at6 = (ch("b") - ch("A")) & 255;
  if (at6 < 58) bestWidths[at6] = 1;
  const adjusted = pinned(roomy<u16>(all.length));
  let copied: usize = 0 as usize;
  const items = pinned(new PatternItems(all.all(), false));
  const next = (): [u8, usize, usize] | null => {
    for (;;) {
      const x: SmpdtfmtPatternItem | null = patternItemsNext(items);
      if (x === null) return null;
      if (x.kind === SmpdtfmtPatternItemKind.Field) {
        const letter = x.first;
        const count = x.second;
        return [letter, count, all.length - items.rest.length];
      }
    }
  };
  for (;;) {
    const i = next();
    if (i === null) break;
    const letter = i[0];
    const count = i[1];
    const end = i[2];
    const at7 = ((letter === ch("L") ? ch("M") : letter) - ch("A")) & 255;
    let x: u32;
    if (at7 < 58) {
      const value = widths[at7];
      x = value;
    } else {
      x = 0;
    }
    const at8 = ((letter === ch("L") ? ch("M") : letter) - ch("A")) & 255;
    let x2: u32;
    if (at8 < 58) {
      const value = bestWidths[at8];
      x2 = value;
    } else {
      x2 = 0;
    }
    if (x2 === count && x > x2) {
      let x3: Lasting<u16[]>;
      if (copied <= end && end <= all.length) {
        const value: Lasting<u16[]> = subarray(all.room, copied, end);
        x3 = value;
      } else {
        x3 = [];
      }
      adjusted.add(x3);
      const count2 = (x - x2) >>> 0;
      for (let i2 = 0; i2 < count2; i2++) {
        adjusted.push(letter);
      }
      copied = end;
    }
  }
  let x: Lasting<u16[]>;
  if (copied <= all.length) {
    const value: Lasting<u16[]> = subarray(all.room, copied, all.length);
    x = value;
  } else {
    x = [];
  }
  adjusted.add(x);
  return adjusted.moved();
}
