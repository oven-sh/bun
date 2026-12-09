"use on demand";
"use among threads";
import { type Bytes, startsWithText } from "../../../rust/bytes.ts";
import { isJsWhitespace } from "../../bun-core/string/immutable/whitespace.ts";
import { charAndSize } from "../../bun-core/string/index.ts";

/** Longer names come before their prefixes. */
const DIRECTIVES: Lasting<string[]> = [
  "eslint-disable-next-line",
  "eslint-disable-line",
  "eslint-disable",
  "eslint-enable",
  "eslint-env",
  "eslint",
  "exported",
  "globals",
  "global",
];

/**
 * ESLint's `directivesPattern`. Returns the first group of `directivesPattern.exec(text)`: the
 * directive that `text`, a comment's trimmed value, starts with. `directivesPattern.test(text)` is
 * `.isSome()`.
 */
export function matchDirectivesPattern(text: Bytes): string | null {
  if (!(text.length > 0 && (text[0] === 101 || text[0] === 103))) return null;
  let found: string | null = null;
  for (const item of DIRECTIVES) {
    if (startsWithText(text, item)) {
      const andSize = charAndSize(text, item.length);
      if (andSize[1] === 0 || isJsWhitespace(andSize[0] >>> 0)) {
        found = item;
        break;
      }
    }
  }
  return found;
}
