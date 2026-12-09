"use dough";
import { classFor } from "./intl-classes.ts";

export const Collator = classFor("Collator", 0, true, (a, b) => new $$Collator(a, b), { compare: (it, a, b) => it.compare(a, b), resolvedOptions: (it) => it.resolvedOptions() }, "compare");
