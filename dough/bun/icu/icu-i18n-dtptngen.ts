// Made by tools/from-rust/bun.sh.
import { bitOf, ch, subarray } from "dough";
import { positionFrom } from "../rust/lists.ts";
import { isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { ctz32 } from "../rust/numbers.ts";
import { Vec, isSameList, pinned, roomy } from "../rust/vec.ts";
import { absDiff, popcount32, usizeOfInt } from "../rust/integers.ts";
import { CAP_C, CAP_J, DTPTNGEN_DATE_FIELDS, DTPTNGEN_QUOTE, LOW_J, MAX_DISTANCE } from "./constants.ts";
import { MISSING_FIELD } from "./constants-2.ts";
import { USUAL_JOINED_LENGTH, U_ILLEGAL_CHARACTER, U_INVALID_FORMAT_ERROR, U_UNSUPPORTED_ERROR } from "./constants-3.ts";
import { DynTextBuf } from "./abstract.ts";
import { DtptngenEntry, DtptngenField, DtptngenFields, DtptngenMatchKind, FieldType } from "./records-3.ts";
import { HourFormat } from "./records-4.ts";
import { PatternMap, Request } from "./records-8.ts";
import { SimpleFormatter, Skeleton } from "./records-9.ts";
import { Tokens } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { FIELD_TYPES_AT_HAND } from "./tables-2.ts";
import { DEFAULTS } from "./tables-6.ts";
import { VecU16AsTextBuf } from "./behind-2.ts";
import { formatParts, simpleFormatterApplyPatternMinMaxArguments } from "./icu-common-simpleformatter.ts";
import { dtptngenFieldsAdjustFieldTypes_False, dtptngenFieldsGetBestAppending } from "./icu-i18n-dtptngen-2.ts";

export function fieldTypeOf(letter: u16, length: usize): FieldType | null {
  const at = (letter - 65) & 0xffff;
  if (!(at < 58)) return null;
  const all: Lasting<(FieldType | null)[]> = FIELD_TYPES_AT_HAND[at];
  const at6 = Math.min(Math.max(length, 1), 6) - 1;
  let x: FieldType | null;
  if (at6 < 6) {
    const value = all[at6];
    x = value;
  } else {
    x = null;
  }
  return x;
}

export function tokensNext(tokens: Pinned<Tokens>): [u16, Lasting<u16[]>] | null {
  if (!(tokens.value.length > 0)) return null;
  const first = tokens.value[0];
  let length: usize;
  if (first === DTPTNGEN_QUOTE) {
    length = literalLength(tokens.value);
  } else {
    const all: Lasting<u16[]> = tokens.value;
    length = positionFrom(0, all.length, i => all[i] !== first) ?? tokens.value.length;
  }
  let x: Lasting<u16[]>;
  if (length <= tokens.value.length) {
    const value: Lasting<u16[]> = subarray(tokens.value, 0, length);
    x = value;
  } else {
    x = [];
  }
  const token: Lasting<u16[]> = x;
  let x2: Lasting<u16[]>;
  if (length <= tokens.value.length) {
    const value: Lasting<u16[]> = subarray(tokens.value, length);
    x2 = value;
  } else {
    x2 = [];
  }
  tokens.value = x2;
  return [first, token];
}

/** Returns the length of the quoted literal at the start of `text`, including its quotes and escaped quotes. */
export function literalLength(text: Lasting<u16[]>): usize {
  let rest: Lasting<u16[]> = text;
  while (rest.length >= 1 && rest[0] === DTPTNGEN_QUOTE) {
    const after: Lasting<u16[]> = subarray(rest, 1);
    const x: usize | null = positionFrom(0, after.length, i => after[i] === DTPTNGEN_QUOTE);
    let x2: Lasting<u16[]>;
    if (x !== null) {
      const from = x + 1;
      let x3: Lasting<u16[]>;
      if (from <= after.length) {
        const value: Lasting<u16[]> = subarray(after, from);
        x3 = value;
      } else {
        x3 = [];
      }
      x2 = x3;
    } else {
      x2 = [];
    }
    rest = x2;
  }
  return text.length - rest.length;
}

export function skeletonDefault(): Skeleton {
  "use inline";
  return new Skeleton(
    new Uint8Array(16),
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    0,
    false,
  );
}

/** Adds or removes the fields that depend on others, after the last `set`. */
export function skeletonComplete(skeleton: Pinned<Skeleton>): void {
  let x: i16;
  if (DtptngenField.Minute < 16) {
    const value = skeleton.lengths[DtptngenField.Minute];
    x = value;
  } else {
    x = 0;
  }
  let holds: boolean = x !== 0;
  if (holds) {
    let x2: i16;
    if (DtptngenField.FractionalSecond < 16) {
      const value = skeleton.lengths[DtptngenField.FractionalSecond];
      x2 = value;
    } else {
      x2 = 0;
    }
    holds = x2 !== 0;
  }
  let holds2: boolean = holds;
  if (holds2) {
    let x2: i16;
    if (DtptngenField.Second < 16) {
      const value = skeleton.lengths[DtptngenField.Second];
      x2 = value;
    } else {
      x2 = 0;
    }
    holds2 = x2 === 0;
  }
  if (holds2) skeletonSet(skeleton, 115, 1);
  let x2: i16;
  if (DtptngenField.Hour < 16) {
    const value = skeleton.lengths[DtptngenField.Hour];
    x2 = value;
  } else {
    x2 = 0;
  }
  if (x2 !== 0) {
    let x3: u8;
    if (11 < 16) {
      const value = skeleton.letters[11];
      x3 = value;
    } else {
      x3 = 0;
    }
    if (!(x3 === 104 || x3 === 75)) {
      skeletonPopulate(skeleton, 0, new FieldType(DtptngenField.DayPeriod, 0, 0), 0);
      return;
    }
    let x4: i16;
    if (DtptngenField.DayPeriod < 16) {
      const value = skeleton.lengths[DtptngenField.DayPeriod];
      x4 = value;
    } else {
      x4 = 0;
    }
    if (x4 === 0) {
      skeletonSet(skeleton, 97, 1);
      skeleton.addedDefaultDayPeriod = true as boolean;
      return;
    }
    return;
  }
}

/** Ignores units that `DT_TYPES` lacks. */
export function skeletonSet(skeleton: Pinned<Skeleton>, unit: u16, length: usize): void {
  "use inline";
  const fieldType: FieldType | null = fieldTypeOf(unit, length);
  if (fieldType !== null) {
    skeletonPopulate(skeleton, unit & 255, fieldType, length);
    return;
  }
}

export function skeletonPopulate(skeleton: Pinned<Skeleton>, letter: u8, given: FieldType, length: usize): void {
  const field = given.field;
  const minLength = given.minLength;
  const kind = given.kind;
  if (field < 16) skeleton.letters[field] = letter;
  const value = (length << 24) >> 24;
  if (field < 16) skeleton.lengths[field] = value;
  if (field < 16) skeleton.baseLengths[field] = minLength;
  const kind2 = kind > 0 ? ((kind + ((length << 16) >> 16)) << 16) >> 16 : kind;
  if (field < 16) skeleton.kinds[field] = kind2;
  skeleton.fields = (skeleton.fields & (~((1 << field) & 0xffff) & 0xffff)) | ((bitOf(kind2 !== 0) << field) & 0xffff);
}

export function skeletonKey(skeleton: Pinned<Skeleton>, matchKind: DtptngenMatchKind): [Bytes, Lasting<i16[]>] {
  "use inline";
  let numbers: Lasting<i16[]>;
  switch (matchKind) {
    case DtptngenMatchKind.Lengths: {
      numbers = skeleton.lengths;
      break;
    }
    case DtptngenMatchKind.BaseLengths: {
      numbers = skeleton.baseLengths;
      break;
    }
    default: {
      numbers = skeleton.kinds;
      break;
    }
  }
  return [skeleton.letters, numbers];
}

/** A pattern with a two-digit year ("MMM d, ’yy") matches only a request for a two-digit year. */
export function skeletonYearLengthIsCompatible(skeleton: Pinned<Skeleton>, trial: Pinned<Skeleton>): boolean {
  const year = 1;
  let x: i16;
  if (year < 16) {
    const value = skeleton.kinds[year];
    x = value;
  } else {
    x = 0;
  }
  let holds: boolean = x <= 0;
  if (!holds) {
    let x2: i16;
    if (year < 16) {
      const value = trial.kinds[year];
      x2 = value;
    } else {
      x2 = 0;
    }
    holds = x2 <= 0;
  }
  let holds2: boolean = holds;
  if (!holds2) {
    let x2: i16;
    if (year < 16) {
      const value = trial.lengths[year];
      x2 = value;
    } else {
      x2 = 0;
    }
    holds2 = x2 !== 2;
  }
  let holds3: boolean = holds2;
  if (!holds3) {
    let x2: i16;
    if (year < 16) {
      const value = skeleton.lengths[year];
      x2 = value;
    } else {
      x2 = 0;
    }
    holds3 = x2 === 2;
  }
  return holds3;
}

/** Returns `None` if `other` has unwanted fields, or lacks too many for `limit`. `self` has all `wanted` fields. */
export function skeletonDistance(skeleton: Pinned<Skeleton>, other: Pinned<Skeleton>, wanted: u16, limit: u32): u32 | null {
  if ((other.fields & (~wanted & 0xffff)) !== 0) return null;
  let distance: u32 = popcount32(wanted & (~other.fields & 0xffff)) * MISSING_FIELD;
  if (distance > limit) return null;
  let both2: u16 = wanted & other.fields;
  while (both2 !== 0) {
    const field = ctz32(both2 | 65536);
    let x: i16;
    if (field < 16) {
      const value = skeleton.kinds[field];
      x = value;
    } else {
      x = 0;
    }
    let x2: i16;
    if (field < 16) {
      const value = other.kinds[field];
      x2 = value;
    } else {
      x2 = 0;
    }
    distance = (distance + absDiff(x, x2)) >>> 0;
    both2 &= (both2 - 1) & 0xffff;
  }
  return distance;
}

export function getSkeleton(pattern: Lasting<u16[]>): Vec<u16> {
  const skeleton = pinned(skeletonDefault());
  let iterator: Pinned<Tokens> = pinned(new Tokens(pattern));
  for (;;) {
    const next: [u16, Lasting<u16[]>] | null = tokensNext(iterator);
    if (next === null) break;
    const first = next[0];
    const token: Lasting<u16[]> = next[1];
    skeletonSet(skeleton, first, token.length);
  }
  skeletonComplete(skeleton);
  const skeleton2 = pinned(skeleton.copy());
  if (skeleton2.addedDefaultDayPeriod) {
    if (10 < 16) skeleton2.lengths[10] = 0;
  }
  const text = pinned(roomy<u16>(pattern.length));
  const all = skeleton2.letters;
  for (let i = 0; i < 16; i++) {
    const letter = all[i];
    const length = skeleton2.lengths[i];
    if (length > 0) {
      const count = usizeOfInt(length);
      for (let i2 = 0; i2 < count; i2++) {
        text.push(letter);
      }
    }
  }
  return text.moved();
}

export function patternMapFind(
  patternMap: Pinned<PatternMap>,
  skeleton: Pinned<Skeleton>,
  matchKind: DtptngenMatchKind,
): Pinned<DtptngenEntry> | null {
  const key: [Bytes, Lasting<i16[]>] = skeletonKey(skeleton, matchKind);
  const all = skeleton.letters;
  let found: u8 | null = null;
  for (const item of all) {
    if (item !== 0) {
      found = item;
      break;
    }
  }
  const result: u8 | null = found;
  const at = ((result !== null ? result : 0) - 65) & 0xffff;
  if (!(at < 58)) return null;
  const all2: Lasting<Pinned<DtptngenEntry>[]> = patternMap.lists[at].all();
  let found2: Pinned<DtptngenEntry> | null = null;
  for (const item of all2) {
    const pair: [Bytes, Lasting<i16[]>] = skeletonKey(item.skeleton, matchKind);
    if (isSame(pair[0], key[0]) && isSameList<i16>(pair[1], key[1], (x, y) => x === y)) {
      found2 = item;
      break;
    }
  }
  const result2: Pinned<DtptngenEntry> | null = found2;
  return result2;
}

export function patternMapAdd(
  patternMap: Pinned<PatternMap>,
  skeleton: Pinned<Skeleton>,
  pattern: Pinned<Vec<u16>>,
  skeletonWasSpecified: boolean,
): void {
  const all = skeleton.letters;
  let found: u8 | null = null;
  for (const item of all) {
    if (item !== 0) {
      found = item;
      break;
    }
  }
  const result: u8 | null = found;
  const at = ((result !== null ? result : 0) - 65) & 0xffff;
  if (!(at < 58)) throw new ThrownUErrorCode(U_ILLEGAL_CHARACTER);
  const entries = patternMap.lists[at];
  const key: [Bytes, Lasting<i16[]>] = skeletonKey(skeleton, DtptngenMatchKind.Kinds);
  const all2: Lasting<Pinned<DtptngenEntry>[]> = entries.all();
  let found2: Pinned<DtptngenEntry> | null = null;
  for (const item of all2) {
    const pair: [Bytes, Lasting<i16[]>] = skeletonKey(item.skeleton, DtptngenMatchKind.Kinds);
    if (isSame(pair[0], key[0]) && isSameList<i16>(pair[1], key[1], (x, y) => x === y)) {
      found2 = item;
      break;
    }
  }
  const result2: Pinned<DtptngenEntry> | null = found2;
  if (result2 !== null) {
    result2.pattern.become(pattern);
    result2.skeletonWasSpecified = skeletonWasSpecified;
    return;
  }
  entries.push(pinned(new DtptngenEntry(skeleton.copy(), pattern.moved(), skeletonWasSpecified)));
}

/** `request` has all `wanted` fields. Each field has an entry. ICU4C: dtptngen.cpp, DateTimePatternGenerator::getBestRaw */
export function patternMapBestMatch(patternMap: Pinned<PatternMap>, request: Pinned<Skeleton>, wanted: u16): Pinned<DtptngenEntry> | null {
  let best: Pinned<DtptngenEntry> | null = null as Pinned<DtptngenEntry> | null;
  let bestDistance: u32 = MAX_DISTANCE as u32;
  let bestMissing: u16 = 0 as u16;
  const all: Lasting<Pinned<Vec<Pinned<DtptngenEntry>>>[]> = patternMap.lists;
  outer: for (const part of all) {
    const all2: Lasting<Pinned<DtptngenEntry>[]> = part.all();
    for (const entry of all2) {
      const skeleton = entry.skeleton;
      const distance: u32 | null = skeletonDistance(request, skeleton, wanted, bestDistance);
      if (distance === null) continue;
      const missing = wanted & (~skeleton.fields & 0xffff);
      if (
        (distance < bestDistance || (distance === bestDistance && bestMissing < missing)) &&
        skeletonYearLengthIsCompatible(request, skeleton)
      ) {
        best = entry;
        bestDistance = distance as u32;
        bestMissing = missing;
        if (distance === 0) break outer;
      }
    }
  }
  return best;
}

/** Returns the entry whose pattern is used if `best` is the best match. */
export function patternMapFirstLike(patternMap: Pinned<PatternMap>, best: Pinned<DtptngenEntry>): Pinned<DtptngenEntry> {
  "use inline";
  if (patternMap.hasLongFields) return patternMapFind(patternMap, best.skeleton, DtptngenMatchKind.Lengths) ?? best;
  return best;
}

/** Fills in a format with two arguments or more. */
export function dtptngenJoin(format: Lasting<u16[]>, values: Lasting<Lasting<u16[]>[]>): Vec<u16> {
  const formatter = pinned(new SimpleFormatter(new Vec<u16>()));
  const x2 = simpleFormatterApplyPatternMinMaxArguments(formatter, format, 2, values.length);
  const joined = pinned(roomy<u16>(USUAL_JOINED_LENGTH));
  const appendTo: DynTextBuf = new VecU16AsTextBuf(joined);
  const all: Lasting<u16[]> = formatter.compiledPattern.length === 0 ? [0] : formatter.compiledPattern.all();
  let x: Lasting<u16[]>;
  if (1 <= all.length) {
    const value: Lasting<u16[]> = subarray(all, 1);
    x = value;
  } else {
    x = [];
  }
  formatParts(x, values, appendTo);
  return joined.moved();
}

/** Falls back to the wider names, then to "F0" to "F15". */
export function dtptngenFieldsFieldDisplayName(dtptngenFields: Pinned<DtptngenFields>, field: usize, width: usize): Lasting<u16[]> | null {
  const startOf = (field2: usize): usize => 2 * field2 + Math.max(field2 - 10, 0);
  if (!(field < 16)) return null;
  const parts: [Pinned<Vec<u16>>, Pinned<Vec<u16>>, Pinned<Vec<u16>>] = dtptngenFields.fieldDisplayNames[field];
  const all: Lasting<Pinned<Vec<u16>>[]> = [parts[0], parts[1], parts[2]];
  const to = width + 1;
  if (!(to <= 3)) return null;
  const names: Lasting<Pinned<Vec<u16>>[]> = subarray(all, 0, to);
  let found: Pinned<Vec<u16>> | null = null;
  for (let i = names.length - 1; i >= 0; i--) {
    const item = names[i];
    if (item.length !== 0) {
      found = item;
      break;
    }
  }
  const result: Pinned<Vec<u16>> | null = found;
  if (result !== null) return result.all();
  const from = startOf(field);
  const to2 = startOf(field + 1);
  return from <= to2 && to2 <= 38 ? subarray(DEFAULTS, from, to2) : null;
}

export function dtptngenFieldsGetBestPattern(dtptngenFields: Pinned<DtptngenFields>, skeleton: Lasting<u16[]>, options: i32): Vec<u16> {
  const request = pinned(dtptngenFieldsParseRequest(dtptngenFields, skeleton, options));
  const needed = request.skeleton.fields;
  if ((needed & dtptngenFields.skippedFields) !== 0) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
  const dateFields = needed & DTPTNGEN_DATE_FIELDS;
  const timeFields = needed & (~DTPTNGEN_DATE_FIELDS & 0xffff);
  if (dateFields === 0 || timeFields === 0) return dtptngenFieldsGetBestAppending(dtptngenFields, request, needed);
  const all: Lasting<Pinned<Vec<Pinned<DtptngenEntry>>>[]> = dtptngenFields.patterns.lists;
  let found: boolean = false;
  outer: for (const part of all) {
    const all2: Lasting<Pinned<DtptngenEntry>[]> = part.all();
    for (const item of all2) {
      if (item.skeleton.fields === needed) {
        found = true;
        break outer;
      }
    }
  }
  if (found) {
    const best: Pinned<DtptngenEntry> | null = patternMapBestMatch(dtptngenFields.patterns, request.skeleton, needed);
    if (best !== null && best.skeleton.fields === needed) {
      const entry = patternMapFirstLike(dtptngenFields.patterns, best);
      return dtptngenFieldsAdjustFieldTypes_False(dtptngenFields, entry.pattern.all(), request, entry);
    }
  }
  const date = pinned(dtptngenFieldsGetBestAppending(dtptngenFields, request, dateFields));
  const time = pinned(dtptngenFieldsGetBestAppending(dtptngenFields, request, timeFields));
  if (time.length === 0) return date.moved();
  if (date.length === 0) return time.moved();
  const full = dtptngenFields.dateTimeFormats[0];
  const long = dtptngenFields.dateTimeFormats[1];
  const medium = dtptngenFields.dateTimeFormats[2];
  const short = dtptngenFields.dateTimeFormats[3];
  let x: i16;
  if (3 < 16) {
    const value = request.skeleton.baseLengths[3];
    x = value;
  } else {
    x = 0;
  }
  let format: Pinned<Vec<u16>>;
  switch (x) {
    case 4: {
      let x2: i16;
      if (6 < 16) {
        const value = request.skeleton.baseLengths[6];
        x2 = value;
      } else {
        x2 = 0;
      }
      if (x2 > 0) {
        format = full;
        break;
      }
      format = long;
      break;
    }
    case 3: {
      format = medium;
      break;
    }
    default: {
      format = short;
    }
  }
  return dtptngenJoin(format.all(), [time.all(), date.all()]);
}

/** Parses `skeleton` with `j`, `J` and `C` replaced and quoted text removed. */
export function dtptngenFieldsParseRequest(dtptngenFields: Pinned<DtptngenFields>, skeleton: Lasting<u16[]>, options: i32): Request {
  const parsed = pinned(skeletonDefault());
  let usesCapJ: boolean = false as boolean;
  let runUnit: u16 = 0 as u16;
  let runLength: usize = 0 as usize;
  const append = (unit: u16, count: usize): void => {
    if (unit !== runUnit) {
      skeletonSet(parsed, runUnit, runLength);
      runUnit = unit;
      runLength = 0 as usize;
    }
    runLength += count;
  };
  let iterator: Pinned<Tokens> = pinned(new Tokens(skeleton));
  for (;;) {
    const next: [u16, Lasting<u16[]>] | null = tokensNext(iterator);
    if (next === null) break;
    const unit = next[0];
    const token: Lasting<u16[]> = next[1];
    switch (unit) {
      case DTPTNGEN_QUOTE: {
        break;
      }
      case LOW_J:
      case CAP_C: {
        let x: HourFormat;
        if (unit === LOW_J) {
          x = new HourFormat(dtptngenFields.hourFormats.preferred, ch("a"));
        } else {
          const x2: HourFormat | null = dtptngenFields.hourFormats.allowed;
          if (x2 === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
          x = x2;
        }
        const hour = x.hour;
        const dayPeriod = x.dayPeriod;
        const extra = token.length - 1;
        if (!(hour === 72 || hour === 107)) {
          const length = extra < 2 ? 1 : 3 + (0 + Math.trunc(extra / 2));
          append(dayPeriod, length);
        }
        append(hour, 1 + (extra % 2));
        break;
      }
      case CAP_J: {
        append(72, token.length);
        usesCapJ = true as boolean;
        break;
      }
      default: {
        append(unit, token.length);
      }
    }
  }
  skeletonSet(parsed, runUnit, runLength);
  skeletonComplete(parsed);
  return new Request(parsed.copy(), usesCapJ, options);
}
