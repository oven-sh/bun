// Made by tools/from-rust/bun.sh.
import { load16 } from "dough";
import { Ref, unreachable, wrappingSub } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Vec, filled, pinned } from "../rust/vec.ts";
import { ARG_NUM_LIMIT } from "./constants.ts";
import { UNDEFINED_FIELD, U_GC_ND_MASK, U_GC_S_MASK, U_GC_Z_MASK } from "./constants-3.ts";
import { ConstantMultiFieldModifier, CurrencySpacing } from "./records-2.ts";
import { DecimalFormatSymbols } from "./records-3.ts";
import { FormattedStringBuilder } from "./records-4.ts";
import { ReprKind } from "./records-8.ts";
import type { Repr } from "./records-8.ts";
import { Signum, SimpleFormatter, SimpleModifier, SpacingSetKind } from "./records-9.ts";
import type { SpacingSet } from "./records-9.ts";
import { UnicodeSet } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { NEW_TABLE_2 } from "./tables-2.ts";
import { PROPS_TRIE } from "./tables-6.ts";
import { getSupplementary, utf16Get } from "./icu-common-utf16.ts";
import { unicodeSetContains } from "./icu-common-uniset.ts";
import {
  formattedStringBuilderChars,
  formattedStringBuilderContentEquals,
  formattedStringBuilderFields,
  formattedStringBuilderInsert,
  formattedStringBuilderInsertBuilder,
  formattedStringBuilderRemove,
  newFormattedStringBuilder,
} from "./icu-i18n-formatted-string-builder.ts";
import { smallUStringDeref, smallUStringSetToUnits_MapIterU8s2Fn, u16sTempSubString } from "./icu-common-unistr.ts";
import { unicodeSetFromPattern } from "./icu-common-uniset-props-2.ts";
import { ucharGet16 } from "./icu-common-uchar.ts";

/** Requires an argument limit of at most 1. */
export function newSimpleModifier(formatter: Pinned<SimpleFormatter>, field: u8): SimpleModifier {
  const pattern: Lasting<u16[]> = formatter.compiledPattern.length === 0 ? [0] : formatter.compiledPattern.all();
  const textLength = (unit: u16): u16 => Math.max(unit - ARG_NUM_LIMIT, 0);
  const prefixLength = textLength(1 < pattern.length ? pattern[1] : 0xffff);
  const at = prefixLength > 0 ? 3 + prefixLength : 2;
  const suffixLength = at < pattern.length ? textLength(pattern[at]) : 0;
  return new SimpleModifier(formatter, field, prefixLength, suffixLength);
}

export function simpleModifierSuffix(simpleModifier: SimpleModifier): Lasting<u16[]> {
  const start = (simpleModifier.prefixLength > 0 ? 3 + simpleModifier.prefixLength : 2) + 1;
  return u16sTempSubString(
    simpleModifier.formatter.compiledPattern.length === 0 ? [0] : simpleModifier.formatter.compiledPattern.all(),
    start,
    simpleModifier.suffixLength,
  );
}

export function simpleModifierApply(
  simpleModifier: SimpleModifier,
  output: Pinned<FormattedStringBuilder>,
  left: usize,
  right: usize,
): usize {
  const all: Lasting<u16[]> = simpleModifier.formatter.compiledPattern.length === 0 ? [0] : simpleModifier.formatter.compiledPattern.all();
  let x: u16;
  if (0 < all.length) {
    const value = all[0];
    x = value;
  } else {
    x = 0;
  }
  if (x === 0) {
    formattedStringBuilderRemove(output, left, right);
    return (
      left +
      formattedStringBuilderInsert(
        output,
        left,
        u16sTempSubString(
          simpleModifier.formatter.compiledPattern.length === 0 ? [0] : simpleModifier.formatter.compiledPattern.all(),
          2,
          simpleModifier.prefixLength,
        ),
        simpleModifier.field,
      )
    );
  }
  const right2: usize =
    right +
    formattedStringBuilderInsert(
      output,
      left,
      u16sTempSubString(
        simpleModifier.formatter.compiledPattern.length === 0 ? [0] : simpleModifier.formatter.compiledPattern.all(),
        2,
        simpleModifier.prefixLength,
      ),
      simpleModifier.field,
    );
  return right2 + formattedStringBuilderInsert(output, right2, simpleModifierSuffix(simpleModifier), simpleModifier.field);
}

export function spacingSetFromPattern(pattern: Bytes): SpacingSet {
  const to = Math.trunc(pattern.length / 2);
  const all = "[:digit:]";
  if (to === 9 && allFrom(0, to, i => load16(pattern, i * 2) === all.charCodeAt(i))) {
    return { kind: SpacingSetKind.Digit };
  }
  const to2 = Math.trunc(pattern.length / 2);
  const all2 = "[[:^S:]&[:^Z:]]";
  if (to2 === 15 && allFrom(0, to2, i => load16(pattern, i * 2) === all2.charCodeAt(i))) {
    return { kind: SpacingSetKind.NotSymbolNorSeparator };
  }
  let result: Pinned<UnicodeSet> | ThrownUErrorCode;
  try {
    const to3 = Math.trunc(pattern.length / 2);
    const all3 = pinned(new Vec<u16>());
    all3.reserve(0 + to3);
    for (let i = 0; i < to3; i++) {
      all3.push(load16(pattern, i * 2));
    }
    result = pinned(unicodeSetFromPattern(all3.all()));
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  let x: Pinned<UnicodeSet>;
  if (!(result instanceof ThrownUErrorCode)) {
    const value = result as Pinned<UnicodeSet>;
    x = value;
  } else {
    const code = result.error;
    throw new ThrownUErrorCode(code);
  }
  return { kind: SpacingSetKind.Other, value: x };
}

export function spacingSetContains(spacingSet: SpacingSet, c: u32): boolean {
  switch (spacingSet.kind) {
    case SpacingSetKind.Digit: {
      return ((1 << (ucharGet16(PROPS_TRIE, c) & 31)) & U_GC_ND_MASK) !== 0;
    }
    case SpacingSetKind.NotSymbolNorSeparator: {
      return !(((1 << (ucharGet16(PROPS_TRIE, c) & 31)) & (U_GC_S_MASK | U_GC_Z_MASK)) !== 0);
    }
    case SpacingSetKind.Other: {
      const set = spacingSet.value;
      return unicodeSetContains(set, c);
    }
  }
  unreachable();
}

/** Takes the code point of the affix that is adjacent to the number, and its field. */
export function newCurrencySpacing(
  adjacent: [u32, u8] | null,
  symbols: Pinned<DecimalFormatSymbols>,
  isSuffix: boolean,
): CurrencySpacing | null {
  if (!(adjacent !== null && adjacent[1] === 39)) return null;
  const c = adjacent[0];
  const spacing = isSuffix ? symbols.beforeCurrency : symbols.afterCurrency;
  if (!spacingSetContains(spacingSetFromPattern(spacing.currencyMatch), c)) return null;
  const set: SpacingSet = spacingSetFromPattern(spacing.surroundingMatch);
  let text: Repr = { kind: ReprKind.Inline, length: 0, units: filled<u16>(7, 0) } as Repr;
  const to = Math.trunc(spacing.insertBetween.length / 2);
  const lent = new Ref<Repr>(text);
  const all: Pinned<Vec<u16>> = pinned(new Vec<u16>());
  all.reserve(0 + to);
  for (let i = 0; i < to; i++) {
    all.push(load16(spacing.insertBetween, i * 2));
  }
  try {
    smallUStringSetToUnits_MapIterU8s2Fn(lent, all.all());
  } finally {
    text = lent.value;
  }
  return new CurrencySpacing(set, text);
}

export function constantMultiFieldModifierEnableCurrencySpacing(
  constantMultiFieldModifier: Pinned<ConstantMultiFieldModifier>,
  symbols: Pinned<DecimalFormatSymbols>,
): void {
  const index = constantMultiFieldModifier.prefix.length;
  let index2: usize = index;
  let x: u32 | null;
  if (index2 > 0) {
    const all: Lasting<u16[]> = formattedStringBuilderChars(constantMultiFieldModifier.prefix);
    index2 = Math.max(index2 - 1, 0);
    const at = index2;
    let c: u32 = at < all.length ? all[at] : 0;
    if ((c & 0xfffffc00) >>> 0 === 56320) {
      const at6 = wrappingSub(index2, 1);
      if (at6 < all.length) {
        const c2 = all[at6];
        if ((c2 & 0xfffffc00) >>> 0 === 55296) {
          index2--;
          c = getSupplementary(c2, c);
        }
      }
    }
    x = utf16Get(formattedStringBuilderChars(constantMultiFieldModifier.prefix), index2);
  } else {
    x = null;
  }
  const all = formattedStringBuilderFields(constantMultiFieldModifier.prefix);
  const last: [u32, u8] | null = x !== null && all.length > 0 ? [x, all[all.length - 1]] : null;
  const all2 = formattedStringBuilderFields(constantMultiFieldModifier.suffix);
  const first: [u32, u8] | null =
    0 < constantMultiFieldModifier.suffix.length && all2.length > 0
      ? [utf16Get(formattedStringBuilderChars(constantMultiFieldModifier.suffix), 0), all2[0]]
      : null;
  constantMultiFieldModifier.afterPrefix = newCurrencySpacing(last, symbols, false);
  constantMultiFieldModifier.beforeSuffix = newCurrencySpacing(first, symbols, true);
}

export function constantMultiFieldModifierStrictEquals(
  constantMultiFieldModifier: Pinned<ConstantMultiFieldModifier>,
  other: Pinned<ConstantMultiFieldModifier>,
): boolean {
  return (
    constantMultiFieldModifier === other ||
    (formattedStringBuilderContentEquals(constantMultiFieldModifier.prefix, other.prefix) &&
      formattedStringBuilderContentEquals(constantMultiFieldModifier.suffix, other.suffix) &&
      constantMultiFieldModifier.overwrite === other.overwrite)
  );
}

export function constantMultiFieldModifierApply(
  constantMultiFieldModifier: Pinned<ConstantMultiFieldModifier>,
  output: Pinned<FormattedStringBuilder>,
  left: usize,
  right: usize,
): usize {
  if (right > left && !constantMultiFieldModifier.overwrite) {
    const spacing = constantMultiFieldModifier.afterPrefix;
    if (spacing !== null) {
      const more = formattedStringBuilderInsert(
        output,
        left,
        left < output.length && spacingSetContains(spacing.set, utf16Get(formattedStringBuilderChars(output), left))
          ? smallUStringDeref(spacing.text)
          : [],
        UNDEFINED_FIELD,
      );
      right += more;
    }
    const spacing2 = constantMultiFieldModifier.beforeSuffix;
    if (spacing2 !== null) {
      const x2 = right;
      const index = right;
      let index2: usize = index;
      let x: u32 | null;
      if (index2 > 0) {
        const all: Lasting<u16[]> = formattedStringBuilderChars(output);
        index2 = Math.max(index2 - 1, 0);
        const at = index2;
        let c: u32 = at < all.length ? all[at] : 0;
        if ((c & 0xfffffc00) >>> 0 === 56320) {
          const at6 = wrappingSub(index2, 1);
          if (at6 < all.length) {
            const c2 = all[at6];
            if ((c2 & 0xfffffc00) >>> 0 === 55296) {
              index2--;
              c = getSupplementary(c2, c);
            }
          }
        }
        x = utf16Get(formattedStringBuilderChars(output), index2);
      } else {
        x = null;
      }
      const more = formattedStringBuilderInsert(
        output,
        x2,
        x !== null && spacingSetContains(spacing2.set, x) ? smallUStringDeref(spacing2.text) : [],
        UNDEFINED_FIELD,
      );
      right += more;
    }
  }
  const prefixLength = formattedStringBuilderInsertBuilder(output, left, constantMultiFieldModifier.prefix);
  right += prefixLength;
  if (constantMultiFieldModifier.overwrite) {
    formattedStringBuilderRemove(output, left + prefixLength, right);
    right = left + prefixLength;
  }
  return right + formattedStringBuilderInsertBuilder(output, right, constantMultiFieldModifier.suffix);
}

export function newAdoptingSignumModifierStore_Fn(
  fill: (a: Pinned<ConstantMultiFieldModifier>, b: Signum) => void,
): Lasting<Pinned<ConstantMultiFieldModifier>[]> {
  const modifiers: Lasting<Pinned<ConstantMultiFieldModifier>[]> = [
    pinned(new ConstantMultiFieldModifier(newFormattedStringBuilder(), newFormattedStringBuilder(), false, null, null)),
    pinned(new ConstantMultiFieldModifier(newFormattedStringBuilder(), newFormattedStringBuilder(), false, null, null)),
    pinned(new ConstantMultiFieldModifier(newFormattedStringBuilder(), newFormattedStringBuilder(), false, null, null)),
    pinned(new ConstantMultiFieldModifier(newFormattedStringBuilder(), newFormattedStringBuilder(), false, null, null)),
  ];
  const count = Math.min(4, NEW_TABLE_2.length);
  for (let i = 0; i < count; i++) {
    const modifier = modifiers[i];
    const signum = NEW_TABLE_2[i];
    fill(modifier, signum);
  }
  return modifiers;
}
