"use dough";
import { classFor } from "./intl-classes.ts";

export const DateTimeFormat = classFor("DateTimeFormat", 0, true, (a, b) => new $$DateTimeFormat(a, b), { format: (it, a) => it.format(a), formatRange: (it, a, b) => it.formatRange(a, b), formatRangeToParts: (it, a, b) => it.formatRangeToParts(a, b), formatToParts: (it, a) => it.formatToParts(a), resolvedOptions: (it) => it.resolvedOptions() }, "format");
