"use on demand";
"use among threads";
import { type Bytes, cut } from "../../../rust/bytes.ts";
import { ch } from "dough";
import { immutableLastIndexOfChar } from "../../bun-core/string/immutable.ts";
import { SYMBOL_NAME_PREFIX, type SemaAtom } from "../atom.ts";
import type { Checker } from "./flow.ts";
import { atoms } from "./index.ts";

/** The assumed number of digits in an id. */
const ASSUMED_DIGITS: usize = 4;

/** `name` without the id, if a `unique symbol` names the property: `\xFE@description`. */
function checkerDescribed(self: Checker, name: SemaAtom): Bytes | null {
  if (!atoms(self).isSymbolName(name)) return null;
  const text = atoms(self).bytes(name);
  // In this checker the name of `[Symbol.iterator]` has no id.
  const at = immutableLastIndexOfChar(text, ch("@"));
  return at !== null && at >= SYMBOL_NAME_PREFIX.length ? cut(text, 0, at) : text;
}

/** `len(symbol.Name)` for a property that a `unique symbol` names. */
export function lengthOfLateBoundName(self: Checker, name: SemaAtom): usize | null {
  "use inline";
  const nameDescribed = checkerDescribed(self, name);
  if (nameDescribed === null) return null;
  const described = nameDescribed.length + 1;
  return described + ASSUMED_DIGITS;
}
