"use dough";
// What util.MIMEType makes of a text, and what node:http takes for names and values of headers
import { asciiLower, TextBuilder, withLatin1 } from "dough";
import * as E from "../index.ts";
import type { JS } from "../index.ts";
import { isListFull, outOfMemory } from "./limits.ts";

const enum Unit {
  Quote = 34,
  Equals = 61,
  Backslash = 92,
}

function isBlank(c: u16): boolean {
  return c === 32 || c === 9 || c === 10 || c === 13;
}

function isInTokens(c: u16): boolean {
  if (c < 64) return c >= 32 && ((0x03ff6cfa >>> (c - 32)) & 1) !== 0;
  return c < 128 && (((c < 96 ? 0xc7fffffe : 0x57ffffff) >>> (c & 31)) & 1) !== 0;
}

export function isQuotable(text: string): boolean {
  return withLatin1(text, bytes => bytes.every(c => (c < 32 ? c === 9 : c !== 127))) ?? false;
}

function endOfToken(text: string, from: usize, end: usize): usize {
  let i = from;
  while (i < end && i < text.length && isInTokens(text.charCodeAt(i))) i++;
  return i;
}

export function isToken(text: string): boolean {
  return text.length > 0 && endOfToken(text, 0, text.length) === text.length;
}

function beforeBlanks(text: string, from: usize, end: usize): usize {
  let i = Math.min(end, text.length);
  while (i > from && isBlank(text.charCodeAt(i - 1))) i--;
  return i;
}

function afterBlanks(text: string, from: usize, end: usize): usize {
  let i = from;
  while (i < end && i < text.length && isBlank(text.charCodeAt(i))) i++;
  return i;
}

function nextSemicolon(text: string, from: usize, end: usize): usize {
  const at = text.indexOf(";", from);
  return at < 0 ? end : Math.min(at, end);
}

function lowered(text: string, from: usize, end: usize): string {
  const part = text.slice(from, end);
  return asciiLower(part) ?? part;
}

function closingQuote(text: string, from: usize, end: usize): usize {
  let i = from;
  while (i < end && i < text.length && text.charCodeAt(i) !== Unit.Quote) i += text.charCodeAt(i) === Unit.Backslash ? 2 : 1;
  return Math.min(i, end);
}

function unescaped(text: string, from: usize, end: usize): string {
  const out = new TextBuilder();
  let run = from;
  for (let i = from; i + 1 < end && i < text.length; i++) {
    if (text.charCodeAt(i) !== Unit.Backslash) continue;
    out.addPart(text, run, i);
    run = ++i;
  }
  if (run === from) return out.release(), text.slice(from, end);
  out.addPart(text, run, end);
  return out.finish();
}

function addParameters(text: string, from: usize, end: usize, all: JS[]): void {
  for (let at = from; at < end; ) {
    const name = afterBlanks(text, at + 1, end), next = nextSemicolon(text, name, end), nameEnd = endOfToken(text, name, next);
    let sign = nameEnd;
    while (sign < next && sign < text.length && text.charCodeAt(sign) !== Unit.Equals) sign++;
    const isQuoted = sign < next && sign + 1 < end && sign + 1 < text.length && text.charCodeAt(sign + 1) === Unit.Quote;
    const last = isQuoted ? closingQuote(text, sign + 2, end) : beforeBlanks(text, sign + 1, next);
    at = isQuoted ? nextSemicolon(text, last, end) : next;
    if (sign === next || nameEnd === name || nameEnd < sign || !(isQuoted || last > sign + 1)) continue;
    const value = isQuoted ? unescaped(text, sign + 2, last) : text.slice(sign + 1, last);
    if (isListFull(all.length, 16)) throw outOfMemory();
    if (isQuotable(value)) all.push(lowered(text, name, nameEnd), value);
  }
}

/** The type, the subtype and then names and values in turn; or else nothing, the part that is wrong and the place in it. */
export function partsOfMime(text: string): JS {
  const type = afterBlanks(text, 0, text.length), slash = text.indexOf("/", type), typeEnd = slash < 0 ? text.length : slash;
  const tokenEnd = endOfToken(text, type, typeEnd);
  if (tokenEnd < typeEnd || slash <= type) return E.arrayOf([undefined, "type", tokenEnd < typeEnd ? tokenEnd - type : -1]);
  const semicolon = nextSemicolon(text, slash, text.length), subtypeEnd = beforeBlanks(text, slash + 1, semicolon);
  const wrong = endOfToken(text, slash + 1, subtypeEnd);
  if (wrong < subtypeEnd || subtypeEnd === slash + 1) return E.arrayOf([undefined, "subtype", wrong < subtypeEnd ? wrong - slash - 1 : -1]);
  const all: JS[] = [lowered(text, type, slash), lowered(text, slash + 1, subtypeEnd)];
  addParameters(text, semicolon, text.length, all);
  return E.arrayOf(all);
}
