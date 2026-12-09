"use on demand";
"use among threads";
import { Buf, twoBytes } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  cut,
  endsWithText,
  isAsciiDigit,
  isAsciiHexDigit,
  isAsciiLetter,
  isAsciiUpper,
  lower,
  startsWithText,
} from "../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { lastPositionFrom } from "../../../rust/lists.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { pinned } from "../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import {
  contains,
  containsAny,
  containsChar,
  immutableCountChar,
  indexOf,
  indexOfAny,
  indexOfCharUsize,
  isRegexpWordByte,
  lastIndexOfAny,
} from "../../bun-core/string/immutable.ts";
import { trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { PLACEHOLDER_START } from "../html/in-js.ts";
import { makeString } from "../text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";

/** The units in `css-units-list`, in their canonical case. */
const CSS_UNITS: Lasting<Bytes[]> = [
  letters("em"),
  letters("rem"),
  letters("ex"),
  letters("rex"),
  letters("cap"),
  letters("rcap"),
  letters("ch"),
  letters("rch"),
  letters("ic"),
  letters("ric"),
  letters("lh"),
  letters("rlh"),
  letters("vw"),
  letters("svw"),
  letters("lvw"),
  letters("dvw"),
  letters("vh"),
  letters("svh"),
  letters("lvh"),
  letters("dvh"),
  letters("vi"),
  letters("svi"),
  letters("lvi"),
  letters("dvi"),
  letters("vb"),
  letters("svb"),
  letters("lvb"),
  letters("dvb"),
  letters("vmin"),
  letters("svmin"),
  letters("lvmin"),
  letters("dvmin"),
  letters("vmax"),
  letters("svmax"),
  letters("lvmax"),
  letters("dvmax"),
  letters("cm"),
  letters("mm"),
  letters("Q"),
  letters("in"),
  letters("pt"),
  letters("pc"),
  letters("px"),
  letters("deg"),
  letters("grad"),
  letters("rad"),
  letters("turn"),
  letters("s"),
  letters("ms"),
  letters("Hz"),
  letters("kHz"),
  letters("dpi"),
  letters("dpcm"),
  letters("dppx"),
  letters("x"),
  letters("cqw"),
  letters("cqh"),
  letters("cqi"),
  letters("cqb"),
  letters("cqmin"),
  letters("cqmax"),
  letters("fr"),
];

function cssUnit(unit: Bytes): Bytes | null {
  "use inline";
  let found: Bytes | null = null;
  for (const item of CSS_UNITS) {
    if (eqIgnoreAsciiCase(item, unit)) {
      found = item;
      break;
    }
  }
  return found;
}

/** `printUnit` */
export function printUnit(unit: Bytes): Bytes {
  "use inline";
  return cssUnit(unit) ?? unit;
}

/**
 * `printCssNumber`: `printNumber`, then drop a trailing `.0`. `raw` is a number as matched by the value parsers or by
 * the regular expression in `adjustNumbers`.
 */
export function printCssNumber(raw: Bytes, out: Pinned<Buf>): void {
  if (raw.length === 1) {
    out.add(raw);
    return;
  }
  let sign: u8 | null;
  let rest: Bytes;
  if (raw.length >= 1 && (raw[0] === ch("+") || raw[0] === ch("-"))) {
    const rawSign = raw[0];
    const rest2 = cut(raw, 1);
    sign = rawSign;
    rest = rest2;
  } else {
    sign = null;
    rest = raw;
  }
  let count = 0;
  for (const item of rest) {
    if (!isAsciiDigit(item)) break;
    count++;
  }
  const integer = cut(rest, 0, count);
  const rest2 = cut(rest, count);
  let fraction: Bytes;
  let rest3: Bytes;
  if (rest2.length >= 1 && rest2[0] === ch(".")) {
    const rest = cut(rest2, 1);
    let count = 0;
    for (const item of rest) {
      if (!isAsciiDigit(item)) break;
      count++;
    }
    fraction = cut(rest, 0, count);
    rest3 = cut(rest, count);
  } else {
    fraction = NOTHING;
    rest3 = rest2;
  }
  let exponentSign: u8 | null;
  let exponent: Bytes;
  if (rest3.length >= 2 && (rest3[0] === ch("e") || rest3[0] === ch("E")) && (rest3[1] === ch("+") || rest3[1] === ch("-"))) {
    const sign = rest3[1];
    const exponent2 = cut(rest3, 2);
    exponentSign = sign;
    exponent = exponent2;
  } else if (rest3.length >= 1 && (rest3[0] === ch("e") || rest3[0] === ch("E"))) {
    const exponent2 = cut(rest3, 1);
    exponentSign = null;
    exponent = exponent2;
  } else {
    if (rest3.length >= 1) {
      // Not a number after all.
      out.add(mappedBytes(raw, lower).bytes());
      return;
    }
    exponentSign = null;
    exponent = NOTHING;
  }
  if (integer.length === 0 && fraction.length === 0) {
    out.add(mappedBytes(raw, lower).bytes());
    return;
  }
  if (sign !== null) out.push(sign);
  if (integer.length === 0) out.push(ch("0"));
  else out.add(integer);
  const lastPosition = lastPositionFrom(0, fraction.length, i => fraction[i] !== ch("0"));
  const fractionLen = lastPosition !== null ? lastPosition + 1 : 0;
  if (fractionLen > 0) {
    out.push(ch("."));
    out.add(cut(fraction, 0, fractionLen));
  }
  let count2 = 0;
  for (const item of exponent) {
    if (item !== ch("0")) break;
    count2++;
  }
  const exponent2 = cut(exponent, count2);
  if (exponent2.length !== 0) {
    out.push(ch("e"));
    if (exponentSign !== null && exponentSign === ch("-")) out.push(exponentSign);
    out.add(exponent2);
  }
}

/** Matches `/(["'])(?:(?!\1)[^\\]|\\.)*\1/s` at the start of `text` and returns the match's length. */
function stringLen(text: Bytes): usize | null {
  if (text.length === 0) return null;
  const b = text[0];
  const quote = b === 34 || b === 39 ? text[0] : null;
  if (quote === null) return null;
  let at: usize = 1;
  for (;;) {
    if (at >= text.length) return null;
    const byte = text[at];
    if (byte === ch("\\")) {
      if (at + 1 >= text.length) return null;
      at += 2;
    } else {
      if (byte === quote) return at + 1;
      at++;
    }
  }
}

/** Prettier's `printString`. `raw` includes its quotes. */
export function printString(raw: Bytes, singleQuote: boolean, out: Pinned<Buf>): void {
  const to = Math.max(raw.length - 1, 0);
  const content: Bytes = 1 <= to && to <= raw.length ? cut(raw, 1, to) : NOTHING;
  let preferred: u8;
  let alternate: u8;
  if (singleQuote) {
    preferred = ch("'");
    alternate = ch('"');
  } else {
    preferred = ch('"');
    alternate = ch("'");
  }
  const enclosingQuote = immutableCountChar(content, preferred) > immutableCountChar(content, alternate) ? alternate : preferred;
  if (raw.length > 0 && raw[0] === enclosingQuote) {
    out.add(raw);
    return;
  }
  makeString(content, enclosingQuote, out);
}

/** `adjustStrings` */
export function adjustStrings(value: Bytes, singleQuote: boolean): Cow<Bytes, Pinned<Buf>> {
  if (!containsAny(value, letters("\"'"))) return { kind: CowKind.Borrowed, value };
  const out = pinned(new Buf(value.length));
  let at: usize = 0;
  for (;;) {
    if (at >= value.length) break;
    const byte = value[at];
    const len = stringLen(cut(value, at));
    if (len !== null) {
      printString(cut(value, at, at + len), singleQuote, out);
      at += len;
    } else {
      out.push(byte);
      at++;
    }
  }
  return { kind: CowKind.Owned, value: out };
}

/** Matches `/(?:\d*\.\d+|\d+\.?)(?:e[+-]?\d+)?/i` at the start of `text` and returns the match's length. */
function numberLen(text: Bytes): usize | null {
  const from = 0 as usize;
  const all = from <= text.length ? cut(text, from) : NOTHING;
  let count = 0;
  for (const item of all) {
    if (!isAsciiDigit(item)) break;
    count++;
  }
  let holds: boolean = count < text.length && text[count] === ch(".");
  if (holds) {
    const from2 = count + 1;
    const all = from2 <= text.length ? cut(text, from2) : NOTHING;
    let count2 = 0;
    for (const item of all) {
      if (!isAsciiDigit(item)) break;
      count2++;
    }
    holds = count2 > 0;
  }
  let x: usize;
  if (holds) {
    const x2 = count + 1;
    const from2 = count + 1;
    const all = from2 <= text.length ? cut(text, from2) : NOTHING;
    let count2 = 0;
    for (const item of all) {
      if (!isAsciiDigit(item)) break;
      count2++;
    }
    x = x2 + count2;
  } else if (count > 0) {
    x = count + bitOf(count < text.length && text[count] === ch("."));
  } else {
    return null;
  }
  let len: usize = x;
  if (len < text.length && (text[len] === 101 || text[len] === 69)) {
    const at2 = len + 1;
    const sign = bitOf(at2 < text.length && (text[at2] === 43 || text[at2] === 45));
    const from2 = len + 1 + sign;
    const all = from2 <= text.length ? cut(text, from2) : NOTHING;
    let count = 0;
    for (const item of all) {
      if (!isAsciiDigit(item)) break;
      count++;
    }
    if (count > 0) len += 1 + sign + count;
  }
  return len;
}

/** `adjustNumbers` */
export function adjustNumbers(value: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (!value.some(x => isAsciiDigit(x))) return { kind: CowKind.Borrowed, value };
  // Digits inside a word belong to the word, so a value that's a single name stays as it is.
  let count = 0;
  for (const item of value) {
    if (item !== ch("-")) break;
    count++;
  }
  const name = cut(value, count);
  if (name.length > 0) {
    const b = name[0];
    if ((b === ch("_") || isAsciiLetter(b) || b >= 128) && name.every(x => isRegexpWordByte(x) || x === ch("-") || x >= 128)) {
      return { kind: CowKind.Borrowed, value };
    }
  }
  const out = pinned(new Buf(value.length));
  let from2: usize = 0;
  for (;;) {
    if (from2 >= value.length) break;
    const byte = value[from2];
    const len = stringLen(cut(value, from2));
    if (len !== null) {
      out.add(cut(value, from2, from2 + len));
      from2 += len;
      continue;
    }
    // `[$@]?[_a-z\u0080-￿][\w\u0080-￿-]*`, which backtracks as far as needed for a number to follow.
    const prefix = bitOf(byte === 36 || byte === 64);
    const at3 = from2 + prefix;
    if (at3 < value.length) {
      const b = value[at3];
      if (b === ch("_") || isAsciiLetter(b) || b >= 128) {
        const shortest = from2 + prefix + 1;
        let count = 0;
        for (let i = shortest; i < value.length; i++) {
          const b = value[i];
          if (!(isRegexpWordByte(b) || b === ch("-") || b >= 128)) break;
          count++;
        }
        const longest = shortest + count;
        const end = longest + 1;
        let numberStart: usize | null = null;
        for (let item = end - 1; item >= shortest; item--) {
          if (numberLen(cut(value, item)) !== null) {
            numberStart = item;
            break;
          }
        }
        let end2: usize;
        if (numberStart !== null) {
          const end = numberStart + (numberLen(cut(value, numberStart)) ?? 0);
          let count = 0;
          for (let i = end; i < value.length; i++) {
            const b = value[i];
            if (!isAsciiLetter(b)) break;
            count++;
          }
          end2 = end + count;
        } else {
          // No word that starts later inside this one is followed by a number either, so skip all of it.
          end2 = longest;
        }
        out.add(cut(value, from2, end2));
        from2 = end2;
        continue;
      }
    }
    const len2 = numberLen(cut(value, from2));
    if (len2 === null) {
      out.push(byte);
      from2++;
      continue;
    }
    const to = from2 + len2;
    const x = from2 + len2;
    const x2 = from2 + len2;
    const from = from2 + len2;
    let count = 0;
    for (let i = from; i < value.length; i++) {
      const b = value[i];
      if (!isAsciiLetter(b)) break;
      count++;
    }
    const number = cut(value, from2, to);
    const unit = cut(value, x, x2 + count);
    if (unit.length === 0 || eqIgnoreAsciiCase(unit, letters("n")) || cssUnit(unit) !== null) {
      printCssNumber(number, out);
      const unit2 = cssUnit(unit);
      if (unit2 !== null) out.add(unit2);
      else out.add(mappedBytes(unit, lower).bytes());
    } else {
      out.add(number);
      out.add(unit);
    }
    from2 += len2 + unit.length;
  }
  return { kind: CowKind.Owned, value: out };
}

/** `quoteAttributeValue` */
export function quoteAttributeValue(value: Cow<Bytes, Pinned<Buf>>, singleQuote: boolean): Cow<Bytes, Pinned<Buf>> {
  // `/^(?<value>.+?)\s+(?<flag>[a-z])$/i`, where `.` doesn't match a line break.
  const all = cowDeref_U8s(value);
  let flag: [usize, u8] | null;
  if (all.length > 0 && isAsciiLetter(all[all.length - 1])) {
    const before = cut(cowDeref_U8s(value), 0, cowDeref_U8s(value).length - 1);
    const unflagged = trimJsWhitespaceEnd(before);
    // Prettier turns `b\ c` into `"b\" c`. It turns `b\31 c`, which means `b1c`, into `"b\31" c`.
    const isEscaped = endsWithUnescapedBackslash(unflagged);
    const escapeWhitespaceLen = bitOf(isEscaped || endsWithHexEscape(unflagged));
    const isMatch =
      unflagged.length + escapeWhitespaceLen < before.length && unflagged.length !== 0 && indexOfAny(unflagged, letters("\n\r")) === null;
    flag = isMatch ? [unflagged.length + bitOf(isEscaped), all[all.length - 1]] : null;
  } else {
    flag = null;
  }
  const unflagged = cut(cowDeref_U8s(value), 0, flag !== null ? flag[0] : cowDeref_U8s(value).length);
  const hasQuotes = indexOfAny(unflagged, letters("\"'")) !== null;
  if (hasQuotes && flag === null) return value;
  const quote = singleQuote ? ch("'") : ch('"');
  const out = pinned(new Buf(cowDeref_U8s(value).length + 2));
  if (!hasQuotes) out.push(quote);
  out.add(unflagged);
  if (!hasQuotes) out.push(quote);
  if (flag !== null) {
    const flag2 = flag[1];
    out.add(twoBytes(ch(" "), flag2));
  }
  return { kind: CowKind.Owned, value: out };
}

/**
 * `value.toLowerCase()`, but only for ASCII letters, the only ones CSS treats as case-insensitive. Prettier turns a
 * Kelvin sign into `k`.
 */
export function toLowerCase(value: Bytes): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  if (value.some(x => isAsciiUpper(x))) return { kind: CowKind.Owned, value: mappedBytes(value, lower) };
  return { kind: CowKind.Borrowed, value };
}

/** `maybeToLowerCase` */
export function maybeToLowerCase(value: Bytes): Cow<Bytes, Pinned<Buf>> {
  // The last check is for the placeholder of a JavaScript template substitution. Prettier lowercases it and then
  // can't find it again.
  const keepsCase =
    containsAny(value, letters("$@#")) ||
    startsWithText(value, "%") ||
    startsWithText(value, "--") ||
    startsWithText(value, ":--") ||
    (containsChar(value, ch("(")) && containsChar(value, ch(")"))) ||
    (value.length > PLACEHOLDER_START.length && contains(value, PLACEHOLDER_START));
  if (keepsCase) return { kind: CowKind.Borrowed, value };
  return toLowerCase(value);
}

/**
 * True if `text` ends with a backslash that isn't escaped itself. If `text` is a whole value or all of an at-rule's
 * parameters, the backslash escapes whitespace that `postcss` split off as trailing whitespace, because anything else
 * would still be in `text`. That doesn't hold for a word of a value: `\@a` is split into `\` and `@a`.
 */
export function endsWithUnescapedBackslash(text: Bytes): boolean {
  if (!endsWithText(text, "\\")) return false;
  let count = 0;
  for (let i = text.length - 1; i >= 0; i--) {
    if (text[i] !== ch("\\")) break;
    count++;
  }
  return count % 2 === 1;
}

/**
 * True if `text` ends with `\` and one to six hex digits. One whitespace character after that is part of the escape:
 * `\31 0` means `10`.
 */
export function endsWithHexEscape(text: Bytes): boolean {
  let count = 0;
  for (let i = text.length - 1; i >= 0; i--) {
    if (!isAsciiHexDigit(text[i])) break;
    count++;
  }
  return count >= 1 && count <= 6 && endsWithUnescapedBackslash(cut(text, 0, text.length - count));
}

/**
 * Returns the offset of the first SCSS or Less `//` comment in `text` at or after `at`. Skips strings, `/* * /`
 * comments and unquoted `url()`s.
 */
export function nextLineComment(text: Bytes, at: usize): usize | null {
  for (;;) {
    if (at > text.length) return null;
    const found = indexOfAny(cut(text, at), letters("/\"'("));
    if (found === null) break;
    at += found;
    const quote = text[at];
    switch (quote) {
      case ch('"'):
      case ch("'"):
        at++;
        for (;;) {
          if (!(at < text.length && text[at] !== quote)) break;
          at += 1 + bitOf(text[at] === ch("\\"));
        }
        break;
      case ch("("):
        if (at >= 3 && eqIgnoreAsciiCase(cut(text, at - 3, at), letters("url"))) {
          const all = trimJsWhitespaceStart(cut(text, at + 1));
          if (!(all.length > 0 && (all[0] === 34 || all[0] === 39))) {
            const index = indexOfCharUsize(cut(text, at), ch(")"));
            if (index === null) return null;
            at += index;
            break;
          }
        }
        break;
      case ch("/"): {
        const at2 = at + 1;
        if (at2 < text.length && text[at2] === ch("*")) {
          const from = at + 2;
          if (from > text.length) return null;
          const index = indexOf(cut(text, from), letters("*/"));
          if (index === null) return null;
          at += 3 + index;
          break;
        }
        const at3 = at + 1;
        if (at3 < text.length && text[at3] === ch("/")) return at;
        break;
      }
    }
    at++;
  }
  return null;
}

/** Returns the offset of the `//` comment that `text` ends with. */
export function lineCommentAtEnd(text: Bytes): usize | null {
  let at: usize = 0;
  for (;;) {
    const start = nextLineComment(text, at);
    if (start === null) return null;
    const len = indexOfAny(cut(text, start), letters("\n\r"));
    if (len !== null) at = start + len;
    else return start;
  }
}

/** `lastLineHasInlineComment` */
export function lastLineHasInlineComment(value: Bytes): boolean {
  "use inline";
  const lastIndex = lastIndexOfAny(value, letters("\n\r"));
  const lastLineStart = lastIndex !== null ? lastIndex + 1 : 0;
  return contains(cut(value, lastLineStart), letters("//"));
}
