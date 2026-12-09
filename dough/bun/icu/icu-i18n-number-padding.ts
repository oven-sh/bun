// Made by tools/from-rust/bun.sh.
import { Ref } from "../rust/core.ts";
import { UNDEFINED_FIELD } from "./constants-3.ts";
import { CodePoints, ConstantMultiFieldModifier } from "./records-2.ts";
import { FormattedStringBuilder } from "./records-4.ts";
import { PadPosition, Padder } from "./records-8.ts";
import { codePointsNext } from "./icu-common-utf16.ts";
import { formattedStringBuilderChars, formattedStringBuilderInsertCodePointRepeated } from "./icu-i18n-formatted-string-builder.ts";
import { constantMultiFieldModifierApply } from "./icu-i18n-number-modifiers.ts";

/** Applies `affixes` and the padding to `string`, which holds a single number and has the length `end`. */
export function padderPadAndApply(
  padder: Padder,
  affixes: Pinned<ConstantMultiFieldModifier>,
  string_: Pinned<FormattedStringBuilder>,
  end: usize,
): void {
  "use cold";
  let iterator: CodePoints = new CodePoints(formattedStringBuilderChars(affixes.prefix));
  let count = 0;
  for (;;) {
    const lent = new Ref<CodePoints>(iterator);
    const result = codePointsNext(lent);
    iterator = lent.value;
    if (result === null) break;
    count++;
  }
  let iterator2: CodePoints = new CodePoints(formattedStringBuilderChars(affixes.suffix));
  let count2 = 0;
  for (;;) {
    const lent = new Ref<CodePoints>(iterator2);
    const result = codePointsNext(lent);
    iterator2 = lent.value;
    if (result === null) break;
    count2++;
  }
  const x = count + count2;
  let iterator3: CodePoints = new CodePoints(formattedStringBuilderChars(string_));
  let count3 = 0;
  for (;;) {
    const lent = new Ref<CodePoints>(iterator3);
    const result = codePointsNext(lent);
    iterator3 = lent.value;
    if (result === null) break;
    count3++;
  }
  const length = x + count3;
  const required = Math.max(padder.width - length, 0);
  const pad = (string2: Pinned<FormattedStringBuilder>, position: PadPosition, index: usize): usize => {
    if (padder.position === position)
      return formattedStringBuilderInsertCodePointRepeated(string2, index, padder.codePoint, UNDEFINED_FIELD, required);
    return 0;
  };
  const more = pad(string_, PadPosition.AfterPrefix, 0);
  end += more;
  const more2 = pad(string_, PadPosition.BeforeSuffix, end);
  end += more2;
  end = constantMultiFieldModifierApply(affixes, string_, 0, end);
  pad(string_, PadPosition.BeforePrefix, 0);
  pad(string_, PadPosition.AfterSuffix, end);
}
