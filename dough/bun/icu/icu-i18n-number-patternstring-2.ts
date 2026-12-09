// Made by tools/from-rust/bun.sh.
import { bitOf, i64, subarray } from "dough";
import { Buf } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import {
  NUMBER_PATTERNSTRING_MINUS,
  NUMBER_PATTERNSTRING_NINE,
  NUMBER_PATTERNSTRING_PERCENT,
  NUMBER_PATTERNSTRING_PLUS,
  NUMBER_PATTERNSTRING_ZERO,
  PER_MILLE,
  TILDE,
} from "./constants-2.ts";
import { Affixes, Body } from "./records.ts";
import { ParsedPatternInfo, PatternSignType } from "./records-8.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { WRITE_AFFIX_TABLE, WRITE_AFFIX_TABLE_2 } from "./tables-3.ts";
import { digitsToDouble } from "./icu-i18n-double-conversion.ts";

/** Returns 0.05 for "#,##0.05", and 0 if there is none. */
export function parsedPatternInfoRoundingIncrement(parsedPatternInfo: Pinned<ParsedPatternInfo>, body: Pinned<Body>): number {
  const from = body.mantissa[0];
  const to = body.mantissa[1];
  let x: Lasting<u16[]>;
  if (from <= to && to <= parsedPatternInfo.pattern.length) {
    const value: Lasting<u16[]> = subarray(parsedPatternInfo.pattern.room, from, to);
    x = value;
  } else {
    x = [];
  }
  const mantissa: Lasting<u16[]> = x;
  let count = 0;
  for (const item of mantissa) {
    if (!!(item >= NUMBER_PATTERNSTRING_ZERO + 1 && item <= NUMBER_PATTERNSTRING_NINE)) break;
    count++;
  }
  const significant: [Lasting<u16[]>, Lasting<u16[]>] =
    count <= mantissa.length ? [subarray(mantissa, 0, count), subarray(mantissa, count)] : [[], []];
  const all: Lasting<u16[]> = significant[1];
  const all2 = pinned(new Buf());
  for (let i = all.length - 1; i >= 0; i--) {
    const item = all[i];
    if (!(item >= NUMBER_PATTERNSTRING_ZERO && item <= NUMBER_PATTERNSTRING_NINE)) continue;
    all2.push((item - NUMBER_PATTERNSTRING_ZERO) & 0xffff & 255);
  }
  const point: i64 = i64(all2.length) - i64(body.fractionNumerals);
  return all2.length === 0 ? 0 : digitsToDouble(all2.bytes(), point);
}

/** Returns whether the only affix is a minus sign before a negative number. */
export function parsedPatternInfoHasTrivialAffixes(parsedPatternInfo: Pinned<ParsedPatternInfo>): boolean {
  const from = parsedPatternInfo.positive.prefix[0];
  const to = parsedPatternInfo.positive.prefix[1];
  let x2: Lasting<u16[]>;
  if (from <= to && to <= parsedPatternInfo.pattern.length) {
    const value: Lasting<u16[]> = subarray(parsedPatternInfo.pattern.room, from, to);
    x2 = value;
  } else {
    x2 = [];
  }
  const from2 = parsedPatternInfo.positive.suffix[0];
  const to2 = parsedPatternInfo.positive.suffix[1];
  let x3: Lasting<u16[]>;
  if (from2 <= to2 && to2 <= parsedPatternInfo.pattern.length) {
    const value: Lasting<u16[]> = subarray(parsedPatternInfo.pattern.room, from2, to2);
    x3 = value;
  } else {
    x3 = [];
  }
  let holds: boolean = x2.length === 0 && x3.length === 0;
  if (holds) {
    const x: Affixes | null = parsedPatternInfo.negative;
    const all: Lasting<Affixes[]> = x !== null ? [x] : [];
    let found: boolean = true;
    for (const item of all) {
      const from3 = item.prefix[0];
      const to3 = item.prefix[1];
      let x5: Lasting<u16[]>;
      if (from3 <= to3 && to3 <= parsedPatternInfo.pattern.length) {
        const value: Lasting<u16[]> = subarray(parsedPatternInfo.pattern.room, from3, to3);
        x5 = value;
      } else {
        x5 = [];
      }
      const from4 = item.suffix[0];
      const to4 = item.suffix[1];
      let x6: Lasting<u16[]>;
      if (from4 <= to4 && to4 <= parsedPatternInfo.pattern.length) {
        const value: Lasting<u16[]> = subarray(parsedPatternInfo.pattern.room, from4, to4);
        x6 = value;
      } else {
        x6 = [];
      }
      if (!(x5.length === 1 && x5[0] === NUMBER_PATTERNSTRING_MINUS && x6.length === 0)) {
        found = false;
        break;
      }
    }
    holds = found;
  }
  return holds;
}

/** Replaces `output` with the prefix or suffix for `sign_type`, still in pattern syntax. */
export function parsedPatternInfoWriteAffix(
  parsedPatternInfo: Pinned<ParsedPatternInfo>,
  isPrefix: boolean,
  signType: PatternSignType,
  approximately: boolean,
  perMilleReplacesPercent: boolean,
  output: Pinned<Vec<u16>>,
): void {
  const isNegative = signType === PatternSignType.Neg;
  const addsPlus = (signType as PatternSignType) === PatternSignType.PosSign && !parsedPatternInfo.positive.hasPlusSign;
  const sign: Lasting<u16[]> =
    approximately && addsPlus
      ? WRITE_AFFIX_TABLE
      : approximately && !addsPlus && isNegative
        ? WRITE_AFFIX_TABLE_2
        : approximately && !addsPlus
          ? [TILDE]
          : !approximately && addsPlus
            ? [NUMBER_PATTERNSTRING_PLUS]
            : [NUMBER_PATTERNSTRING_MINUS];
  const hasSign = approximately || addsPlus || isNegative;
  const x: Affixes | null = parsedPatternInfo.negative;
  const negative: Affixes | null = x !== null && (isNegative || (x.hasMinusSign && hasSign)) ? x : null;
  const prependsSign = isPrefix && hasSign && negative === null;
  const x2 = negative ?? parsedPatternInfo.positive;
  const prefix = x2.prefix;
  const suffix = x2.suffix;
  const pair: [usize, usize] = isPrefix ? prefix : suffix;
  const from = pair[0];
  const to = pair[1];
  let x3: Lasting<u16[]>;
  if (from <= to && to <= parsedPatternInfo.pattern.length) {
    const value: Lasting<u16[]> = subarray(parsedPatternInfo.pattern.room, from, to);
    x3 = value;
  } else {
    x3 = [];
  }
  const affix: Lasting<u16[]> = x3;
  output.length = 0;
  let result: true | ThrownUErrorCode;
  try {
    output.reserve(affix.length + bitOf(prependsSign));
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  const all: Lasting<u16[]> = prependsSign ? [NUMBER_PATTERNSTRING_MINUS] : [];
  {
    for (const unit of all) {
      if (unit === NUMBER_PATTERNSTRING_MINUS) {
        output.add(sign);
      } else if (unit === NUMBER_PATTERNSTRING_PERCENT && perMilleReplacesPercent) {
        output.push(PER_MILLE);
      } else {
        output.push(unit);
      }
    }
    for (const unit of affix) {
      if (unit === NUMBER_PATTERNSTRING_MINUS) {
        output.add(sign);
      } else if (unit === NUMBER_PATTERNSTRING_PERCENT && perMilleReplacesPercent) {
        output.push(PER_MILLE);
      } else {
        output.push(unit);
      }
    }
  }
}
