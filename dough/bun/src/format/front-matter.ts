"use on demand";
"use among threads";
import { fourBytes } from "../../rust/buf.ts";
import { type Bytes, cut, isText, startsWithText } from "../../rust/bytes.ts";
import { letters } from "dough";
import { contains, indexOf, indexOfCharUsize, split } from "../bun-core/string/immutable.ts";
import { trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../bun-core/string/immutable/whitespace.ts";

/** `---`, a language, lines, `---`. The ranges are offsets into the text that starts with it. */
export class FrontMatter implements Value {
  constructor(
    /** The offset just after the closing delimiter. */
    readonly end: usize,
    /** The text after the opening delimiter, with surrounding whitespace trimmed. */
    readonly explicitLanguage: [usize, usize],
    readonly value: [usize, usize],
  ) {}
}

/**
 * True if a line of the front matter `raw` has `---` after whitespace. Formatting could move that `---` to the start
 * of the line, where it would end the front matter. Prettier formats it anyway. Here it's kept verbatim.
 */
export function hasIndentedDelimiter(raw: Bytes): boolean {
  if (!contains(raw, letters(" ---"))) return false;
  const iterator = split(raw, letters("\n"));
  let found: boolean = false;
  let count = 0;
  for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
    if (!(count++ >= 1)) continue;
    if (startsWithText(line, " ") && startsWithText(trimJsWhitespaceStart(line), "---")) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * `text.trimEnd()`, except that it keeps spaces and tabs at the end of the last line. In YAML they can be the end of a
 * block scalar, and so part of a value. Prettier trims them.
 */
export function trimEndToLastLine(text: Bytes): Bytes {
  const end = trimJsWhitespaceEnd(text).length;
  let count = 0;
  for (let i = end; i < text.length; i++) {
    const byte = text[i];
    if (!(byte === 32 || byte === 9)) break;
    count++;
  }
  return cut(text, 0, end + count);
}

/**
 * A delimiter is exactly three characters: `----` is a thematic break in Markdown. Prettier and oxfmt treat its first
 * three characters as the delimiter, so the fourth dash of a closing line becomes the start of the content after the
 * front matter.
 */
export function parse(text: Bytes): FrontMatter | null {
  if (3 > text.length) return null;
  const it = cut(text, 0, 3);
  const delimiter = isText(it, "---") || isText(it, "+++") ? cut(text, 0, 3) : null;
  if (delimiter === null) return null;
  if (3 < text.length && text[3] === delimiter[0]) return null;
  const index = indexOfCharUsize(cut(text, 3), 10);
  if (index === null) return null;
  const firstLineBreak = 3 + index;
  const firstLine = cut(text, 3, firstLineBreak);
  const languageStart = 3 + (firstLine.length - trimJsWhitespaceStart(firstLine).length);
  const language = trimJsWhitespaceEnd(trimJsWhitespaceStart(firstLine));
  const isYaml = isText(delimiter, "---") && (language.length === 0 || isText(language, "yaml"));
  const f = (needle: Bytes): usize | null => {
    let from: usize = firstLineBreak;
    for (;;) {
      const index = indexOf(cut(text, from), needle);
      if (index === null) return null;
      const at = from + index;
      const at2 = at + 4;
      if (!(at2 < text.length && text[at2] === needle[3])) return at;
      from = at + 4;
    }
  };
  const f2 = f(fourBytes(10, delimiter[0], delimiter[1], delimiter[2]));
  let endDelimiter: usize | null;
  if (f2 !== null) {
    endDelimiter = f2;
  } else {
    const f2 = (needle: Bytes): usize | null => {
      let from: usize = firstLineBreak;
      for (;;) {
        const index = indexOf(cut(text, from), needle);
        if (index === null) return null;
        const at = from + index;
        const at2 = at + 4;
        if (!(at2 < text.length && text[at2] === needle[3])) return at;
        from = at + 4;
      }
    };
    const f22 = f2(letters("\n..."));
    endDelimiter = f22 !== null && isYaml ? f22 : null;
  }
  if (endDelimiter === null) return null;
  return new FrontMatter(
    endDelimiter + 4,
    [languageStart, languageStart + language.length],
    [Math.min(firstLineBreak + 1, endDelimiter), endDelimiter],
  );
}
