// Made by tools/from-rust/bun.sh.
import { i64 } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Vec, isSameList, pinned } from "../rust/vec.ts";
import { MAX_STRING_CAPACITY } from "./constants.ts";
import { UNDEFINED_FIELD, U_INTERNAL_PROGRAM_ERROR } from "./constants-3.ts";
import { ArrayVecFormattedvalImplSpan2 } from "./records.ts";
import { Case, Cases, CowCStrKind } from "./records-2.ts";
import { DecimalFormat } from "./records-3.ts";
import { FormattedValueStringBuilderImpl } from "./records-4.ts";
import { Message, NumberFormatterImpl } from "./records-7.ts";
import { PieceKind, PluralFormat, PluralRules } from "./records-8.ts";
import type { Piece } from "./records-8.ts";
import { UFormattedNumberData } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { MESSAGEPATTERN_OTHER } from "./tables-6.ts";
import { formattedvalImplSpanDefault } from "./icu-i18n-formattedval-impl.ts";
import { casesNext, casesTakeOffset, messageDefault, messageNext, messagePatternFromPluralStyle } from "./icu-common-messagepattern.ts";
import { appendReducedApostrophes } from "./icu-common-messagepattern-2.ts";
import {
  formattedStringBuilderChars,
  formattedStringBuilderWriteTerminator,
  newFormattedStringBuilder,
} from "./icu-i18n-formatted-string-builder.ts";
import { decimalQuantityDefault, decimalQuantityFromLong, decimalQuantitySetToDouble } from "./icu-i18n-number-decimalquantity.ts";
import { pluralRulesSelectRule } from "./icu-i18n-plurrule-2.ts";
import { numberFormatterImplFormatTo } from "./icu-i18n-number-formatimpl.ts";
import { localizedNumberFormatterComputeCompiled, localizedNumberFormatterFormatStatic } from "./icu-i18n-number-fluent.ts";

export function findSubMessage(cases: Pinned<Cases>, number: number, keyword: Bytes): Message {
  let keywordMessage: Message | null = null as Message | null;
  let otherMessage: Message | null = null as Message | null;
  let iterator: Pinned<Cases> = cases;
  for (;;) {
    const next: Case | null = casesNext(iterator);
    if (next === null) break;
    const value = next.value;
    if (value !== null && value === number) return next.message;
    if (value === null) {
      if (value === null && isSameList<u16>(next.selector, MESSAGEPATTERN_OTHER, (x, y) => x === y)) {
        otherMessage = otherMessage ?? next.message;
      } else if (value === null) {
        const all: Lasting<u16[]> = next.selector;
        const count = all.length;
        if (count === keyword.length && allFrom(0, count, i => all[i] === keyword[i])) keywordMessage = keywordMessage ?? next.message;
      }
    }
  }
  const value: Message | null = keywordMessage ?? otherMessage;
  return value !== null ? value : messageDefault();
}

export function newPluralFormat(pluralRules: Pinned<PluralRules>, pattern: Lasting<u16[]>): PluralFormat {
  const pattern2 = messagePatternFromPluralStyle(pattern);
  let iterator: Pinned<Cases> = pinned(new Cases(pattern2.text.all(), pattern2.parts.all()));
  let count = 0;
  for (;;) {
    const next: Case | null = casesNext(iterator);
    if (next === null) break;
    count++;
  }
  return new PluralFormat(pluralRules, pattern2, count);
}

/** The number as `number_format` rounds it selects the message. Returns the cost of the call. */
export function pluralFormatFormat(
  pluralFormat: PluralFormat,
  numberFormat: Pinned<DecimalFormat>,
  number: i64,
  appendTo: Pinned<Vec<u16>>,
): usize {
  const cases = pinned(new Cases(pluralFormat.pattern.text.all(), pluralFormat.pattern.parts.all()));
  const x2: number = casesTakeOffset(cases);
  const x = formattedvalImplSpanDefault();
  const shown = pinned(
    new UFormattedNumberData(
      new FormattedValueStringBuilderImpl(newFormattedStringBuilder(), UNDEFINED_FIELD, new ArrayVecFormattedvalImplSpan2([x, x], 0)),
      decimalQuantityDefault(),
    ),
  );
  if (x2 === 0) {
    shown.quantity.become(decimalQuantityFromLong(number));
  } else {
    decimalQuantitySetToDouble(shown.quantity, Number(number) - x2);
  }
  let result: true | ThrownUErrorCode;
  try {
    const x3: Pinned<NumberFormatterImpl> | null | undefined = localizedNumberFormatterComputeCompiled(numberFormat.formatter);
    if (x3 !== undefined && x3 !== null) {
      numberFormatterImplFormatTo(x3, shown.quantity, shown.base.string_);
    } else {
      if (x3 !== undefined && x3 === null) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
      localizedNumberFormatterFormatStatic(numberFormat.formatter, shown);
    }
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = e;
  }
  formattedStringBuilderWriteTerminator(shown.base.string_);
  if (result instanceof ThrownUErrorCode) throw result;
  const result2 = shown.base.string_.outcome;
  if (result2 instanceof ThrownUErrorCode) throw result2;
  const x4 = pluralRulesSelectRule(pluralFormat.pluralRules, shown.quantity).keyword;
  let x3: Bytes;
  if (x4.kind === CowCStrKind.Borrowed) {
    const it = x4.value;
    x3 = it;
  } else {
    const it = x4.value;
    x3 = it;
  }
  const message = findSubMessage(cases, Number(number), x3);
  const pieceCount = appendMessage(message, formattedStringBuilderChars(shown.base.string_), appendTo);
  return (
    0 +
    Math.trunc(formattedStringBuilderChars(shown.base.string_).length / 2) +
    (0 + Math.trunc(pluralFormat.caseCount / 3)) +
    (0 + Math.trunc(pieceCount / 8))
  );
}

/** Keeps quoting apostrophes and does not format arguments. Returns the number of pieces. */
export function appendMessage(message: Message, number: Lasting<u16[]>, appendTo: Pinned<Vec<u16>>): usize {
  let count: usize = 0;
  let iterator: Message = message;
  for (;;) {
    const lent = new Ref<Message>(iterator);
    const result = messageNext(lent);
    iterator = lent.value;
    if (result === null) break;
    const literal: Lasting<u16[]> = result[0];
    const piece: Piece = result[1];
    count++;
    appendTo.add(literal);
    switch (piece.kind) {
      case PieceKind.SkipSyntax: {
        appendTo.push(39);
        break;
      }
      case PieceKind.ReplaceNumber: {
        if (appendTo.length <= MAX_STRING_CAPACITY) {
          appendTo.add(number);
          break;
        }
        break;
      }
      case PieceKind.Arg: {
        const text: Lasting<u16[]> = piece.value;
        appendReducedApostrophes(text, appendTo);
        break;
      }
      case PieceKind.InsertCharOrLimit: {
        break;
      }
    }
  }
  if (appendTo.length > MAX_STRING_CAPACITY) appendTo.become(new Vec<u16>());
  return count;
}
