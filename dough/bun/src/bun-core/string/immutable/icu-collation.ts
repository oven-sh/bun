"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { int } from "dough";
import { icuCollationCollate } from "../../../model/core/string/immutable/icu-collation.ts";

/** `a.localeCompare(b, "en")`, for WTF-8. Other bytes are what `TextDecoder` makes of them. 50 ns for two module specifiers. */
export function localeCompare(a: Bytes, b: Bytes): int {
  return icuCollationCollate(a, b, false);
}

/**
 * `new Intl.Collator("en", { numeric: true, sensitivity: "base" }).compare(a, b)`, for WTF-8: without
 * regard to case and accents, and a run of digits counts as the number that it is.
 */
export function localeCompareNumericBase(a: Bytes, b: Bytes): int {
  return icuCollationCollate(a, b, true);
}
