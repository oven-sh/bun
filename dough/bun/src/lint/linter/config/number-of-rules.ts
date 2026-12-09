"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import type { RuleSetting } from "./merge.ts";

/**
 * Two settings apply to the same rule if they have the same key. A JavaScript plugin's rule can have the same name as
 * a built-in one: see `mergeRules`.
 */
export function key(it: Pinned<RuleSetting>): [Bytes, boolean] {
  return [it.id, it.builtinPlugin !== null];
}
