"use on demand";
"use among threads";
import { NoDuplicateKeys } from "./rules/no-duplicate-keys.ts";
import { NoEmptyKeys } from "./rules/no-empty-keys.ts";
import { NoUnnormalizedKeys } from "./rules/no-unnormalized-keys.ts";
import { NoUnsafeValues } from "./rules/no-unsafe-values.ts";
import { SortKeys } from "./rules/sort-keys.ts";
import { TopLevelInterop } from "./rules/top-level-interop.ts";
import type { Document } from "./tree.ts";
import type { RuleEntry } from "../runner.ts";
import { RuleOf } from "../../model/lint/runner.ts";

/** Sorted by name. */
export const RULES: Lasting<RuleEntry[]> = [
  new RuleOf<typeof NoDuplicateKeys, Document>(NoDuplicateKeys),
  new RuleOf<typeof NoEmptyKeys, Document>(NoEmptyKeys),
  new RuleOf<typeof NoUnnormalizedKeys, Document>(NoUnnormalizedKeys),
  new RuleOf<typeof NoUnsafeValues, Document>(NoUnsafeValues),
  new RuleOf<typeof SortKeys, Document>(SortKeys),
  new RuleOf<typeof TopLevelInterop, Document>(TopLevelInterop),
];
