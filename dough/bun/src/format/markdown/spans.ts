"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, cut, isAsciiAlphanumeric, isAsciiDigit, isAsciiLetter, startsWithText } from "../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { pinned } from "../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { containsChar, indexOf, indexOfCharUsize, split } from "../../bun-core/string/immutable.ts";
import { CharacterClass, classify, unescape } from "./strings.ts";
import { firstChar } from "../text.ts";

function isSpace(byte: u8): boolean {
  "use inline";
  if (byte === 32 || byte === 9) return true;
  return false;
}

function spansIsAsciiControl(byte: u8): boolean {
  "use inline";
  return byte < 32 || byte === 127;
}

function skipSpaces(bytes: Bytes, index: usize): usize {
  "use inline";
  for (;;) {
    if (!(index < bytes.length && isSpace(bytes[index]))) break;
    index++;
  }
  return index;
}

/** A title without its lines' indentation. */
export function pushTitle(raw: Bytes, out: Pinned<Buf>): void {
  if (!containsChar(raw, 10)) {
    unescape(raw, out);
    return;
  }
  const stripped = pinned(new Buf(raw.length));
  const iterator = split(raw, letters("\n"));
  let count = 0;
  for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
    const i = count++;
    if (i > 0) stripped.push(10);
    stripped.add(i > 0 ? cut(line, skipSpaces(line, 0)) : line);
  }
  unescape(stripped.bytes(), out);
}

function classAt(bytes: Bytes, index: usize): CharacterClass {
  "use inline";
  const char = firstChar(cut(bytes, Math.min(index, bytes.length)));
  return classifyUnit(char !== null ? char[0] : null);
}

function classifyUnit(c: u32 | null): CharacterClass {
  "use inline";
  if (c !== null && c > 0xffff) return CharacterClass.Other;
  return classify(c);
}

function isWhitespaceAt(bytes: Bytes, index: usize): boolean {
  return classAt(bytes, index) === CharacterClass.Whitespace;
}

/** `tokenizeTrail`: true if the text at `index` is punctuation at the end of a link, which isn't part of it. */
function isTrail(bytes: Bytes, index: usize): boolean {
  for (;;) {
    if (
      index < bytes.length &&
      (bytes[index] === ch("!") ||
        bytes[index] === ch('"') ||
        bytes[index] === ch("'") ||
        bytes[index] === ch(")") ||
        bytes[index] === ch("*") ||
        bytes[index] === ch(",") ||
        bytes[index] === ch(".") ||
        bytes[index] === ch(":") ||
        bytes[index] === ch(";") ||
        bytes[index] === ch("?") ||
        bytes[index] === ch("_") ||
        bytes[index] === ch("~"))
    ) {
      index++;
    } else if (index < bytes.length && bytes[index] === ch("&")) {
      const from = index + 1;
      let count = 0;
      for (let i = from; i < bytes.length; i++) {
        if (!isAsciiLetter(bytes[i])) break;
        count++;
      }
      if (count === 0) return false;
      const at2 = index + 1 + count;
      if (!(at2 < bytes.length && bytes[at2] === ch(";"))) return false;
      index += count + 2;
    } else if (index < bytes.length && bytes[index] === ch("]")) {
      index++;
      if (index >= bytes.length || (index < bytes.length && (bytes[index] === 40 || bytes[index] === 91)) || isWhitespaceAt(bytes, index)) {
        return true;
      }
    } else {
      if ((index < bytes.length && bytes[index] === ch("<")) || index >= bytes.length) return true;
      return isWhitespaceAt(bytes, index);
    }
  }
}

/** `tokenizeDomain`: the end of the domain at `start`. */
function parseDomain(bytes: Bytes, start: usize): usize | null {
  let inLast: boolean = false;
  let inLastButOne: boolean = false;
  let hasData: boolean = false;
  let index: usize = start;
  for (;;) {
    const at = index;
    if (at < bytes.length && (bytes[at] === ch(".") || bytes[at] === ch("_"))) {
      const byte = bytes[at];
      if (isTrail(bytes, index)) break;
      if (byte === ch("_")) {
        inLast = true;
      } else {
        inLastButOne = inLast;
        inLast = false;
      }
      index++;
    } else {
      if (at >= bytes.length) break;
      const byte = bytes[at];
      const class_ = classAt(bytes, index);
      if (class_ === CharacterClass.Whitespace || (byte !== ch("-") && (class_ as CharacterClass) === CharacterClass.Punctuation)) break;
      hasData = true;
      const char = firstChar(cut(bytes, index));
      index += char !== null ? char[1] : 1;
    }
  }
  return !inLast && !inLastButOne && hasData ? index : null;
}

/** `tokenizePath`: the end of the path at `start`. */
function parsePath(bytes: Bytes, start: usize): usize {
  let open: usize = 0;
  let close: usize = 0;
  let index: usize = start;
  for (;;) {
    const at = index;
    if (at < bytes.length && bytes[at] === ch("(")) {
      open++;
      index++;
    } else if (at < bytes.length && bytes[at] === ch(")") && close < open) {
      close++;
      index++;
    } else if (
      at < bytes.length &&
      (bytes[at] === ch("!") ||
        bytes[at] === ch('"') ||
        bytes[at] === ch("&") ||
        bytes[at] === ch("'") ||
        bytes[at] === ch(")") ||
        bytes[at] === ch("*") ||
        bytes[at] === ch(",") ||
        bytes[at] === ch(".") ||
        bytes[at] === ch(":") ||
        bytes[at] === ch(";") ||
        bytes[at] === ch("<") ||
        bytes[at] === ch("?") ||
        bytes[at] === ch("]") ||
        bytes[at] === ch("_") ||
        bytes[at] === ch("~"))
    ) {
      const byte = bytes[at];
      if (isTrail(bytes, index)) return index;
      close += bitOf(byte === ch(")"));
      index++;
    } else {
      if (at >= bytes.length) return index;
      if (at < bytes.length && isWhitespaceAt(bytes, index)) return index;
      const char = firstChar(cut(bytes, index));
      index += char !== null ? char[1] : 1;
    }
  }
}

export function isGfmAtext(byte: u8): boolean {
  "use inline";
  return byte === 43 || byte === 45 || byte === 46 || byte === 95 || isAsciiAlphanumeric(byte);
}

/** `tokenizeEmailAutolink` */
export function parseEmailLiteral(bytes: Bytes, start: usize): usize | null {
  let count = 0;
  for (let i = start; i < bytes.length; i++) {
    if (!isGfmAtext(bytes[i])) break;
    count++;
  }
  if (count === 0) return null;
  const at = start + count;
  if (!(at < bytes.length && bytes[at] === ch("@"))) return null;
  let index: usize = start + count + 1;
  let hasData: boolean = false;
  let hasDot: boolean = false;
  for (;;) {
    done: {
      if (index < bytes.length && bytes[index] === ch(".")) {
        const at2 = index + 1;
        if (at2 < bytes.length && isAsciiAlphanumeric(bytes[at2])) {
          hasDot = true;
          break done;
        }
      }
      done2: {
        if (index < bytes.length) {
          const byte = bytes[index];
          if (byte === ch("-") || byte === ch("_") || isAsciiAlphanumeric(byte)) {
            hasData = true;
            break done2;
          }
        }
        break;
      }
    }
    index++;
  }
  return hasData && hasDot && isAsciiLetter(bytes[index - 1]) ? index : null;
}

/** `tokenizeWwwAutolink` */
export function parseWwwLiteral(bytes: Bytes, start: usize): usize | null {
  const to = start + 4;
  if (!(start <= to && to <= bytes.length)) return null;
  const prefix = cut(bytes, start, to);
  if (!eqIgnoreAsciiCase(prefix, letters("www.")) || bytes.length === start + 4) return null;
  const domain = parseDomain(bytes, start);
  if (domain === null) return null;
  return parsePath(bytes, domain);
}

/** `tokenizeProtocolAutolink` */
export function parseProtocolLiteral(bytes: Bytes, start: usize): usize | null {
  const rest = cut(bytes, start);
  let found: Bytes | null = null;
  for (const item of [letters("https://"), letters("http://")] as const) {
    if (rest.length >= item.length && eqIgnoreAsciiCase(cut(rest, 0, item.length), item)) {
      found = item;
      break;
    }
  }
  if (found === null) return null;
  const len = found.length;
  const after = start + len;
  if (after >= bytes.length) return null;
  const first = bytes[after];
  if (spansIsAsciiControl(first) || classAt(bytes, after) !== CharacterClass.Other) return null;
  const domain = parseDomain(bytes, after);
  if (domain === null) return null;
  return parsePath(bytes, domain);
}

/** `bytes` with each NUL replaced by `nul`. */
export function pushWithoutNul(bytes: Bytes, nul: Bytes, out: Pinned<Buf>): void {
  const iterator = split(bytes, letters("\u0000"));
  let count = 0;
  for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) {
    const i = count++;
    if (i > 0) out.add(nul);
    out.add(part);
  }
}

/** Prettier's `COMMENT_REGEX`, anywhere in `html`: `<!---->|<!---?[^>-](?:-?[^-])*-->` */
export function hasHtmlComment(html: Bytes): boolean {
  let from: usize = 0;
  for (;;) {
    const at = indexOf(cut(html, from), letters("<!--"));
    if (at === null) break;
    const start = from + at + 4;
    if (startsWithText(cut(html, start), "-->")) return true;
    // An optional dash, something that is neither `>` nor a dash, then no two dashes in a row before `-->`.
    const first = start + bitOf(start < html.length && html[start] === ch("-"));
    if (first < html.length) {
      const byte = html[first];
      if (!(byte === 62 || byte === 45)) {
        const dashes = indexOf(cut(html, first), letters("--"));
        if (dashes !== null && startsWithText(cut(html, first + dashes + 2), ">")) return true;
      }
    }
    from = start;
  }
  return false;
}

/** remark-math 3: the end of the `$ .. $` or `$$ .. $$` at `start`. */
export function findMathEnd(bytes: Bytes, start: usize): usize | null {
  const at = start + 1;
  const isDouble = at < bytes.length && bytes[at] === ch("$");
  let index: usize = start + 1 + bitOf(isDouble);
  const at2 = index;
  if (at2 < bytes.length && (bytes[at2] === 32 || bytes[at2] === 9)) return null;
  for (;;) {
    if (index >= bytes.length) break;
    const byte = bytes[index];
    const at2 = index + 1;
    const next = at2 < bytes.length ? bytes[at2] : null;
    if (byte === ch("$")) {
      const c = bytes[index - 1];
      if (!(c === 32 || c === 9) && !(next !== null && isAsciiDigit(next)) && (!isDouble || next === ch("$")))
        return index + 1 + bitOf(isDouble);
    }
    if (byte === ch("\\")) index++;
    index++;
  }
  return null;
}

/** The end of the run of exactly `size` `marker`s that closes code or math whose content starts at `from`. */
export function findClosingRun(bytes: Bytes, from: usize, marker: u8, size: usize): usize | null {
  for (;;) {
    if (from > bytes.length) return null;
    const index = indexOfCharUsize(cut(bytes, from), marker);
    if (index === null) return null;
    from += index;
    let count = 0;
    for (let i = from; i < bytes.length; i++) {
      if (bytes[i] !== marker) break;
      count++;
    }
    from += count;
    if (count === size) return from;
  }
}
