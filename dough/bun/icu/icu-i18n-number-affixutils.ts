// Made by tools/from-rust/bun.sh.
import { bitOf } from "dough";
import { Ref, unreachable } from "../rust/core.ts";
import { fromU32 } from "../rust/integers.ts";
import { NUMBER_AFFIXUTILS_CURRENCY, NUMBER_AFFIXUTILS_QUOTE } from "./constants-2.ts";
import { UNUM_APPROXIMATELY_SIGN_FIELD, UNUM_PERCENT_FIELD, UNUM_PERMILL_FIELD, UNUM_SIGN_FIELD } from "./constants-3.ts";
import { AffixTokenKind, AffixTokens } from "./records.ts";
import type { AffixToken } from "./records.ts";
import { CodePoints, DcfmtsymSymbol } from "./records-2.ts";
import { EstimateLengthState } from "./records-3.ts";
import { codePointsNext } from "./icu-common-utf16.ts";

export function affixTokensNext(affixTokens: Pinned<AffixTokens>): AffixToken | null {
  const lent = new Ref<CodePoints>(affixTokens.rest);
  const result = codePointsNext(lent);
  affixTokens.rest = lent.value;
  if (result === null) return null;
  let c: u32 = result;
  if (c === NUMBER_AFFIXUTILS_QUOTE) {
    const lent2 = new Ref<CodePoints>(affixTokens.rest);
    const result2 = codePointsNext(lent2);
    affixTokens.rest = lent2.value;
    if (result2 === null) return null;
    c = result2;
    affixTokens.isQuoted = affixTokens.isQuoted !== (c !== NUMBER_AFFIXUTILS_QUOTE);
  }
  let symbol: DcfmtsymSymbol;
  let field: i32;
  const x: u32 | null = fromU32(c);
  if (x !== null && !affixTokens.isQuoted && x === 45) {
    symbol = DcfmtsymSymbol.MinusSign;
    field = UNUM_SIGN_FIELD;
  } else if (x !== null && !affixTokens.isQuoted && x === 43) {
    symbol = DcfmtsymSymbol.PlusSign;
    field = UNUM_SIGN_FIELD;
  } else if (x !== null && !affixTokens.isQuoted && x === 126) {
    symbol = DcfmtsymSymbol.ApproximatelySign;
    field = UNUM_APPROXIMATELY_SIGN_FIELD;
  } else if (x !== null && !affixTokens.isQuoted && x === 37) {
    symbol = DcfmtsymSymbol.PercentSign;
    field = UNUM_PERCENT_FIELD;
  } else if (x !== null && !affixTokens.isQuoted && x === 8240) {
    symbol = DcfmtsymSymbol.PerMilleSign;
    field = UNUM_PERMILL_FIELD;
  } else {
    if (x !== null && !affixTokens.isQuoted && x === 164) {
      let count: usize = 1;
      for (;;) {
        const lent2: Gc<Ref<CodePoints>> = new Ref<CodePoints>(affixTokens.rest);
        if (codePointsNext(lent2) !== NUMBER_AFFIXUTILS_CURRENCY) break;
        const lent3 = new Ref<CodePoints>(affixTokens.rest);
        const result2 = codePointsNext(lent3);
        affixTokens.rest = lent3.value;
        count++;
      }
      return { kind: AffixTokenKind.Currency, value: count };
    }
    return { kind: AffixTokenKind.CodePoint, value: c };
  }
  return { kind: AffixTokenKind.Symbol, first: symbol, second: field };
}

/** Returns what the affix adds to the width of a padded pattern. Opening quotes count after the first quoted part. */
export function estimateLength(affixPattern: Lasting<u16[]>): usize {
  let state: EstimateLengthState = EstimateLengthState.Base as EstimateLengthState;
  let length: usize = 0 as usize;
  let iterator: CodePoints = new CodePoints(affixPattern);
  for (;;) {
    const lent = new Ref<CodePoints>(iterator);
    const result = codePointsNext(lent);
    iterator = lent.value;
    if (result === null) break;
    const state2: EstimateLengthState = state;
    const x2 = result === NUMBER_AFFIXUTILS_QUOTE;
    let x: EstimateLengthState;
    if (state2 === EstimateLengthState.Base && x2) {
      x = EstimateLengthState.FirstQuote;
    } else if (state2 === EstimateLengthState.FirstQuote && x2) {
      x = EstimateLengthState.Base;
    } else if (state2 === EstimateLengthState.InsideQuote && x2) {
      x = EstimateLengthState.AfterQuote;
    } else if ((state2 === EstimateLengthState.FirstQuote && !x2) || (state2 === EstimateLengthState.AfterQuote && x2)) {
      x = EstimateLengthState.InsideQuote;
    } else {
      if (x2) unreachable();
      x = state2;
    }
    state = x as EstimateLengthState;
    let holds: boolean = result !== NUMBER_AFFIXUTILS_QUOTE;
    if (!holds) {
      const x4 = state as EstimateLengthState;
      holds = x4 === EstimateLengthState.Base || x4 === EstimateLengthState.InsideQuote;
    }
    length += bitOf(holds);
  }
  return length;
}
