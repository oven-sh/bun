"use dough";
import { classFor } from "./intl-classes.ts";

export const ListFormat = classFor("ListFormat", 0, false, (a, b) => new $$ListFormat(a, b), { format: (it, a) => it.format(a), formatToParts: (it, a) => it.formatToParts(a), resolvedOptions: (it) => it.resolvedOptions() });
export const RelativeTimeFormat = classFor("RelativeTimeFormat", 0, false, (a, b) => new $$RelativeTimeFormat(a, b), { format: (it, a, b) => it.format(a, b), formatToParts: (it, a, b) => it.formatToParts(a, b), resolvedOptions: (it) => it.resolvedOptions() });
