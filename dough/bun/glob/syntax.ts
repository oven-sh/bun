import { ch } from "dough";
import { countWhileBack } from "../rust/core.ts";

/**
 * Returns true if `text` has an unescaped `@(`, `+(` or `!(`.
 * The other two extglob prefixes, `?` and `*`, are glob syntax on their own.
 */
export function hasExtglobPrefix(text: Uint8Array): boolean {
  let from: usize = 0;
  for (;;) {
    const paren = text.indexOf(ch("("), from);
    if (paren < 0) break;
    if (paren > 0 && (text[paren - 1] === ch("@") || text[paren - 1] === ch("+") || text[paren - 1] === ch("!"))) {
      const before = text.subarray(0, paren - 1);
      const backslashes = countWhileBack(before, it => it === ch("\\"));
      if (backslashes % 2 === 0) return true;
    }
    from = paren + 1;
  }
  return false;
}
