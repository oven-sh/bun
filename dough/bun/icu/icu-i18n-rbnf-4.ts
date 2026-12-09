// Made by tools/from-rust/bun.sh.
import { floatOf, i64, wrapI64 } from "dough";
import { Vec, pinned } from "../rust/vec.ts";
import { i64OfFloat, saturatingAddU32 } from "../rust/integers.ts";
import { numberClamp, numberIsInfinite, numberPowi } from "../rust/formatting.ts";
import { RBNF_SPACE, RECURSION_LIMIT } from "./constants-2.ts";
import { U_INVALID_STATE_ERROR, U_UNSUPPORTED_ERROR } from "./constants-3.ts";
import { DynTextBuf } from "./abstract.ts";
import { CycleDetector } from "./records-2.ts";
import { DecimalFormat, DecimalFormatProperties, DecimalQuantity, FormatState, Formats } from "./records-3.ts";
import { NFRule, NFRuleSet, NFSubstitution } from "./records-7.ts";
import { RbnfKindKind, RbnfNumberKind } from "./records-8.ts";
import type { RbnfKind, RbnfNumber } from "./records-8.ts";
import { RuleBasedNumberFormat, RuleCall } from "./records-9.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { decimalFormatChanged } from "./icu-i18n-decimfmt.ts";
import { decimalQuantityGetDigitPos } from "./icu-i18n-number-decimalquantity.ts";
import { nfRuleSetFindExactDenominatorRule, shortestFraction } from "./icu-i18n-rbnf.ts";
import {
  cycleDetectorDefault,
  cycleDetectorVisit,
  formatStateEnterRuleSet,
  formatStateFindRule,
  formatStateFormat,
  formatStateInsert,
  formatStateRestoreTail,
  fractionDigits,
  rbnfKindTransformF64,
  rbnfKindTransformI64,
} from "./icu-i18n-rbnf-3.ts";
import { optionSoftSome_NFRule, optionSoftSome_NFRuleSet } from "./icu-common-slice-ext.ts";
import { tryCollectResults_DecimalFormatMapIterDecimalFormatFn } from "./icu-common-memory.ts";

export function formatStateSubstituteByRules(
  formatState: Pinned<FormatState>,
  call: RuleCall,
  kind: RbnfKind,
  setIndex: usize,
): RuleCall | null {
  const x: Pinned<NFRuleSet> | null = optionSoftSome_NFRuleSet(
    setIndex < formatState.rules.ruleSets.length ? formatState.rules.ruleSets.room[setIndex] : null,
  );
  if (x === null) return null;
  let pos: i64 = call.pos;
  const recursionCount = call.recursionCount;
  const x2 = call.number;
  let number: RbnfNumber;
  if (x2.kind === RbnfNumberKind.Int) {
    const number2 = x2.value;
    const x3: i64 | null = rbnfKindTransformI64(kind, number2);
    if (x3 === null) return null;
    number = { kind: RbnfNumberKind.Int, value: x3 };
  } else {
    const number2 = x2.value;
    number = { kind: RbnfNumberKind.Double, value: rbnfKindTransformF64(kind, number2, true) };
  }
  let original: number;
  let number2: number;
  const x3 = call.number as RbnfNumber;
  const x4 = number as RbnfNumber;
  if (kind.kind === RbnfKindKind.Modulus && kind.ruleToUse !== null) {
    const rule = kind.ruleToUse;
    const x5: Pinned<NFRule> | null = optionSoftSome_NFRule(rule < x.rules.length ? x.rules.room[rule] : null);
    return x5 !== null ? new RuleCall(x5, number, call.pos, call.cycle, call.recursionCount) : null;
  }
  if (x3.kind === RbnfNumberKind.Double && x4.kind === RbnfNumberKind.Double) {
    const original2 = x3.value;
    const number3 = x4.value;
    original = original2;
    number2 = number3;
  } else {
    return formatStateEnterRuleSet(formatState, x, number, pos, recursionCount);
  }
  const x5 = kind as RbnfKind;
  switch (x5.kind) {
    case RbnfKindKind.FractionalPart: {
      if (x5.byDigits as boolean) {
        const useSpaces = x5.useSpaces;
        formatState.work = saturatingAddU32(formatState.work, Math.min(8, 0x7fffffff) >>> 0);
        formatStateInsertDigits(formatState, x, original, useSpaces, pos, recursionCount);
        return null;
      }
      formatState.work = saturatingAddU32(formatState.work, Math.min(8, 0x7fffffff) >>> 0);
      if (recursionCount < RECURSION_LIMIT) {
        const x6: [i64, i64] | null = shortestFraction(original);
        if (x6 !== null) {
          const digits: i64 = x6[0];
          const denominator: i64 = x6[1];
          const rule: Pinned<NFRule> | null = nfRuleSetFindExactDenominatorRule(x, digits, denominator);
          if (rule !== null) {
            formatState.work = saturatingAddU32(formatState.work, Math.min(0 + Math.trunc(x.rules.length / 2), 0x7fffffff) >>> 0);
            const number3: RbnfNumber = { kind: RbnfNumberKind.Double, value: Number(digits) / Number(denominator) } as RbnfNumber;
            const cycle = cycleDetectorDefault();
            return new RuleCall(rule, number3, pos, cycle, (recursionCount + 1) | 0);
          }
        }
      }
      break;
    }
    case RbnfKindKind.Numerator: {
      const denominator = x5.denominator;
      const withZeros = x5.withZeros;
      const numerator: i64 = i64OfFloat(
        numberClamp(+number2, +-(numberPowi(+2, ((53 | 0) + 1) | 0) - 1), +(numberPowi(+2, ((53 | 0) + 1) | 0) - 1)),
      );
      if (withZeros) {
        const more: i64 = formatStateInsertZeros(formatState, x, numerator, denominator, pos, recursionCount);
        pos = wrapI64(pos + more);
      }
      const number3: RbnfNumber =
        number2 === Number(numerator) ? { kind: RbnfNumberKind.Int, value: numerator } : { kind: RbnfNumberKind.Double, value: number2 };
      return formatStateEnterRuleSet(formatState, x, number3, pos, recursionCount);
    }
  }
  if (numberIsInfinite(+number2)) {
    const x6: Pinned<NFRule> | null = formatStateFindRule(formatState, x, {
      kind: RbnfNumberKind.Double,
      value: floatOf(0x7ff0000000000000n),
    });
    if (x6 === null) return null;
    const cycle: CycleDetector | null = cycleDetectorVisit(call.cycle, setIndex, number2);
    formatState.hasFailed = cycle === null;
    return cycle !== null ? new RuleCall(x6, { kind: RbnfNumberKind.Double, value: number2 }, call.pos, cycle, call.recursionCount) : null;
  }
  const isWhole = number2 === Math.floor(+number2);
  const number3: RbnfNumber = isWhole
    ? {
        kind: RbnfNumberKind.Int,
        value: i64OfFloat(numberClamp(+number2, +-(numberPowi(+2, ((53 | 0) + 1) | 0) - 1), +(numberPowi(+2, ((53 | 0) + 1) | 0) - 1))),
      }
    : { kind: RbnfNumberKind.Double, value: number2 };
  return formatStateEnterRuleSet(formatState, x, number3, pos, recursionCount);
}

/** Inserts the fraction digits starting with the last one, or a zero if there are none. */
export function formatStateInsertDigits(
  formatState: Pinned<FormatState>,
  set: Pinned<NFRuleSet>,
  number: number,
  useSpaces: boolean,
  pos: i64,
  recursionCount: i32,
): void {
  const x: [Pinned<DecimalQuantity>, i32] = fractionDigits(number);
  const digits = x[0];
  const lowest = x[1];
  for (let magnitude = lowest; magnitude < 0; magnitude++) {
    if (useSpaces && magnitude !== lowest) formatStateInsert(formatState, pos, [RBNF_SPACE]);
    formatStateFormat(
      formatState,
      set,
      { kind: RbnfNumberKind.Int, value: i64(decimalQuantityGetDigitPos(digits, (magnitude - digits.scale) | 0)) },
      pos,
      recursionCount,
    );
  }
}

/** Inserts the leading zeros of the decimal expansion and returns their length. */
export function formatStateInsertZeros(
  formatState: Pinned<FormatState>,
  set: Pinned<NFRuleSet>,
  numerator: i64,
  denominator: number,
  pos: i64,
  depth: i32,
): i64 {
  const length = formatState.text.len() + formatState.tail.length;
  let product: i64 = wrapI64(numerator * 10n);
  while (Number(product) < denominator && product !== 0n) {
    formatStateInsert(formatState, pos, [RBNF_SPACE]);
    formatStateFormat(formatState, set, { kind: RbnfNumberKind.Int, value: 0n }, pos, depth);
    product = wrapI64(product * 10n);
  }
  return i64(formatState.text.len() + formatState.tail.length) - i64(length);
}

export function ruleBasedNumberFormatTryClone(ruleBasedNumberFormat: RuleBasedNumberFormat): RuleBasedNumberFormat {
  const decimal = ruleBasedNumberFormat.formats.decimal;
  const plural = ruleBasedNumberFormat.formats.plural;
  const x3 = ruleBasedNumberFormat.rules;
  const all: Lasting<Pinned<DecimalFormat>[]> = decimal.all();
  const all2: Pinned<Vec<Pinned<DecimalFormat> | ThrownUErrorCode>> = pinned(new Vec<Pinned<DecimalFormat> | ThrownUErrorCode>());
  all2.reserve(0 + all.length);
  for (const item of all) {
    let result: Pinned<DecimalFormat> | ThrownUErrorCode;
    try {
      result = pinned(decimalFormatChanged(item, (given: Pinned<DecimalFormatProperties>): void => {}));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    all2.push(result);
  }
  const x2 = pinned(tryCollectResults_DecimalFormatMapIterDecimalFormatFn(all2.all()));
  let x: Pinned<DecimalFormat> | null;
  if (plural !== null) {
    let result: Pinned<DecimalFormat> | ThrownUErrorCode;
    try {
      result = pinned(decimalFormatChanged(plural, (given: Pinned<DecimalFormatProperties>): void => {}));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    let x2: Pinned<DecimalFormat>;
    if (!(result instanceof ThrownUErrorCode)) {
      const value = result as Pinned<DecimalFormat>;
      x2 = value;
    } else {
      const code = result.error;
      throw new ThrownUErrorCode(code);
    }
    x = x2;
  } else {
    x = null;
  }
  return new RuleBasedNumberFormat(x3, pinned(new Formats(x2.moved(), x)));
}

/** Fails unless `number` is finite and not negative. */
export function ruleBasedNumberFormatFormatDouble(
  ruleBasedNumberFormat: RuleBasedNumberFormat,
  number: number,
  appendTo: DynTextBuf,
): void {
  "use inline";
  if (!(number >= 0 && number < floatOf(0x7ff0000000000000n))) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
  ruleBasedNumberFormatFormat(ruleBasedNumberFormat, { kind: RbnfNumberKind.Double, value: number }, appendTo);
}

/** Fails only if the work exceeds the limit. */
export function ruleBasedNumberFormatFormat(ruleBasedNumberFormat: RuleBasedNumberFormat, number: RbnfNumber, text: DynTextBuf): void {
  const start = text.len();
  const state = pinned(
    new FormatState(
      ruleBasedNumberFormat.rules,
      ruleBasedNumberFormat.formats,
      text,
      new Vec<u16>(),
      new Vec<[RuleCall, NFSubstitution]>(),
      0,
      false,
      false,
    ),
  );
  const at = ruleBasedNumberFormat.rules.defaultRuleSet;
  const set: Pinned<NFRuleSet> | null = optionSoftSome_NFRuleSet(
    at < ruleBasedNumberFormat.rules.ruleSets.length ? ruleBasedNumberFormat.rules.ruleSets.room[at] : null,
  );
  if (set !== null) formatStateFormat(state, set, number, i64(start), 0);
  if (state.tail.length !== 0) formatStateRestoreTail(state, state.tail.length);
  if (state.isOverBudget) throw new ThrownUErrorCode(U_INVALID_STATE_ERROR);
}
