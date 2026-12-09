"use on demand";
"use among threads";
import { type Bytes, cut } from "../../../rust/bytes.ts";
import { ch } from "dough";
import { wtf8CodepointAt } from "../../bun-core/string/immutable/wtf8-text.ts";
import { isUpperCase } from "../utils/text.ts";

/** `isFirstLetterCapitalized`. A first character without case counts as capitalized: `_`, `$x`, `1`. */
export function isFirstLetterCapitalized(word: Bytes | null): boolean {
  if (!(word !== null && word.length !== 0)) return false;
  let at = 0;
  for (const item of word) {
    if (item !== ch("_")) break;
    at++;
  }
  const [firstLetter, size]: [u32, usize] = wtf8CodepointAt(word, at);
  // For a character outside the BMP, `charAt(0)` is half of a surrogate pair, which has no case.
  if (firstLetter > 0xffff) return true;
  const to = at + size;
  return at <= to && to <= word.length && isUpperCase(cut(word, at, to));
}
