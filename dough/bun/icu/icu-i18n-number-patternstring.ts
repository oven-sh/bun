// Made by tools/from-rust/bun.sh.
import { bitOf, int, load16, subarray, u64, wrapU64 } from "dough";
import { Ref } from "../rust/core.ts";
import { isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed } from "../rust/buf.ts";
import { Vec, isSameList, pinned, vecCopied } from "../rust/vec.ts";
import { AT, EXPONENT, HASH } from "./constants.ts";
import {
  NUMBER_PATTERNSTRING_COMMA,
  NUMBER_PATTERNSTRING_CURRENCY,
  NUMBER_PATTERNSTRING_MINUS,
  NUMBER_PATTERNSTRING_PERCENT,
  NUMBER_PATTERNSTRING_PLUS,
  NUMBER_PATTERNSTRING_QUOTE,
  NUMBER_PATTERNSTRING_SEMICOLON,
  NUMBER_PATTERNSTRING_ZERO,
  PERIOD,
  PER_MILLE,
  STAR,
} from "./constants-2.ts";
import { U_PATTERN_SYNTAX_ERROR, U_UNEXPECTED_TOKEN, U_UNQUOTED_SPECIAL } from "./constants-3.ts";
import { AffixTokenKind, AffixTokens, Affixes, Body } from "./records.ts";
import type { AffixToken } from "./records.ts";
import { CodePoints } from "./records-2.ts";
import { DecimalFormatProperties } from "./records-3.ts";
import type { LocidStorage } from "./records-5.ts";
import { NumberPatternstringParser, Opened } from "./records-7.ts";
import { PadPosition, Padder, ParsedPatternInfo } from "./records-8.ts";
import { UResOpenType } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_2F_PATTERNS_2F } from "./literals.ts";
import { BYTES_LATN, BYTES_NUMBERELEMENTS_2F } from "./literals-2.ts";
import { getSupplementary, utf16Get } from "./icu-common-utf16.ts";
import { bytesViewSlice_U162RangeUsize } from "./icu-common-bytes.ts";
import { tryConcat_U8 } from "./model-bun-icu-common.ts";
import { affixTokensNext, estimateLength } from "./icu-i18n-number-affixutils.ts";
import { decimalFormatPropertiesDefault } from "./icu-i18n-number-decimfmtprops.ts";
import { parsedPatternInfoRoundingIncrement } from "./icu-i18n-number-patternstring-2.ts";
import { localeGetName } from "./icu-common-locid.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetStringByKeyWithFallback } from "./icu-common-uresbund-4.ts";

export function affixesDefault(): Affixes {
  return new Affixes([0, 0], [0, 0], false, false);
}

export function bodyDefault(): Body {
  "use inline";
  return new Body(false, false, false, false, false, 0n, 0, 0, 0, 0, 0, 0, false, false, false, 0, [0, 0], 0, null);
}

export function parsedPatternInfoTryClone(parsedPatternInfo: Pinned<ParsedPatternInfo>): ParsedPatternInfo {
  "use inline";
  return new ParsedPatternInfo(
    vecCopied<u16>(parsedPatternInfo.pattern.all()),
    parsedPatternInfo.positive,
    parsedPatternInfo.negative,
    parsedPatternInfo.hasBody,
    parsedPatternInfo.hasCurrencySign,
    parsedPatternInfo.currencyAsDecimal,
    parsedPatternInfo.needsPlurals,
    parsedPatternInfo.groupings,
  );
}

export function numberPatternstringParserConsume(numberPatternstringParser: Pinned<NumberPatternstringParser>, unit: u16): boolean {
  "use inline";
  const at = numberPatternstringParser.offset;
  const isNext = at < numberPatternstringParser.pattern.length && numberPatternstringParser.pattern[at] === unit;
  numberPatternstringParser.offset += bitOf(isNext);
  return isNext;
}

/** `body` has the default values. */
export function numberPatternstringParserConsumeSubpattern(
  numberPatternstringParser: Pinned<NumberPatternstringParser>,
  body: Pinned<Body>,
): Affixes {
  let affixes: Affixes = affixesDefault();
  body.groupingSizes = 0xffffffff0000n;
  numberPatternstringParserConsumePadding(numberPatternstringParser, PadPosition.BeforePrefix, body);
  const lent = new Ref<Affixes>(affixes);
  let given: [usize, usize];
  try {
    given = numberPatternstringParserConsumeAffix(numberPatternstringParser, lent, body);
  } finally {
    affixes = lent.value;
  }
  const result: [usize, usize] = given;
  affixes = affixes.withPrefix(result);
  numberPatternstringParserConsumePadding(numberPatternstringParser, PadPosition.AfterPrefix, body);
  const start = numberPatternstringParser.offset;
  numberPatternstringParserConsumeFormat(numberPatternstringParser, body);
  body.mantissa = [start, numberPatternstringParser.offset];
  numberPatternstringParserConsumeExponent(numberPatternstringParser, body);
  body.width = numberPatternstringParser.offset - start;
  numberPatternstringParserConsumePadding(numberPatternstringParser, PadPosition.BeforeSuffix, body);
  const lent2 = new Ref<Affixes>(affixes);
  let given2: [usize, usize];
  try {
    given2 = numberPatternstringParserConsumeAffix(numberPatternstringParser, lent2, body);
  } finally {
    affixes = lent2.value;
  }
  const result2: [usize, usize] = given2;
  affixes = affixes.withSuffix(result2);
  numberPatternstringParserConsumePadding(numberPatternstringParser, PadPosition.AfterSuffix, body);
  return affixes;
}

export function numberPatternstringParserConsumePadding(
  numberPatternstringParser: Pinned<NumberPatternstringParser>,
  at: PadPosition,
  body: Pinned<Body>,
): void {
  "use inline";
  if (numberPatternstringParserConsume(numberPatternstringParser, STAR)) {
    const start = numberPatternstringParser.offset;
    numberPatternstringParserConsumeLiteral(numberPatternstringParser);
    const old = body.padding;
    body.padding = [at, [start, numberPatternstringParser.offset]];
    if (old !== null) throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
  }
}

export function numberPatternstringParserConsumeAffix(
  numberPatternstringParser: Pinned<NumberPatternstringParser>,
  affixes: Ref<Affixes>,
  body: Pinned<Body>,
): [usize, usize] {
  const start = numberPatternstringParser.offset;
  outer: for (;;) {
    const at = numberPatternstringParser.offset;
    if (!(at < numberPatternstringParser.pattern.length)) break;
    const unit = numberPatternstringParser.pattern[at];
    switch (unit) {
      case HASH:
      case AT:
      case NUMBER_PATTERNSTRING_SEMICOLON:
      case STAR:
      case PERIOD:
      case NUMBER_PATTERNSTRING_COMMA:
      case 48:
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
      case 56:
      case 57: {
        break outer;
      }
      case NUMBER_PATTERNSTRING_PERCENT: {
        body.hasPercentSign = true as boolean;
        break;
      }
      case PER_MILLE: {
        body.hasPerMilleSign = true as boolean;
        break;
      }
      case NUMBER_PATTERNSTRING_CURRENCY: {
        body.hasCurrencySign = true as boolean;
        const at6 = numberPatternstringParser.offset + 1;
        body.hasAdjacentCurrencySigns ||=
          (at6 < numberPatternstringParser.pattern.length ? numberPatternstringParser.pattern[at6] : 0xffff) ===
          NUMBER_PATTERNSTRING_CURRENCY;
        break;
      }
      case NUMBER_PATTERNSTRING_MINUS: {
        affixes.value = affixes.value.withHasMinusSign(true);
        break;
      }
      case NUMBER_PATTERNSTRING_PLUS: {
        affixes.value = affixes.value.withHasPlusSign(true);
        break;
      }
      case NUMBER_PATTERNSTRING_QUOTE: {
        numberPatternstringParserSkipToClosingQuote(numberPatternstringParser);
        break;
      }
    }
    numberPatternstringParser.offset++;
  }
  return [start, numberPatternstringParser.offset];
}

export function numberPatternstringParserSkipToClosingQuote(numberPatternstringParser: Pinned<NumberPatternstringParser>): void {
  const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([
    numberPatternstringParser.offset + 1,
    numberPatternstringParser.pattern.length,
  ]);
  const from = lent.value[0];
  const end = lent.value[1];
  let found: usize | null = null;
  for (let item = from; item < end; item++) {
    let x: Lasting<u16[]>;
    if (item <= numberPatternstringParser.pattern.length) {
      const value: Lasting<u16[]> = subarray(numberPatternstringParser.pattern, item);
      x = value;
    } else {
      x = [];
    }
    const all: Lasting<u16[]> = [NUMBER_PATTERNSTRING_QUOTE];
    if (x.length >= 1 && isSameList<u16>(subarray(x, 0, 1), all, (x, y) => x === y)) {
      found = item;
      break;
    }
  }
  const result: usize | null = found;
  if (result === null) throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
  numberPatternstringParser.offset = result;
}

/** Consumes a code point or a quoted string. */
export function numberPatternstringParserConsumeLiteral(numberPatternstringParser: Pinned<NumberPatternstringParser>): void {
  "use cold";
  const at = numberPatternstringParser.offset;
  if (!(at < numberPatternstringParser.pattern.length)) throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
  if (numberPatternstringParser.pattern[at] === NUMBER_PATTERNSTRING_QUOTE)
    numberPatternstringParserSkipToClosingQuote(numberPatternstringParser);
  const at6 = numberPatternstringParser.offset;
  let c: u32 = at6 < numberPatternstringParser.pattern.length ? numberPatternstringParser.pattern[at6] : 0;
  numberPatternstringParser.offset++;
  if ((c & 0xfffffc00) >>> 0 === 55296) {
    const at7 = numberPatternstringParser.offset;
    if (at7 < numberPatternstringParser.pattern.length) {
      const c2 = numberPatternstringParser.pattern[at7];
      if ((c2 & 0xfffffc00) >>> 0 === 56320) {
        numberPatternstringParser.offset++;
        c = getSupplementary(c, c2);
      }
    }
  }
}

export function numberPatternstringParserConsumeFormat(
  numberPatternstringParser: Pinned<NumberPatternstringParser>,
  body: Pinned<Body>,
): void {
  numberPatternstringParserConsumeIntegerFormat(numberPatternstringParser, body);
  let x2: Lasting<u16[]>;
  if (numberPatternstringParser.offset <= numberPatternstringParser.pattern.length) {
    const value: Lasting<u16[]> = subarray(numberPatternstringParser.pattern, numberPatternstringParser.offset);
    x2 = value;
  } else {
    x2 = [];
  }
  body.hasCurrencyDecimal = x2.length >= 2 && x2[0] === NUMBER_PATTERNSTRING_CURRENCY && (x2[1] === HASH || (x2[1] >= 48 && x2[1] <= 57));
  body.hasDecimal = numberPatternstringParserConsume(
    numberPatternstringParser,
    body.hasCurrencyDecimal ? NUMBER_PATTERNSTRING_CURRENCY : PERIOD,
  );
  if (body.hasDecimal) numberPatternstringParserConsumeFractionFormat(numberPatternstringParser, body);
}

export function numberPatternstringParserConsumeIntegerFormat(
  numberPatternstringParser: Pinned<NumberPatternstringParser>,
  body: Pinned<Body>,
): void {
  for (;;) {
    const at = numberPatternstringParser.offset;
    if (!(
      at < numberPatternstringParser.pattern.length &&
      (numberPatternstringParser.pattern[at] === NUMBER_PATTERNSTRING_COMMA ||
        numberPatternstringParser.pattern[at] === HASH ||
        numberPatternstringParser.pattern[at] === AT ||
        (numberPatternstringParser.pattern[at] >= 48 && numberPatternstringParser.pattern[at] <= 57))
    ))
      break;
    const unit = numberPatternstringParser.pattern[at];
    numberPatternstringParser.offset++;
    matched: {
      switch (unit) {
        case NUMBER_PATTERNSTRING_COMMA: {
          body.groupingSizes = wrapU64(body.groupingSizes << 16n);
          continue;
        }
        case HASH: {
          if (body.integerNumerals > 0) throw new ThrownUErrorCode(U_UNEXPECTED_TOKEN);
          body.integerTrailingHashSigns += bitOf(body.integerAtSigns > 0);
          break matched;
        }
        case AT: {
          if (body.integerNumerals > 0) throw new ThrownUErrorCode(U_UNEXPECTED_TOKEN);
          if (body.integerTrailingHashSigns > 0) throw new ThrownUErrorCode(U_UNEXPECTED_TOKEN);
          body.integerAtSigns++;
          break matched;
        }
      }
      if (body.integerAtSigns > 0) throw new ThrownUErrorCode(U_UNEXPECTED_TOKEN);
      body.integerNumerals++;
    }
    body.groupingSizes = wrapU64(body.groupingSizes + 1n);
    body.integerTotal++;
  }
  const x = (int((body.groupingSizes >> u64(0)) & 0xffffn) << 16) >> 16;
  const second = (int((body.groupingSizes >> u64(16)) & 0xffffn) << 16) >> 16;
  const third = (int((body.groupingSizes >> u64(32)) & 0xffffn) << 16) >> 16;
  if (x === 0 && second !== -1) throw new ThrownUErrorCode(U_UNEXPECTED_TOKEN);
  if (second === 0 && third !== -1) throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
}

export function numberPatternstringParserConsumeFractionFormat(
  numberPatternstringParser: Pinned<NumberPatternstringParser>,
  body: Pinned<Body>,
): void {
  for (;;) {
    const at = numberPatternstringParser.offset;
    if (!(
      at < numberPatternstringParser.pattern.length &&
      (numberPatternstringParser.pattern[at] === HASH ||
        (numberPatternstringParser.pattern[at] >= 48 && numberPatternstringParser.pattern[at] <= 57))
    ))
      break;
    const unit = numberPatternstringParser.pattern[at];
    numberPatternstringParser.offset++;
    if (unit !== HASH) {
      if (body.fractionTotal > body.fractionNumerals) throw new ThrownUErrorCode(U_UNEXPECTED_TOKEN);
      body.fractionNumerals++;
    }
    body.fractionTotal++;
  }
}

export function numberPatternstringParserConsumeExponent(
  numberPatternstringParser: Pinned<NumberPatternstringParser>,
  body: Pinned<Body>,
): void {
  if (numberPatternstringParserConsume(numberPatternstringParser, EXPONENT)) {
    const x2 = (int((body.groupingSizes >> u64(16)) & 0xffffn) << 16) >> 16;
    if (!(x2 === -1)) throw new ThrownUErrorCode(U_PATTERN_SYNTAX_ERROR);
    body.exponentHasPlusSign = numberPatternstringParserConsume(numberPatternstringParser, NUMBER_PATTERNSTRING_PLUS);
    while (numberPatternstringParserConsume(numberPatternstringParser, NUMBER_PATTERNSTRING_ZERO)) {
      body.exponentZeros++;
    }
  }
}

/** Returns the pattern `key`, such as "decimalFormat", of the numbering system, else of "latn", else the empty pattern. */
export function loadPattern(locale: LocidStorage, nsName: Bytes, key: Bytes): Vec<u16> {
  const x2: Bytes = localeGetName(locale);
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const bundle = pinned(openWithType(null, x2, UResOpenType.LocaleDefaultRoot, lent));
  const getPattern = (nsName2: Bytes): Bytes => {
    const path = pinned(tryConcat_U8([BYTES_NUMBERELEMENTS_2F, nsName2, BYTES_2F_PATTERNS_2F, key]));
    return uResourceBundleGetStringByKeyWithFallback(bundle, path.bytes());
  };
  let result: Bytes | ThrownUErrorCode;
  try {
    result = getPattern(nsName);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let pattern: Bytes | ThrownUErrorCode = result;
  if (pattern instanceof ThrownUErrorCode && !isText(nsName, "latn")) {
    let result2: Bytes | ThrownUErrorCode;
    try {
      result2 = getPattern(BYTES_LATN);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    pattern = result2;
  }
  const result2: Bytes | ThrownUErrorCode = pattern;
  let x: Pinned<Vec<u16>> | ThrownUErrorCode;
  if (!(result2 instanceof ThrownUErrorCode)) {
    let result3: Pinned<Vec<u16>> | ThrownUErrorCode;
    try {
      const to = Math.trunc(result2.length / 2);
      let x3: Bytes;
      if (to > 0) {
        const to2 = to - 1;
        const units: Bytes = result2.subarray(0, to2 * 2);
        x3 = units;
      } else {
        x3 = listed([]);
      }
      const to2 = Math.trunc(x3.length / 2);
      let count = 0;
      for (let i = 0; i < to2; i++) {
        const item = load16(x3, i * 2);
        if (item === 0) break;
        count++;
      }
      const rows: Bytes = bytesViewSlice_U162RangeUsize(x3.subarray(0, to2 * 2), [0, count]);
      const to3 = Math.trunc(rows.length / 2);
      const all = pinned(new Vec<u16>());
      all.reserve(0 + to3);
      for (let i = 0; i < to3; i++) {
        all.push(load16(rows, i * 2));
      }
      result3 = all;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = e;
    }
    x = result3;
  } else {
    x = pinned(new Vec<u16>());
  }
  if (x instanceof ThrownUErrorCode) throw x;
  return x.moved();
}

export function parsedPatternInfoLoad(locale: LocidStorage, nsName: Bytes, key: Bytes): ParsedPatternInfo {
  const x = pinned(loadPattern(locale, nsName, key));
  const room = pinned(bodyDefault());
  return parsedPatternInfoParseWithBody(x, room);
}

/** Fills in the body of the positive subpattern. */
export function parsedPatternInfoParseWithBody(pattern: Pinned<Vec<u16>>, body: Pinned<Body>): ParsedPatternInfo {
  const parser = pinned(new NumberPatternstringParser(pattern.all(), 0));
  const positive = numberPatternstringParserConsumeSubpattern(parser, body);
  let hasCurrencySign: boolean = body.hasCurrencySign || body.hasCurrencyDecimal;
  let mayNeedPlurals: boolean = body.hasAdjacentCurrencySigns;
  let negative: Affixes | null = null as Affixes | null;
  let holds: boolean = numberPatternstringParserConsume(parser, NUMBER_PATTERNSTRING_SEMICOLON);
  if (holds) {
    const at = parser.offset;
    holds = at < parser.pattern.length;
  }
  if (holds) {
    const second = pinned(bodyDefault());
    negative = numberPatternstringParserConsumeSubpattern(parser, second);
    body.isFollowedByCurrencySign = second.hasCurrencySign;
    hasCurrencySign ||= second.hasCurrencySign || second.hasCurrencyDecimal;
    mayNeedPlurals ||= second.hasAdjacentCurrencySigns;
  }
  const at = parser.offset;
  if (at < parser.pattern.length) throw new ThrownUErrorCode(U_UNQUOTED_SPECIAL);
  let holds2: boolean = mayNeedPlurals;
  if (holds2) {
    const room = pinned(new AffixTokens(new CodePoints(pattern.all()), false));
    let iterator: Pinned<AffixTokens> = room;
    let found: boolean = false;
    for (;;) {
      const next: AffixToken | null = affixTokensNext(iterator);
      if (next === null) break;
      const x2 = next as AffixToken;
      if (x2.kind === AffixTokenKind.Currency && x2.value === 3) {
        found = true;
        break;
      }
    }
    holds2 = found;
  }
  return new ParsedPatternInfo(
    pattern.moved(),
    positive,
    negative,
    body.integerTotal > 0,
    hasCurrencySign,
    body.hasCurrencyDecimal,
    holds2,
    [
      (int((body.groupingSizes >> u64(0)) & 0xffffn) << 16) >> 16,
      (int((body.groupingSizes >> u64(16)) & 0xffffn) << 16) >> 16,
      (int((body.groupingSizes >> u64(32)) & 0xffffn) << 16) >> 16,
    ],
  );
}

/** Splits `pattern` into its affixes and its other settings. ICU4C: number_patternstring.cpp, patternInfoToProperties */
export function parsedPatternInfoParseToProperties(
  pattern: Pinned<Vec<u16>>,
): [Pinned<ParsedPatternInfo>, Pinned<DecimalFormatProperties>] {
  const body = pinned(bodyDefault());
  const parsed = pinned(parsedPatternInfoParseWithBody(pattern, body));
  const properties =
    parsed.pattern.length === 0 ? pinned(decimalFormatPropertiesDefault()) : pinned(parsedPatternInfoProperties(parsed, body));
  const all: Lasting<Affixes[]> = [parsed.positive];
  const x: Affixes | null = parsed.negative;
  const all2: Lasting<Affixes[]> = x !== null ? [x] : [];
  const hasPluralName = (affixes: Affixes): boolean => {
    const from = affixes.prefix[0];
    const to = affixes.prefix[1];
    let x2: Lasting<u16[]>;
    if (from <= to && to <= parsed.pattern.length) {
      const value: Lasting<u16[]> = subarray(parsed.pattern.room, from, to);
      x2 = value;
    } else {
      x2 = [];
    }
    const x22: Lasting<u16[]> = x2;
    const from2 = affixes.suffix[0];
    const to2 = affixes.suffix[1];
    let x3: Lasting<u16[]>;
    if (from2 <= to2 && to2 <= parsed.pattern.length) {
      const value: Lasting<u16[]> = subarray(parsed.pattern.room, from2, to2);
      x3 = value;
    } else {
      x3 = [];
    }
    const x32: Lasting<u16[]> = x3;
    const prefix: Lasting<u16[]> = x22;
    const suffix: Lasting<u16[]> = x32;
    const room = pinned(new AffixTokens(new CodePoints(prefix), false));
    let iterator: Pinned<AffixTokens> = room;
    let found: boolean = false;
    for (;;) {
      const next: AffixToken | null = affixTokensNext(iterator);
      if (next === null) break;
      const x5 = next as AffixToken;
      if (x5.kind === AffixTokenKind.Currency && x5.value === 3) {
        found = true;
        break;
      }
    }
    let holds: boolean = found;
    if (!holds) {
      const room2 = pinned(new AffixTokens(new CodePoints(suffix), false));
      let iterator2: Pinned<AffixTokens> = room2;
      let found2: boolean = false;
      for (;;) {
        const next: AffixToken | null = affixTokensNext(iterator2);
        if (next === null) break;
        const x5 = next as AffixToken;
        if (x5.kind === AffixTokenKind.Currency && (x5.value as usize) === 3) {
          found2 = true;
          break;
        }
      }
      holds = found2;
    }
    return holds;
  };
  let found: boolean = false;
  outer: {
    for (const item of all) {
      if (hasPluralName(item)) {
        found = true;
        break outer;
      }
    }
    for (const item of all2) {
      if (hasPluralName(item)) {
        found = true;
        break outer;
      }
    }
  }
  parsed.needsPlurals = found;
  parsed.hasCurrencySign = body.hasCurrencyDecimal || body.hasCurrencySign || body.isFollowedByCurrencySign;
  parsed.hasBody = true as boolean;
  return [parsed, pinned(properties.copy())];
}

export function parsedPatternInfoProperties(parsedPatternInfo: Pinned<ParsedPatternInfo>, body: Pinned<Body>): DecimalFormatProperties {
  const properties = pinned(decimalFormatPropertiesDefault());
  const all: [i16, i16, i16] = parsedPatternInfo.groupings;
  const grouping1 = all[0];
  const grouping2 = all[1];
  const grouping3 = all[2];
  properties.groupingUsed = grouping2 !== -1;
  properties.groupingSize = grouping2 !== -1 ? grouping1 : -1;
  properties.secondaryGroupingSize = grouping3 !== -1 ? grouping2 : -1;
  const integerNumerals = Math.min(body.integerNumerals, 0x7fffffff);
  const fractionNumerals = Math.min(body.fractionNumerals, 0x7fffffff);
  let minInt: i32;
  let minFrac: i32;
  if (body.integerTotal === 0 && body.fractionTotal > 0) {
    minInt = 0;
    minFrac = Math.max(fractionNumerals, 1);
  } else if (integerNumerals === 0 && fractionNumerals === 0) {
    minInt = 1;
    minFrac = 0;
  } else {
    minInt = integerNumerals;
    minFrac = fractionNumerals;
  }
  const hasAtSigns = body.integerAtSigns > 0;
  if (hasAtSigns) {
    properties.minimumSignificantDigits = Math.min(body.integerAtSigns, 0x7fffffff);
    properties.maximumSignificantDigits = Math.min(body.integerAtSigns + body.integerTrailingHashSigns, 0x7fffffff);
  } else if (!body.hasCurrencySign && !body.hasCurrencyDecimal) {
    properties.minimumFractionDigits = minFrac;
    properties.maximumFractionDigits = Math.min(body.fractionTotal, 0x7fffffff);
    properties.roundingIncrement = parsedPatternInfoRoundingIncrement(parsedPatternInfo, body);
  }
  properties.decimalSeparatorAlwaysShown = body.hasDecimal && body.fractionTotal === 0;
  properties.minimumIntegerDigits = minInt;
  if (body.exponentZeros > 0) {
    properties.exponentSignAlwaysShown = body.exponentHasPlusSign;
    properties.minimumExponentDigits = Math.min(body.exponentZeros, 0x7fffffff);
    let lhs: i32;
    let lhs2: i32;
    if (hasAtSigns) {
      lhs = 1;
      lhs2 = -1;
    } else {
      lhs = integerNumerals;
      lhs2 = Math.min(body.integerTotal, 0x7fffffff);
    }
    properties.minimumIntegerDigits = lhs;
    properties.maximumIntegerDigits = lhs2;
  }
  const x: [PadPosition, [usize, usize]] | null = body.padding;
  let x2: Padder | null;
  if (x !== null) {
    const position = x[0];
    const padding: [usize, usize] = x[1];
    const from = parsedPatternInfo.positive.prefix[0];
    const to = parsedPatternInfo.positive.prefix[1];
    let x3: Lasting<u16[]>;
    if (from <= to && to <= parsedPatternInfo.pattern.length) {
      const value: Lasting<u16[]> = subarray(parsedPatternInfo.pattern.room, from, to);
      x3 = value;
    } else {
      x3 = [];
    }
    const from2 = parsedPatternInfo.positive.suffix[0];
    const to2 = parsedPatternInfo.positive.suffix[1];
    let x4: Lasting<u16[]>;
    if (from2 <= to2 && to2 <= parsedPatternInfo.pattern.length) {
      const value: Lasting<u16[]> = subarray(parsedPatternInfo.pattern.room, from2, to2);
      x4 = value;
    } else {
      x4 = [];
    }
    const prefix: Lasting<u16[]> = x3;
    const suffix: Lasting<u16[]> = x4;
    const from3 = padding[0];
    const to3 = padding[1];
    let x5: Lasting<u16[]>;
    if (from3 <= to3 && to3 <= parsedPatternInfo.pattern.length) {
      const value: Lasting<u16[]> = subarray(parsedPatternInfo.pattern.room, from3, to3);
      x5 = value;
    } else {
      x5 = [];
    }
    let padding2: Lasting<u16[]>;
    if (x5.length === 2 && x5[0] === NUMBER_PATTERNSTRING_QUOTE && x5[1] === NUMBER_PATTERNSTRING_QUOTE) {
      padding2 = [NUMBER_PATTERNSTRING_QUOTE];
    } else if (x5.length >= 2 && x5[0] === NUMBER_PATTERNSTRING_QUOTE && x5[x5.length - 1] === NUMBER_PATTERNSTRING_QUOTE) {
      const quoted: Lasting<u16[]> = subarray(x5, 1, x5.length - 1);
      padding2 = quoted;
    } else {
      const codePoint: Lasting<u16[]> = x5;
      padding2 = codePoint;
    }
    x2 = new Padder(body.width + estimateLength(prefix) + estimateLength(suffix), utf16Get(padding2, 0), position);
  } else {
    x2 = null;
  }
  properties.padder = x2;
  if (body.hasPercentSign) {
    properties.magnitudeMultiplier = 2;
  } else if (body.hasPerMilleSign) {
    properties.magnitudeMultiplier = 3;
  }
  return properties.copy();
}
