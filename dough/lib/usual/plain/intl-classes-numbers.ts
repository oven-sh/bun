"use dough";
import { classFor } from "./intl-classes.ts";

export const NumberFormat = classFor("NumberFormat", 0, true, (a, b) => new $$NumberFormat(a, b), { format: (it, a) => it.format(a), formatRange: (it, a, b) => it.formatRange(a, b), formatRangeToParts: (it, a, b) => it.formatRangeToParts(a, b), formatToParts: (it, a) => it.formatToParts(a), resolvedOptions: (it) => it.resolvedOptions() }, "format");
export const PluralRules = classFor("PluralRules", 0, false, (a, b) => new $$PluralRules(a, b), { select: (it, a) => it.select(a), selectRange: (it, a, b) => it.selectRange(a, b), resolvedOptions: (it) => it.resolvedOptions() });
