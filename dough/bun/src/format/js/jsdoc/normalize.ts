"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripSuffix, twoBytes } from "../../../../rust/buf.ts";
import {
  type Bytes,
  bytesOf,
  cut,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiBlank,
  isAsciiDigit,
  isAsciiLower,
  isSame,
  isText,
  startsWithText,
  upper,
} from "../../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { isAscii } from "../../../../rust/highway.ts";
import { isAlphabeticChar, isWhitespaceChar } from "../../../../rust/texts.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { replaceOwned } from "../../../bun-core/index.ts";
import { isIdentifier } from "../../../bun-core/string/identifier.ts";
import {
  contains,
  containsChar,
  immutableCountChar,
  indexOf,
  indexOfAny,
  indexOfCharUsize,
  split,
} from "../../../bun-core/string/immutable.ts";
import {
  trimUnicodeWhitespace,
  trimUnicodeWhitespaceEnd,
  trimUnicodeWhitespaceStart,
} from "../../../bun-core/string/immutable/whitespace.ts";
import { parseIndex, pushNumber } from "./text.ts";
import { QuoteStyle } from "../../options.ts";
import type { Stack } from "../../stack.ts";
import { firstChar, lastChar } from "../../text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";

/** Returns the canonical name for a tag's synonyms: prettier-plugin-jsdoc's `TAGS_SYNONYMS`. */
export function normalizeTagKind(kind: Bytes): Bytes {
  if (isText(kind, "return")) return letters("returns");
  if (isText(kind, "arg") || isText(kind, "argument") || isText(kind, "params")) return letters("param");
  if (isText(kind, "yield")) return letters("yields");
  if (isText(kind, "prop")) return letters("property");
  if (isText(kind, "constructor")) return letters("class");
  if (isText(kind, "const")) return letters("constant");
  if (isText(kind, "desc")) return letters("description");
  if (isText(kind, "host")) return letters("external");
  if (isText(kind, "fileoverview") || isText(kind, "overview")) return letters("file");
  if (isText(kind, "emits")) return letters("fires");
  if (isText(kind, "func") || isText(kind, "method")) return letters("function");
  if (isText(kind, "var")) return letters("member");
  if (isText(kind, "virtual")) return letters("abstract");
  if (isText(kind, "exception")) return letters("throws");
  if (isText(kind, "examples")) return letters("example");
  if (isText(kind, "hidden")) return letters("ignore");
  return kind;
}

/** Returns the index of the `*` that closes the emphasis opened by the `*` at `opener`. */
function findEmphasisEnd(bytes: Bytes, opener: usize): usize | null {
  const len = bytes.length;
  let j: usize = opener + 1;
  while (j < len) {
    if (bytes[j] === ch("`")) {
      // Skip inline code.
      j++;
      while (j < len && bytes[j] !== ch("`")) j++;
      if (j < len) j++;
      continue;
    }
    if (bytes[j] === ch("*")) {
      const at = j + 1;
      if (at < bytes.length && bytes[at] === ch("*")) {
        j += 2;
        continue;
      }
    }
    if (bytes[j] === ch("*") && j > opener + 1 && !isAsciiBlank(bytes[j - 1])) return j;
    j++;
  }
  return null;
}

/** `__text__` becomes `**text**`, `*text*` becomes `_text_`. */
export function normalizeMarkdownEmphasis(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (!contains(text, letters("__")) && !containsChar(text, ch("*"))) return { kind: CowKind.Borrowed, value: text };
  const bytes = pinned(Buf.of(text));
  const len = bytes.length;
  let hasChanged: boolean = false;
  let inCode: boolean = false;
  let i: usize = 0;
  while (i < len) {
    if (bytes.room[i] === ch("`")) {
      inCode = !inCode;
    } else {
      if (!inCode && bytes.room[i] === ch("_")) {
        const at = i + 1;
        if (at < bytes.length && bytes.room[at] === ch("_")) {
          bytes.room[i] = ch("*");
          bytes.room[i + 1] = ch("*");
          hasChanged = true;
          i++;
        }
      }
    }
    i++;
  }
  inCode = false;
  i = 0;
  while (i < len) {
    if (bytes.room[i] === ch("`")) {
      inCode = !inCode;
      i++;
      continue;
    }
    if (inCode || bytes.room[i] !== ch("*")) {
      i++;
      continue;
    }
    const at = i + 1;
    if (at < bytes.length && bytes.room[at] === ch("*")) {
      i += 2;
      continue;
    }
    // It opens emphasis if it's followed by something other than whitespace.
    const at2 = i + 1;
    if (at2 < bytes.length && !isAsciiBlank(bytes.room[at2])) {
      const closer = findEmphasisEnd(bytes.bytes(), i);
      if (closer !== null) {
        bytes.room[i] = ch("_");
        bytes.room[closer] = ch("_");
        hasChanged = true;
        i = closer;
      }
    }
    i++;
  }
  if (hasChanged) return { kind: CowKind.Owned, value: bytes };
  return { kind: CowKind.Borrowed, value: text };
}

/**
 * Capitalizes the first letter if it's an ASCII letter, except in code or a URL. Any number of leading `- ` is skipped
 * first.
 */
export function capitalizeFirst(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (
    text.length === 0 ||
    startsWithText(text, "`") ||
    (7 <= text.length && eqIgnoreAsciiCase(cut(text, 0, 7), letters("http://"))) ||
    (8 <= text.length && eqIgnoreAsciiCase(cut(text, 0, 8), letters("https://")))
  ) {
    return { kind: CowKind.Borrowed, value: text };
  }
  let remaining: Bytes = text;
  for (;;) {
    const rest: Bytes | null = stripPrefix(remaining, "- ");
    if (rest === null) break;
    remaining = rest;
  }
  const prefixLen = text.length - remaining.length;
  if (prefixLen > 0) {
    const cow: Cow<Bytes, Pinned<Buf>> = capitalizeFirst(remaining);
    if (cow.kind === CowKind.Borrowed) {
      return { kind: CowKind.Borrowed, value: text };
    }
    const capitalized = cow.value;
    return { kind: CowKind.Owned, value: pinned(concat(cut(text, 0, prefixLen), capitalized.bytes())) };
  }
  if (text.length > 0) {
    const first = text[0];
    if (isAsciiLower(first)) {
      const result = pinned(Buf.of(text));
      result.room[0] = upper(first);
      return { kind: CowKind.Owned, value: result };
    }
  }
  return { kind: CowKind.Borrowed, value: text };
}

/** `text.replace(/([\w\p{L}])$/u, "$1.")` */
export function appendTrailingDot(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  const char = lastChar(text);
  if (char !== null) {
    const last = char[0];
    if (isAlphabeticChar(last) || isAsciiDigit(last) || last === ch("_")) {
      return { kind: CowKind.Owned, value: pinned(concat(text, letters("."))) };
    }
  }
  return { kind: CowKind.Borrowed, value: text };
}

/**
 * Joins a multiline type into one text: strips the `*` at the start of each line and replaces the line breaks with
 * `separator`.
 */
function stripStars(text: Bytes, separator: u8): Buf {
  const result = pinned(new Buf(text.length));
  const hasLastLineBreak = endsWithText(text, "\n");
  const count = text.length === 0 ? 0 : immutableCountChar(text, 10) + bitOf(!hasLastLineBreak);
  const iterator = split(text, letters("\n"));
  let count2 = 0;
  let count3 = 0;
  let count4 = 0;
  while (count4 < count) {
    const iteratorLine = iterator.iteratorNext();
    if (iteratorLine === null) break;
    count4++;
    const i = count3++;
    const x = i + 1 < count || hasLastLineBreak;
    const i2 = count2++;
    const line = x ? (stripSuffix(iteratorLine, "\r") ?? iteratorLine) : iteratorLine;
    if (i2 === 0) {
      result.add(line);
      continue;
    }
    result.push(separator);
    const trimmed = trimUnicodeWhitespaceStart(line);
    const rest = stripPrefix(trimmed, "*");
    result.add(rest !== null ? (stripPrefix(rest, " ") ?? rest) : trimmed);
  }
  return result.moved();
}

export function stripJsdocStarsPreserveNewlines(text: Bytes): Buf {
  if (containsChar(text, 10)) return stripStars(text, 10);
  return Buf.of(text);
}

/**
 * prettier-plugin-jsdoc's `convertToModernType`: `?Type` and `Type?` become `Type | null`, `*` becomes `any`,
 * `Array<T>` becomes `T[]`, `Foo.<T>` becomes `Foo<T>`, and the quotes in `import()` follow `quote_style`.
 */
export function normalizeType(typeStr: Bytes, quoteStyle: QuoteStyle, stack: Pinned<Stack>): Cow<Bytes, Pinned<Buf>> {
  return normalizeTypeImpl(typeStr, quoteStyle, stack);
}

/** Same, but keeps the quotes, for `@type`, `@typedef` and `@satisfies`. */
export function normalizeTypePreserveQuotes(typeStr: Bytes, stack: Pinned<Stack>): Cow<Bytes, Pinned<Buf>> {
  return normalizeTypeImpl(typeStr, null, stack);
}

function normalizeTypeImpl(typeStr: Bytes, quoteStyle: QuoteStyle | null, stack: Pinned<Stack>): Cow<Bytes, Pinned<Buf>> {
  if (containsChar(typeStr, 10)) {
    const stripped = pinned(stripStars(typeStr, ch(" ")));
    const typeImpl = normalizeTypeImpl(stripped.bytes(), quoteStyle, stack);
    const buf: Pinned<Buf> = typeImpl.kind === CowKind.Borrowed ? Buf.of(typeImpl.value) : typeImpl.value;
    return { kind: CowKind.Owned, value: buf };
  }
  const trimmed = trimUnicodeWhitespace(typeStr);
  if (isAlreadyNormalized(trimmed)) {
    return { kind: CowKind.Borrowed, value: trimmed };
  }
  const transformed = pinned(withoutStrings(typeStr, it => normalizeTypeInner(it, stack)));
  let unquoted: Pinned<Buf>;
  if (quoteStyle !== null) {
    const quoted = normalizeTypeQuotes(transformed.bytes(), quoteStyle);
    const objectPropertyNames = unquoteObjectPropertyNames(cowDeref_U8s(quoted));
    const buf: Pinned<Buf> = objectPropertyNames.kind === CowKind.Borrowed ? Buf.of(objectPropertyNames.value) : objectPropertyNames.value;
    unquoted = buf;
  } else {
    unquoted = transformed;
  }
  const objectCommas = fixObjectCommas(unquoted.bytes());
  const buf: Pinned<Buf> = objectCommas.kind === CowKind.Borrowed ? Buf.of(objectCommas.value) : objectCommas.value;
  return { kind: CowKind.Owned, value: buf };
}

/** `withoutStrings`: `transform` sees `String$N$` in place of each string. */
function withoutStrings(typeStr: Bytes, transform: (a: Bytes) => Pinned<Buf>): Buf {
  if (indexOfAny(typeStr, letters("'\"")) === null) {
    // A template literal type is left as is.
    if (containsChar(typeStr, ch("`"))) return Buf.of(typeStr);
    return transform(typeStr).moved();
  }
  const originals = pinned(new Vec<Bytes>());
  const modified = pinned(new Buf(typeStr.length));
  const len = typeStr.length;
  let i: usize = 0;
  while (i < len) {
    const quote = typeStr[i];
    if (quote !== ch('"') && quote !== ch("'")) {
      modified.push(quote);
      i++;
      continue;
    }
    const start = i;
    i++;
    while (i < len) {
      if (typeStr[i] === ch("\\")) {
        i += i + 1 < len ? 2 : 1;
        continue;
      }
      i++;
      if (typeStr[i - 1] === quote) break;
    }
    modified.addShort(0x24676e69727453n, 7);
    pushNumber(modified, originals.length);
    modified.push(ch("$"));
    originals.push(cut(typeStr, start, Math.min(i, len)));
  }
  if (containsChar(modified.bytes(), ch("`"))) return Buf.of(typeStr);
  const result = transform(modified.bytes());
  // Put the strings back.
  const restored = pinned(new Buf(result.length));
  let rest = result.bytes();
  for (;;) {
    const at = indexOf(rest, PREFIX);
    if (at === null) break;
    const after = cut(rest, at + PREFIX.length);
    let count = 0;
    for (const item of after) {
      if (!isAsciiDigit(item)) break;
      count++;
    }
    let bytes: Bytes | null | undefined;
    if (count > 0 && count < after.length && after[count] === ch("$")) {
      const index = parseIndex(cut(after, 0, count));
      bytes = index !== null ? (index < originals.length ? originals.room[index] : null) : null;
    } else {
      bytes = undefined;
    }
    const original = bytes !== undefined ? bytes : null;
    if (original !== null) {
      restored.add(cut(rest, 0, at));
      restored.add(original);
      rest = cut(after, count + 1);
    } else {
      restored.add(cut(rest, 0, at + 1));
      rest = cut(rest, at + 1);
    }
  }
  restored.add(rest);
  return restored.moved();
}

const PREFIX: Bytes = bytesOf("String$");

function normalizeTypeInner(typeStr: Bytes, stack: Pinned<Stack>): Buf {
  if (!stack.hasRoom()) return Buf.of(typeStr);
  const char = containsChar(typeStr, ch("*"));
  const replaced: Cow<Bytes, Pinned<Buf>> = char
    ? { kind: CowKind.Owned, value: replaceOwned(typeStr, letters("*"), letters(" any ")) }
    : { kind: CowKind.Borrowed, value: typeStr };
  const trimmed: Bytes = trimUnicodeWhitespace(cowDeref_U8s(replaced));
  if ((startsWithText(trimmed, '"') && endsWithText(trimmed, '"')) || (startsWithText(trimmed, "'") && endsWithText(trimmed, "'")))
    return Buf.of(trimmed);
  // `... type`
  const stripped = stripPrefix(trimmed, "...");
  if (stripped !== null) {
    const rest = trimUnicodeWhitespaceStart(stripped);
    if (rest.length === 0) return Buf.of(trimmed);
    const normalized = pinned(normalizeTypeInner(rest, stack));
    if (needsParensForUnion(normalized.bytes())) return concat(letters("...("), normalized.bytes(), letters(")"));
    return concat(letters("..."), normalized.bytes());
  }
  // `?Type`
  const rest = stripPrefix(trimmed, "?");
  if (rest !== null) {
    const inner = trimUnicodeWhitespace(rest);
    if (inner.length !== 0) {
      const buffer = pinned(normalizeTypeCore(inner, stack));
      return concat(buffer.bytes(), letters(" | null"));
    }
  }
  // `Type?`
  const inner = stripSuffix(trimmed, "?");
  if (inner !== null && !containsQuotes(trimmed) && inner.length !== 0 && !containsChar(inner, ch("?"))) {
    const buffer = pinned(normalizeTypeCore(inner, stack));
    return concat(buffer.bytes(), letters(" | null"));
  }
  return normalizeTypeCore(trimmed, stack);
}

/** Normalizes arrays, the dots before `<`, and whitespace. Each member of a union is handled separately. */
function normalizeTypeCore(typeStr: Bytes, stack: Pinned<Stack>): Buf {
  const trimmed = trimUnicodeWhitespace(typeStr);
  const parts = pinned(splitAtTopLevelPipe(trimmed));
  if (parts.length > 1) {
    const normalized = mappedList<Bytes, Pinned<Buf>>(parts.all(), item => normalizeTypeCore(trimUnicodeWhitespace(item), stack));
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const item of normalized.all()) {
      if (!isFirst) buf.addShort(0x207c20n, 3);
      isFirst = false;
      buf.add(item.bytes());
    }
    return buf.moved();
  }
  const closureDotGenerics = removeClosureDotGenerics(trimmed);
  const buf: Pinned<Buf> = closureDotGenerics.kind === CowKind.Borrowed ? Buf.of(closureDotGenerics.value) : closureDotGenerics.value;
  let converted: Pinned<Buf> = buf;
  for (;;) {
    const next = replaceOneArrayPattern(converted.bytes(), stack);
    if (next === null) break;
    converted = next;
  }
  // The result will be discarded anyway.
  if (stack.getRanOut()) return converted.moved();
  const typeWhitespace = normalizeTypeWhitespace(converted.bytes());
  const typeWhitespaceBuf: Pinned<Buf> = typeWhitespace.kind === CowKind.Borrowed ? Buf.of(typeWhitespace.value) : typeWhitespace.value;
  return typeWhitespaceBuf.moved();
}

/** Turns one `Array<T>` in `type_str` into `T[]`. Returns `None` if there is none. */
function replaceOneArrayPattern(typeStr: Bytes, stack: Pinned<Stack>): Pinned<Buf> | null {
  if (stack.getRanOut()) return null;
  let searchStart: usize = 0;
  for (;;) {
    const found = indexOf(cut(typeStr, searchStart), letters("Array"));
    if (found === null) break;
    const pos = searchStart + found;
    searchStart = pos + 5;
    if (pos > 0) {
      const prev = typeStr[pos - 1];
      if (isAsciiAlphanumeric(prev) || prev === ch("_") || prev === ch("$") || prev > 127) continue;
    }
    const afterArray = cut(typeStr, pos + 5);
    let innerStart: usize;
    if (startsWithText(afterArray, ".<")) {
      innerStart = pos + 7;
    } else if (startsWithText(afterArray, "<")) {
      innerStart = pos + 6;
    } else {
      continue;
    }
    const endOffset = findMatchingCloseAngle(cut(typeStr, innerStart));
    if (endOffset === null) continue;
    const inner = pinned(normalizeTypeInner(cut(typeStr, innerStart, innerStart + endOffset), stack));
    if (stack.getRanOut()) return null;
    const after = cut(typeStr, innerStart + endOffset + 1);
    return needsParensForArray(inner.bytes())
      ? concat(cut(typeStr, 0, pos), letters("("), inner.bytes(), letters(")[]"), after)
      : concat(cut(typeStr, 0, pos), inner.bytes(), letters("[]"), after);
  }
  return null;
}

/** Returns the index of the `>` that closes the `<` before `text`. */
function findMatchingCloseAngle(text: Bytes): usize | null {
  let depth: i32 = 1;
  for (let i = 0; i < text.length; i++) {
    const byte = text[i];
    if (byte === ch("<")) {
      depth = (depth + 1) | 0;
    } else if (byte === ch(">") && (i === 0 || text[i - 1] !== ch("="))) {
      // Not the `>` of `=>`.
      depth = (depth - 1) | 0;
      if (depth === 0) return i;
    }
  }
  return null;
}

/** Splits `type_str` at each `|` that isn't inside brackets of any kind. */
function splitAtTopLevelPipe(typeStr: Bytes): Vec<Bytes> {
  const parts = pinned(new Vec<Bytes>());
  let depth: i32 = 0;
  let start: usize = 0;
  for (let i = 0; i < typeStr.length; i++) {
    const byte = typeStr[i];
    switch (byte) {
      case ch("("):
      case ch("<"):
      case ch("["):
      case ch("{"):
        depth = (depth + 1) | 0;
        continue;
      case ch(")"):
      case ch("]"):
      case ch("}"):
        depth = (depth - 1) | 0;
        continue;
      case ch(">"):
        if (i === 0 || typeStr[i - 1] !== ch("=")) {
          depth = (depth - 1) | 0;
          continue;
        }
        break;
      case ch("|"):
        if (depth === 0) {
          parts.push(cut(typeStr, start, i));
          start = i + 1;
          continue;
        }
        break;
    }
  }
  parts.push(cut(typeStr, start));
  return parts.moved();
}

/** True if `trimmed` ends with the `=` of Closure's optional types. */
function hasOptionalSuffix(trimmed: Bytes): boolean {
  "use inline";
  return endsWithText(trimmed, "=") && !containsQuotes(trimmed);
}

/** For `@returns`, `@yields` and `@throws`: `type=` is `type | undefined`. */
export function normalizeTypeReturn(typeStr: Bytes, quoteStyle: QuoteStyle, stack: Pinned<Stack>): Cow<Bytes, Pinned<Buf>> {
  const trimmed = trimUnicodeWhitespace(typeStr);
  if (hasOptionalSuffix(trimmed) && trimmed.length > 1) {
    const normalized = normalizeType(cut(trimmed, 0, trimmed.length - 1), quoteStyle, stack);
    return { kind: CowKind.Owned, value: pinned(concat(cowDeref_U8s(normalized), letters(" | undefined"))) };
  }
  return normalizeType(trimmed, quoteStyle, stack);
}

/** Returns the type without the `=` at its end, and whether it had one. */
export function stripOptionalTypeSuffix(typeStr: Bytes): [Bytes, boolean] {
  const trimmed = trimUnicodeWhitespace(typeStr);
  if (hasOptionalSuffix(trimmed)) {
    const inner = trimUnicodeWhitespaceEnd(cut(trimmed, 0, trimmed.length - 1));
    if (inner.length !== 0) return [inner, true];
  }
  return [trimmed, false];
}

function needsParensForArray(typeStr: Bytes): boolean {
  "use inline";
  if (startsWithText(typeStr, "(") && endsWithText(typeStr, ")")) return false;
  return needsParensForUnion(typeStr) || containsTopLevelArrow(typeStr);
}

function containsTopLevelArrow(typeStr: Bytes): boolean {
  let depth: i32 = 0;
  let prev: u8 = 0;
  for (let i = 0; i < typeStr.length; i++) {
    const byte = typeStr[i];
    switch (byte) {
      case ch("("):
      case ch("<"):
      case ch("["):
      case ch("{"):
        depth = (depth + 1) | 0;
        break;
      case ch(")"):
      case ch("]"):
      case ch("}"):
        depth = (depth - 1) | 0;
        break;
      case ch(">"):
        if (prev !== ch("=")) {
          depth = (depth - 1) | 0;
          break;
        }
        break;
      case ch("="):
        if (depth === 0) {
          const at = i + 1;
          if (at < typeStr.length && typeStr[at] === ch(">")) return true;
        }
        break;
    }
    prev = byte;
  }
  return false;
}

function needsParensForUnion(typeStr: Bytes): boolean {
  if (startsWithText(typeStr, "(") && endsWithText(typeStr, ")")) return false;
  let depth: i32 = 0;
  let prev: u8 = 0;
  for (const byte of typeStr) {
    switch (byte) {
      case ch("("):
      case ch("<"):
      case ch("["):
      case ch("{"):
        depth = (depth + 1) | 0;
        break;
      case ch(")"):
      case ch("]"):
      case ch("}"):
        depth = (depth - 1) | 0;
        break;
      case ch(">"):
        if (prev !== ch("=")) {
          depth = (depth - 1) | 0;
          break;
        }
        break;
      case ch("|"):
        if (depth === 0) return true;
        break;
    }
    prev = byte;
  }
  return false;
}

/** `Object.<String, Number>` becomes `Object<String, Number>`. */
function removeClosureDotGenerics(typeStr: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (!contains(typeStr, letters(".<"))) {
    return { kind: CowKind.Borrowed, value: typeStr };
  }
  const result = pinned(new Buf(typeStr.length));
  let quote: u8 | null = null;
  for (let i = 0; i < typeStr.length; i++) {
    const byte = typeStr[i];
    const open = quote;
    if (open !== null) {
      if (byte === open) {
        quote = null;
      }
    } else if (open === null && (byte === ch('"') || byte === ch("'"))) {
      quote = byte;
    } else if (open === null) {
      if (byte === ch(".")) {
        const at = i + 1;
        if (at < typeStr.length && typeStr[at] === ch("<")) continue;
      }
    }
    result.push(byte);
  }
  return { kind: CowKind.Owned, value: result };
}

function containsQuotes(text: Bytes): boolean {
  "use inline";
  return indexOfAny(text, letters("\"'")) !== null;
}

/** Changes the quotes of the paths in `import()` to `quote_style`. Other quotes are kept. */
function normalizeTypeQuotes(typeStr: Bytes, quoteStyle: QuoteStyle): Cow<Bytes, Pinned<Buf>> {
  let sourceQuote: u8;
  let targetQuote: u8;
  if (quoteStyle === QuoteStyle.Double) {
    sourceQuote = ch("'");
    targetQuote = ch('"');
  } else {
    sourceQuote = ch('"');
    targetQuote = ch("'");
  }
  if (!containsChar(typeStr, sourceQuote)) {
    return { kind: CowKind.Borrowed, value: typeStr };
  }
  const result = pinned(new Buf(typeStr.length));
  const len = typeStr.length;
  let i: usize = 0;
  while (i < len) {
    if (!startsWithText(cut(typeStr, i), "import(")) {
      result.push(typeStr[i]);
      i++;
      continue;
    }
    result.addShort(0x2874726f706d69n, 7);
    i += 7;
    while (i < len && typeStr[i] === ch(" ")) {
      result.push(ch(" "));
      i++;
    }
    if (i >= len || typeStr[i] !== sourceQuote) continue;
    result.push(targetQuote);
    i++;
    while (i < len && typeStr[i] !== sourceQuote) {
      if (typeStr[i] === ch("\\") && i + 1 < len) {
        if (typeStr[i + 1] === sourceQuote) {
          result.push(sourceQuote);
          i += 2;
        } else {
          // The backslash and the character after it.
          const x = firstChar(cut(typeStr, i + 1));
          const charLen = x !== null ? x[1] : 1;
          result.add(cut(typeStr, i, i + 1 + charLen));
          i += 1 + charLen;
        }
      } else if (typeStr[i] === targetQuote) {
        result.add(twoBytes(ch("\\"), targetQuote));
        i++;
      } else {
        result.push(typeStr[i]);
        i++;
      }
    }
    if (i < len) {
      result.push(targetQuote);
      i++;
    }
  }
  return { kind: CowKind.Owned, value: result };
}

/** `"userId": string` becomes `userId: string`. */
function unquoteObjectPropertyNames(typeStr: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (!containsChar(typeStr, ch('"'))) {
    return { kind: CowKind.Borrowed, value: typeStr };
  }
  const len = typeStr.length;
  const result = pinned(new Buf(len));
  let i: usize = 0;
  while (i < len) {
    if (typeStr[i] !== ch('"')) {
      result.push(typeStr[i]);
      i++;
      continue;
    }
    const start = i + 1;
    i++;
    let end: usize | null = null;
    while (i < len) {
      if (typeStr[i] === ch("\\") && i + 1 < len) {
        i += 2;
        continue;
      }
      i++;
      if (typeStr[i - 1] === ch('"')) {
        end = i - 1;
        break;
      }
    }
    if (end === null) {
      result.push(ch('"'));
      result.add(cut(typeStr, start));
      continue;
    }
    const content = cut(typeStr, start, end);
    if (startsWithText(trimUnicodeWhitespaceStart(cut(typeStr, i)), ":") && isAscii(content) && isIdentifier(content)) {
      result.add(content);
    } else {
      result.add(cut(typeStr, start - 1, end + 1));
    }
  }
  return { kind: CowKind.Owned, value: result };
}

/** `fixObjectCommas`: in an object type, `; x` becomes `, x`. */
function fixObjectCommas(typeStr: Bytes): Cow<Bytes, Pinned<Buf>> {
  const trimmed = trimUnicodeWhitespace(typeStr);
  if (
    !startsWithText(trimmed, "{") ||
    !endsWithText(trimmed, "}") ||
    trimmed.length < 2 ||
    !containsChar(cut(trimmed, 1, trimmed.length - 1), ch(":")) ||
    !contains(trimmed, letters("; "))
  ) {
    return { kind: CowKind.Borrowed, value: typeStr };
  }
  const result = pinned(Buf.of(trimmed));
  const end = Math.max(result.length - 2, 0);
  for (let i = 0; i < end; i++) {
    if (
      result.room[i] === ch(";") &&
      result.room[i + 1] === ch(" ") &&
      (isAsciiAlphanumeric(result.room[i + 2]) || result.room[i + 2] === ch("_"))
    )
      result.room[i] = ch(",");
  }
  return { kind: CowKind.Owned, value: result };
}

/** Collapses each run of whitespace into one space, and puts spaces around `|`, `&` and `=>`. */
function normalizeTypeWhitespace(typeStr: Bytes): Cow<Bytes, Pinned<Buf>> {
  const trimmed = trimUnicodeWhitespace(typeStr);
  const len = trimmed.length;
  const result = pinned(new Buf(len + 8));
  let prevWasSpace: boolean = false;
  let i: usize = 0;
  while (i < len) {
    const byte = trimmed[i];
    // A comment stays as it is, up to the end of its line.
    if (byte === ch("/")) {
      const at = i + 1;
      if (at < trimmed.length && trimmed[at] === ch("/")) {
        const index = indexOfCharUsize(cut(trimmed, i), 10);
        const end = index !== null ? i + index + 1 : len;
        result.add(cut(trimmed, i, end));
        i = end;
        prevWasSpace = false;
        continue;
      }
    }
    let operatorLen: usize;
    done: {
      if (byte === ch("=")) {
        const at = i + 1;
        if (at < trimmed.length && trimmed[at] === ch(">")) {
          operatorLen = 2;
          break done;
        }
      }
      if (byte === ch("|") || byte === ch("&")) {
        operatorLen = 1;
      } else {
        operatorLen = 0;
      }
    }
    if (operatorLen > 0) {
      if (!prevWasSpace && result.length !== 0) result.push(ch(" "));
      result.add(cut(trimmed, i, i + operatorLen));
      i += operatorLen;
      prevWasSpace = i < trimmed.length && !isAsciiBlank(trimmed[i]);
      if (prevWasSpace) result.push(ch(" "));
      continue;
    }
    const [char, charLen]: [u32, usize] = firstChar(cut(trimmed, i)) ?? [ch(" "), 1];
    if (byte < 128 ? isAsciiBlank(byte) : isWhitespaceChar(char)) {
      if (!prevWasSpace) {
        result.push(ch(" "));
        prevWasSpace = true;
      }
    } else {
      result.add(cut(trimmed, i, i + charLen));
      prevWasSpace = false;
    }
    i += charLen;
  }
  if (isSame(result.bytes(), trimmed)) {
    return { kind: CowKind.Borrowed, value: trimmed };
  }
  return { kind: CowKind.Owned, value: result };
}

/** True if `text` contains nothing that `normalize_type` would change. */
function isAlreadyNormalized(text: Bytes): boolean {
  return (
    text.length !== 0 &&
    indexOfAny(text, letters("?'\"{}*=&|!\n")) === null &&
    !contains(text, letters("Array<")) &&
    !contains(text, letters("Array.<")) &&
    !startsWithText(text, "...") &&
    !contains(text, letters("  "))
  );
}
