// Made by tools/from-rust/bun.sh.
import { Vec, pinned, splitInclusiveList } from "../rust/vec.ts";
import { boxed } from "../rust/pointers.ts";
import { numberCopysign } from "../rust/formatting.ts";
import { GENERAL_NUMERIC_FIELD } from "./constants.ts";
import { U_INTERNAL_PROGRAM_ERROR } from "./constants-3.ts";
import { DynIFixedDecimal } from "./abstract.ts";
import { FixedDecimal } from "./records-3.ts";
import { NumberFormatKind, NumberFormatterImpl } from "./records-7.ts";
import { PluralForm, Relation, RelativeDateTimeFormatter } from "./records-8.ts";
import { Rule } from "./records-9.ts";
import { UFormattedNumberData } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { OTHER_RULE } from "./tables-6.ts";
import { FixedDecimalAsIFixedDecimal } from "./behind.ts";
import { VecU16AsTextBuf } from "./behind-2.ts";
import { formattedStringBuilderInsert, formattedStringBuilderWriteTerminator } from "./icu-i18n-formatted-string-builder.ts";
import { decimalQuantitySetToDouble } from "./icu-i18n-number-decimalquantity.ts";
import { ruleBasedNumberFormatFormatDouble } from "./icu-i18n-rbnf-4.ts";
import { relationIsFulfilled } from "./icu-i18n-plurrule.ts";
import { newFixedDecimal, pluralRulesSelectRule } from "./icu-i18n-plurrule-2.ts";
import { numberFormatterImplFormatTo } from "./icu-i18n-number-formatimpl.ts";
import { localizedNumberFormatterComputeCompiled, localizedNumberFormatterFormatStatic } from "./icu-i18n-number-fluent.ts";

/** Selects by the digits that a decimal format shows, and by the unrounded number if rules format it. */
export function relativeDateTimeFormatterFormatAndSelect(
  relativeDateTimeFormatter: Pinned<RelativeDateTimeFormatter>,
  number: number,
  output: Pinned<UFormattedNumberData>,
): PluralForm {
  const pluralRules = relativeDateTimeFormatter.cache.pluralRules;
  const x = relativeDateTimeFormatter.numberFormat;
  if (x.kind === NumberFormatKind.Decimal) {
    const format = x.value;
    decimalQuantitySetToDouble(output.quantity, number);
    let result: true | ThrownUErrorCode;
    try {
      const x2: Pinned<NumberFormatterImpl> | null | undefined = localizedNumberFormatterComputeCompiled(format.formatter);
      if (x2 !== undefined && x2 !== null) {
        numberFormatterImplFormatTo(x2, output.quantity, output.base.string_);
      } else {
        if (x2 !== undefined && x2 === null) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
        localizedNumberFormatterFormatStatic(format.formatter, output);
      }
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    formattedStringBuilderWriteTerminator(output.base.string_);
    if (result instanceof ThrownUErrorCode) throw result;
    const result2 = output.base.string_.outcome;
    if (result2 instanceof ThrownUErrorCode) throw result2;
    return pluralRulesSelectRule(pluralRules, output.quantity).form;
  }
  const format = x.value;
  const formatted = pinned(new Vec<u16>());
  ruleBasedNumberFormatFormatDouble(format, number, new VecU16AsTextBuf(formatted));
  const text = output.base.string_;
  formattedStringBuilderInsert(text, text.length, formatted.all(), GENERAL_NUMERIC_FIELD);
  const number2: DynIFixedDecimal = new FixedDecimalAsIFixedDecimal(boxed<FixedDecimal>(newFixedDecimal(number)));
  const all: Lasting<Rule[]> = pluralRules.rules;
  let found: Rule | null = null;
  for (const item of all) {
    const all2: Lasting<Lasting<Pinned<Relation>[]>[]> = splitInclusiveList(
      item.condition.all(),
      (relation: Pinned<Relation>): boolean => relation.followedByOr,
    );
    if (all2.some(x2 => x2.every(x3 => relationIsFulfilled(x3, number2)))) {
      found = item;
      break;
    }
  }
  const result: Rule | null = found;
  return (result ?? OTHER_RULE).form;
}

/** Returns the index in `OFFSETS` if `offset`, rounded to hundredths, is an integer from -2 to 2. */
export function offsetIndex(offset: number): usize | null {
  const hundredths: number = Math.trunc(+(offset * 100 + numberCopysign(+0.5, +offset)));
  let found: usize | null = null;
  let count = 0;
  for (let item = -2; item < 3; item++) {
    if (((Math.imul(item, 100) | 0) as number) === hundredths) {
      found = count;
      break;
    }
    count++;
  }
  const result: usize | null = found;
  return result;
}
