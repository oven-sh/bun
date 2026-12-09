"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  cut,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isAsciiLower,
  isSame,
  isText,
  startsWithText,
} from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { indexOf, split } from "../../bun-core/string/immutable.ts";
import {
  jsWhitespaceLen,
  jsWhitespaceLenBack,
  trimJsWhitespace,
  trimJsWhitespaceEnd,
  trimJsWhitespaceStart,
  trimUnicodeWhitespaceEnd,
  trimUnicodeWhitespaceStart,
} from "../../bun-core/string/immutable/whitespace.ts";
import { charAndSize } from "../../bun-core/string/index.ts";
import { OfBuf, OfBytes4 } from "../../common/manuals.ts";
import { ThrownVecU8 } from "../../common/records.ts";
import { parse } from "./json-v8.ts";
import { parseObject } from "./levn.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { type Json, JsonKind, jsonIntoObject } from "../../sema/json.ts";

/** A list with fewer names than this gets a linear search. */
const LINEAR_SEARCH_MAX: usize = 16;

/** `/* label value -- justification * /`. All are slices of the text that was parsed. */
export class DirectiveComment implements Value {
  constructor(
    readonly label: Bytes,
    readonly value: Bytes,
    readonly justification: Bytes,
  ) {}
}

/**
 * The definition of whitespace in a directive comment. oxlint is written in Rust, whose `char::isWhitespace` includes
 * U+0085 but not U+FEFF.
 */
export const enum Space {
  /** The characters that `\s` matches. */
  Js,
  /** The `White_Space` property. */
  Unicode,
}

function spaceTrimStart(self: Space, text: Bytes): Bytes {
  if (self === Space.Js) return trimJsWhitespaceStart(text);
  return trimUnicodeWhitespaceStart(text);
}

function spaceTrimEnd(self: Space, text: Bytes): Bytes {
  "use inline";
  if (self === Space.Js) return trimJsWhitespaceEnd(text);
  return trimUnicodeWhitespaceEnd(text);
}

function spaceTrim(self: Space, text: Bytes): Bytes {
  return spaceTrimEnd(self, spaceTrimStart(self, text));
}

/** The start and end of the dashes in the first `\s-{2,}\s`. */
function findJustificationSeparator(text: Bytes, space: Space): [usize, usize] | null {
  let from: usize = 0;
  for (;;) {
    const found = indexOf(cut(text, from), letters("--"));
    if (found === null) break;
    const dashes = from + found;
    let count = 0;
    for (let i = dashes; i < text.length; i++) {
      if (text[i] !== ch("-")) break;
      count++;
    }
    const after = dashes + count;
    const before = cut(text, 0, dashes);
    const following = cut(text, after);
    if (spaceTrimEnd(space, before).length < before.length && spaceTrimStart(space, following).length < following.length)
      return [dashes, after];
    from = after;
  }
  return null;
}

/** `parseDirective`. `text` is the comment without its delimiters. */
export function parseDirective(text: Bytes, space: Space): DirectiveComment | null {
  const justificationSeparator = findJustificationSeparator(text, space);
  let directive: Bytes;
  let justification: Bytes;
  if (justificationSeparator !== null) {
    const [start, end] = justificationSeparator;
    directive = spaceTrim(space, cut(text, 0, start));
    justification = spaceTrim(space, cut(text, end));
  } else {
    directive = spaceTrim(space, text);
    justification = cut(text, text.length);
  }
  // `^([a-z]+(?:-[a-z]+)*)(?:\s|$)`
  let end: usize = 0;
  for (;;) {
    let count = 0;
    for (let i = end; i < directive.length; i++) {
      if (!isAsciiLower(directive[i])) break;
      count++;
    }
    if (count === 0) return null;
    end += count;
    const at = end;
    if (at < directive.length && directive[at] === ch("-")) {
      end++;
    } else {
      if (at < directive.length && spaceTrimStart(space, cut(directive, end)).length === directive.length - end) return null;
      break;
    }
  }
  return new DirectiveComment(cut(directive, 0, end), spaceTrim(space, cut(directive, end)), justification);
}

/** `parseListConfig`: the distinct names in a comma-separated list, in order. */
export function parseListConfig(text: Bytes): Vec<Bytes> {
  const names = pinned(new Vec<Bytes>());
  // All the names, once there are many.
  const seen = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
  const iterator = split(text, letters(","));
  for (let name = iterator.iteratorNext(); name !== null; name = iterator.iteratorNext()) {
    const name3 = trimJsWhitespace(name);
    let name2: Bytes;
    if (
      (name3.length >= 2 && name3[0] === ch("'") && name3[name3.length - 1] === ch("'")) ||
      (name3.length >= 2 && name3[0] === ch('"') && name3[name3.length - 1] === ch('"'))
    ) {
      const inner = cut(name3, 1, name3.length - 1);
      name2 = inner;
    } else {
      name2 = name3;
    }
    if (name2.length === 0) continue;
    const len = names.length;
    let isNew: boolean;
    switch (len) {
      case 0:
      case 1:
      case 2:
      case 3:
      case 4:
      case 5:
      case 6:
      case 7:
      case 8:
      case 9:
      case 10:
      case 11:
      case 12:
      case 13:
      case 14:
      case 15:
        isNew = !names.all().some(other => isSame(other, name2));
        break;
      default:
        if (len === LINEAR_SEARCH_MAX) seen.extendVec(names);
        isNew = seen.insert(name2);
    }
    if (isNew) names.push(name2);
  }
  return names.moved();
}

/** `parseStringConfig`: `name` or `name:value`, separated by commas or whitespace. A name's last value wins. */
export function parseStringConfig(text: Bytes): Vec<[Pinned<Buf>, Pinned<Buf> | null]> {
  const text2 = trimJsWhitespace(text);
  const collapsed = pinned(new Buf(text2.length));
  let at: usize = 0;
  while (at < text2.length) {
    if (jsWhitespaceLenBack(cut(text2, 0, at)) === 0) {
      let at2: usize = at;
      while (jsWhitespaceLen(cut(text2, at2)) > 0) at2 += jsWhitespaceLen(cut(text2, at2));
      const mark = at2;
      if (mark < text2.length && (text2[mark] === 58 || text2[mark] === 44)) {
        const byte = text2[mark];
        collapsed.push(byte);
        let at2: usize = mark + 1;
        // `.replace(/(?<!\s)\s*([:,])\s*/gu, "$1")`
        while (jsWhitespaceLen(cut(text2, at2)) > 0) at2 += jsWhitespaceLen(cut(text2, at2));
        at = at2;
        continue;
      }
    }
    const len = Math.max(charAndSize(cut(text2, at), 0)[1], 1);
    collapsed.add(cut(text2, at, at + len));
    at += len;
  }
  // `.split(/\s|,+/u)`
  const items = pinned(new Vec<[Pinned<Buf>, Pinned<Buf> | null]>());
  // Each name's index in `items`, once there are many.
  const indexByKey = pinned(HashMap.default2<Pinned<Buf>, usize, typeof OfBuf>(OfBuf));
  let at2: usize = 0;
  while (at2 < collapsed.length) {
    const start = at2;
    while (at2 < collapsed.length && collapsed.room[at2] !== ch(",") && jsWhitespaceLen(cut(collapsed.room, at2, collapsed.length)) === 0) {
      at2++;
    }
    const name = cut(collapsed.room, start, at2);
    at2 += Math.max(jsWhitespaceLen(cut(collapsed.room, at2, collapsed.length)), 1);
    if (name.length === 0) continue;
    const parts = split(name, letters(":"));
    const key = parts.next() ?? NOTHING;
    const bytes = parts.next();
    const value: Pinned<Buf> | null = bytes !== null ? Buf.of(bytes) : null;
    if (items.length === LINEAR_SEARCH_MAX && indexByKey.rows.keys.length === 0) {
      const all = items.all();
      for (let i = 0; i < all.length; i++) {
        const k = pinned(all[i][0].clone());
        indexByKey.insert(k, i);
      }
    }
    let existingIndex: usize | null;
    switch (items.length) {
      case 0:
      case 1:
      case 2:
      case 3:
      case 4:
      case 5:
      case 6:
      case 7:
      case 8:
      case 9:
      case 10:
      case 11:
      case 12:
      case 13:
      case 14:
      case 15: {
        const all = items.all();
        existingIndex = positionFrom(0, all.length, i => isSame(all[i][0].bytes(), key));
        break;
      }
      default: {
        existingIndex = indexByKey.getBytes(key);
      }
    }
    let one: One<[Pinned<Buf>, Pinned<Buf> | null]> | null;
    if (existingIndex !== null) one = existingIndex < items.length ? oneOf(items.room, existingIndex) : null;
    else one = null;
    if (one !== null) {
      const one2 = one;
      one2[0] = [one2[0][0], value];
    } else {
      if (items.length >= LINEAR_SEARCH_MAX) indexByKey.insert(Buf.of(key), items.length);
      items.push([Buf.of(key), value]);
    }
  }
  return items.moved();
}

function isValidSeverity(value: Json): boolean {
  if (value.kind === JsonKind.Number) {
    const n = value.value;
    return n === 0 || n === 1 || n === 2;
  }
  if (value.kind === JsonKind.String) {
    const s = value.value;
    if (isText(s.bytes(), "off") || isText(s.bytes(), "warn") || isText(s.bytes(), "error")) return true;
    return false;
  }
  return false;
}

function isNameByte(byte: u8): boolean {
  "use inline";
  return isAsciiAlphanumeric(byte) || byte === 45 || byte === 47;
}

/** How ESLint rewrites a comment without commas before passing it to `JSON.parse`. */
function normalizeForJson(text: Bytes): Buf {
  // `.replace(/(?<![-a-zA-Z0-9/])([-a-zA-Z0-9/]+):/gu, '"$1":')`
  const quoted = pinned(new Buf(text.length + 16));
  let at: usize = 0;
  while (at < text.length) {
    const at2 = at;
    let count = 0;
    for (let i = at2; i < text.length; i++) {
      if (!isNameByte(text[i])) break;
      count++;
    }
    let run: usize = count;
    // The colon in `bun:test/no-focused-tests` is part of the name, quoted or not.
    if (startsWithText(cut(text, at), "bun:test/") && run === 3) {
      const at2 = at + 4;
      let count = 0;
      for (let i = at2; i < text.length; i++) {
        if (!isNameByte(text[i])) break;
        count++;
      }
      run += 1 + count;
    }
    if (run === 0) {
      quoted.push(text[at]);
      at++;
      continue;
    }
    const name = cut(text, at, at + run);
    at += run;
    if (at < text.length && text[at] === ch(":")) {
      quoted.push(ch('"'));
      quoted.add(name);
      quoted.addShort(0x3a22n, 2);
      at++;
    } else {
      quoted.add(name);
    }
  }
  // `.replace(/([\]0-9])\s+(?=")/u, "$1,")`, which replaces the first match only.
  let at2: usize = 0;
  while (at2 < quoted.length) {
    if (quoted.room[at2] === ch("]") || isAsciiDigit(quoted.room[at2])) {
      let end: usize = at2 + 1;
      while (jsWhitespaceLen(cut(quoted.room, end, quoted.length)) > 0) end += jsWhitespaceLen(cut(quoted.room, end, quoted.length));
      if (end > at2 + 1) {
        if (end < quoted.length && quoted.room[end] === ch('"')) {
          const all = ",";
          const buf = pinned(new Buf());
          buf.reserve(1);
          for (let i = 0; i < 1; i++) buf.push(all.charCodeAt(i));
          quoted.splice(at2 + 1, end, buf);
          break;
        }
      }
    }
    at2++;
  }
  return quoted.moved();
}

/** `parseJSONLikeConfig`. `Err` holds the message. */
export function parseJsonLikeConfig(text: Bytes): Vec<[Pinned<Buf>, Json]> {
  const items = parseObject(text);
  if (items !== null) {
    const found = items.all().every(([, value]) => {
      return value.kind === JsonKind.Array ? value.value.length > 0 && isValidSeverity(value.value.room[0]) : isValidSeverity(value);
    });
    if (found) return items.moved();
  }
  const normalized = pinned(normalizeForJson(text));
  const wrapped = pinned(new Buf(normalized.length + 2));
  wrapped.push(ch("{"));
  wrapped.add(normalized.bytes());
  wrapped.push(ch("}"));
  const result = caught(() => parse(wrapped.bytes()), ThrownVecU8);
  if (!(result instanceof ThrownVecU8)) return (jsonIntoObject(result) ?? pinned(new Vec<[Pinned<Buf>, Json]>())).moved();
  const error = result.error;
  const message = pinned(Buf.ofText("Failed to parse JSON from '"));
  message.add(normalized.bytes());
  message.addShort(0x203a27n, 3);
  message.add(error.bytes());
  throw new ThrownVecU8(message);
}
