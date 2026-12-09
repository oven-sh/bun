"use dough";
// What a certificate and its extensions have to look like to be read at all. Everything here throws `Malformed`.
import { fromHex } from "./bytes.ts";
import { Reader, Tag, arc, malformed, only } from "./reader.ts";
import type { Bytes } from "./reader.ts";

function digits(text: Reader, count: int): Int<0, 9999> {
  let n: Int<0, 9999> = 0;
  for (const c of text.take(count)) n = c >= 48 && c <= 57 ? Math.min(n * 10 + c - 48, 9999) : malformed();
  return n;
}

/** In seconds since 1970. With `mayBeLocal` the short form may say how far it is from GMT, which is not taken into account. */
export function time(from: Reader, mayBeLocal: boolean = false): int {
  const isShort = from.tag() === Tag.ShortTime;
  const text = from.inside(isShort ? Tag.ShortTime : Tag.LongTime);
  const written = digits(text, isShort ? 2 : 4);
  const year = !isShort ? written : written < 50 ? 2000 + written : 1900 + written;
  const month = digits(text, 2), day = digits(text, 2), hour = digits(text, 2), minute = digits(text, 2), second = digits(text, 2);
  const zone = text.u8();
  if (zone !== 90 && !(mayBeLocal && isShort && (zone === 43 || zone === 45) && digits(text, 2) < 24 && digits(text, 2) < 60)) malformed();
  text.finish();
  const isLeap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = month === 2 ? (isLeap ? 29 : 28) : 30 + ((month + (month >> 3)) & 1);
  if (month < 1 || month > 12 || day < 1 || day > days || hour > 23 || minute > 59 || second > 59) malformed();
  const fromMarch = month > 2 ? year + 400 : year + 399;
  const sinceMarch = Math.floor((153 * (month > 2 ? month - 3 : month + 9) + 2) / 5) + day - 1;
  const total = fromMarch * 365 + Math.floor(fromMarch / 4) - Math.floor(fromMarch / 100) + Math.floor(fromMarch / 400) + sinceMarch - 865565;
  return total * 86400 + hour * 3600 + minute * 60 + second;
}

export function checkId(id: Bytes): void {
  let begins = true;
  for (const byte of id) {
    if (begins && byte === 128) malformed();
    begins = byte < 128;
  }
  if (id.length === 0 || !begins) malformed();
}

export function checkInteger(n: Bytes): void {
  if (n.length === 0 || (n.length > 1 && ((n[0] === 0 && n[1] < 128) || (n[0] === 255 && n[1] > 127)))) malformed();
}

export function checkBits(all: Bytes): void {
  if (all.length === 0 || all[0] > 7 || (all.length === 1 && all[0] > 0)) malformed();
  if ((all[all.length - 1] & ((1 << (all[0] & 7)) - 1)) !== 0 && all.length > 1) malformed();
}

function checkCharacter(c: u32): void {
  if (c > 0x10ffff || (c >= 0xd800 && c <= 0xdfff) || (c & 0xfffe) === 0xfffe || (c >= 0xfdd0 && c <= 0xfdef)) malformed();
}

function checkUtf8(text: Bytes): void {
  let left = 0, least = 0, c: u32 = 0;
  for (const byte of text) {
    if (left > 0) {
      if ((byte & 0xc0) !== 0x80) malformed();
      c = ((c & 0xffffff) << 6) | (byte & 63);
      if (--left > 0) continue;
      if (c < least) malformed();
      checkCharacter(c);
    } else if (byte >= 128) {
      if (byte < 0xc0 || byte >= 0xf8) malformed();
      left = byte < 0xe0 ? 1 : byte < 0xf0 ? 2 : 3;
      least = byte < 0xe0 ? 0x80 : byte < 0xf0 ? 0x800 : 0x10000;
      c = byte & (63 >> left);
    }
  }
  if (left > 0) malformed();
}

/** What follows a tag whose number has bytes of its own */
function skipLongTag(from: Reader): void {
  const first = from.u8();
  let n = 0;
  for (let byte = from.u8(); ; byte = from.u8()) {
    if ((n === 0 && byte === 128) || n > 0x3fffff) malformed();
    n = ((n & 0x3fffff) << 7) | (byte & 127);
    if (byte < 128) break;
  }
  if (n < 31 || (first < 64 && (first !== 31 || n > 255))) malformed();
  const size = from.u8();
  if (size < 128) return void from.take(size);
  if (size === 128 || size > 131) malformed();
  const length = size === 129 ? from.u8() : size === 130 ? from.u16() : from.u8() * 65536 + from.u16();
  if (length < (size === 129 ? 128 : size === 130 ? 256 : 65536)) malformed();
  from.take(length);
}

const WITH_PARTS: int[] = [8, 11, 16, 17, 29];

/** Of any type. What is made of others is not looked into. */
function skipValue(from: Reader): void {
  const tag = from.tag();
  if (tag === Tag.ShortTime || tag === Tag.LongTime) return void time(from);
  if (tag === Tag.Boolean) return void from.boolean();
  if ((tag & 31) === 31 && tag >= 0) return skipLongTag(from);
  const value = from.any();
  if (tag >= 64) return;
  const hasParts = WITH_PARTS.includes(tag & 31);
  if (tag === 0 || (tag >= 32 !== hasParts && tag !== 47) || (tag === Tag.Null && value.length > 0)) malformed();
  if (tag === Tag.Integer || tag === 10) checkInteger(value);
  else if (tag === Tag.Bits) checkBits(value);
  else if (tag === Tag.Id || tag === 13) checkId(value);
  else if (tag === Tag.Utf8) checkUtf8(value);
  else if (tag === Tag.TwoBytes) for (const text = new Reader(value); !text.isEmpty(); ) checkCharacter(text.u16());
  else if (tag === Tag.FourBytes) for (const text = new Reader(value); !text.isEmpty(); ) checkCharacter(text.u32());
}

function checkValue(explicit: Reader): void {
  skipValue(explicit);
  explicit.finish();
}

export function checkAlgorithm(all: Reader): void {
  checkId(all.contents(Tag.Id));
  if (!all.isEmpty()) checkValue(all);
}

function checkPairs(set: Reader): void {
  while (!set.isEmpty()) {
    const pair = set.inside(Tag.Sequence);
    checkId(pair.contents(Tag.Id));
    checkValue(pair);
  }
}

export function checkName(sets: Reader): void {
  while (!sets.isEmpty()) {
    const set = sets.inside(Tag.Set);
    if (set.isEmpty()) malformed();
    checkPairs(set);
  }
}

/** It may be any byte. */
export function flagIn(from: Reader): boolean {
  if (from.tag() !== Tag.Boolean) return false;
  const value = from.any();
  return value.length === 1 ? value[0] !== 0 : malformed();
}

function versionIn(explicit: Reader): int {
  const version = explicit.small();
  explicit.finish();
  return version <= 2 ? version : malformed();
}

export function checkCertificate(der: Bytes): void {
  "use total";
  const outer = only(der, Tag.Sequence), inner = outer.inside(Tag.Sequence);
  const version = inner.tag() === Tag.Explicit ? versionIn(inner.inside(Tag.Explicit)) : 0;
  inner.integer();
  checkAlgorithm(inner.inside(Tag.Sequence));
  checkName(inner.inside(Tag.Sequence));
  const validity = inner.inside(Tag.Sequence);
  time(validity, true);
  time(validity, true);
  validity.finish();
  checkName(inner.inside(Tag.Sequence));
  const key = inner.inside(Tag.Sequence);
  checkAlgorithm(key.inside(Tag.Sequence));
  checkBits(key.contents(Tag.Bits));
  key.finish();
  if (version >= 1 && inner.tag() === Tag.Implicit + 1) checkBits(inner.any());
  if (version >= 1 && inner.tag() === Tag.Implicit + 2) checkBits(inner.any());
  if (version === 2 && !inner.isEmpty()) {
    for (const all = only(inner.contents(Tag.Explicit + 3), Tag.Sequence); !all.isEmpty(); ) {
      const extension = all.inside(Tag.Sequence);
      checkId(extension.contents(Tag.Id));
      flagIn(extension);
      extension.contents(Tag.Octets);
      extension.finish();
    }
  }
  inner.finish();
  checkAlgorithm(outer.inside(Tag.Sequence));
  checkBits(outer.contents(Tag.Bits));
  outer.finish();
}

const WORDS: int[] = [Tag.Utf8, Tag.Printable, Tag.Teletex, Tag.FourBytes, Tag.TwoBytes];
const PLAIN_NAMES: int[] = [Tag.Implicit + 1, Tag.Implicit + 2, Tag.Explicit + 3, Tag.Implicit + 6, Tag.Implicit + 7];

function checkWords(explicit: Reader): void {
  if (!WORDS.includes(explicit.tag())) malformed();
  checkValue(explicit);
}

const QUALIFIER = fromHex("2b060105050702");
const SHOWN: int[] = [Tag.Utf8, Tag.Ascii, Tag.Visible, Tag.TwoBytes];

function skipShown(from: Reader): void {
  if (!SHOWN.includes(from.tag())) malformed();
  skipValue(from);
}

/** What goes with a policy */
export function checkQualifier(parts: Reader): void {
  const id = parts.contents(Tag.Id), kind = arc(id, QUALIFIER);
  checkId(id);
  if (kind === 1 && parts.tag() !== Tag.Ascii) malformed();
  if (kind !== 2) return checkValue(parts);
  const notice = only(parts.rest, Tag.Sequence);
  if (notice.tag() === Tag.Sequence) {
    const reference = notice.inside(Tag.Sequence);
    skipShown(reference);
    for (const numbers = only(reference.rest, Tag.Sequence); !numbers.isEmpty(); ) numbers.integer();
  }
  if (!notice.isEmpty()) skipShown(notice);
  notice.finish();
}

function skipGeneralName(from: Reader): void {
  const tag = from.tag(), value = from.any(), parts = new Reader(value);
  if (tag === Tag.Explicit) {
    checkId(parts.contents(Tag.Id));
    checkValue(parts.inside(Tag.Explicit));
    parts.finish();
  } else if (tag === Tag.Explicit + 4) {
    checkName(only(value, Tag.Sequence));
  } else if (tag === Tag.Explicit + 5) {
    if (parts.tag() === Tag.Explicit) checkWords(parts.inside(Tag.Explicit));
    checkWords(parts.inside(Tag.Explicit + 1));
    parts.finish();
  } else if (tag === Tag.Implicit + 8) {
    checkId(value);
  } else if (!PLAIN_NAMES.includes(tag)) {
    malformed();
  }
}

function checkGeneralNames(list: Reader): void {
  while (!list.isEmpty()) skipGeneralName(list);
}

function checkSubtrees(list: Reader): void {
  while (!list.isEmpty()) {
    const subtree = list.inside(Tag.Sequence);
    skipGeneralName(subtree);
    if (subtree.tag() === Tag.Implicit) checkInteger(subtree.any());
    if (subtree.tag() === Tag.Implicit + 1) checkInteger(subtree.any());
    subtree.finish();
  }
}

function skipPlace(parts: Reader): void {
  if (parts.tag() !== Tag.Explicit) return;
  const name = parts.inside(Tag.Explicit);
  if (name.tag() === Tag.Explicit) checkGeneralNames(name.inside(Tag.Explicit));
  else checkPairs(name.inside(Tag.Explicit + 1));
  name.finish();
}

function checkScope(parts: Reader): void {
  skipPlace(parts);
  for (let tag = Tag.Implicit + 1; tag <= Tag.Implicit + 5; tag++) {
    if (parts.tag() !== tag) continue;
    if (tag === Tag.Implicit + 3) checkBits(parts.any());
    else if (parts.any().length !== 1) malformed();
  }
  parts.finish();
}

function checkSourceOfRevocations(parts: Reader): void {
  skipPlace(parts);
  if (parts.tag() === Tag.Implicit + 1) checkBits(parts.any());
  checkGeneralNames(new Reader(parts.optional(Tag.Explicit + 2)));
  parts.finish();
}

/** `id` is the last number of those in 2.5.29, or 0 for where to find out about the issuer. */
export function checkExtension(id: int, value: Bytes): void {
  "use total";
  if (id === 14) return void only(value, Tag.Octets);
  if (id === 15) return checkBits(only(value, Tag.Bits).rest);
  const all = only(value, Tag.Sequence);
  if (id === 17) return checkGeneralNames(all);
  if (id === 28) return checkScope(all);
  if (id === 19) {
    const isCa = flagIn(all);
    if (!all.isEmpty()) all.unsigned(), isCa || malformed();
  } else if (id === 30) {
    checkSubtrees(new Reader(all.optional(Tag.Explicit)));
    checkSubtrees(new Reader(all.optional(Tag.Explicit + 1)));
  } else if (id === 35) {
    all.optional(Tag.Implicit);
    checkGeneralNames(new Reader(all.optional(Tag.Explicit + 1)));
    if (all.tag() === Tag.Implicit + 2) checkInteger(all.any());
  } else {
    while (!all.isEmpty()) {
      if (id === 37) checkId(all.contents(Tag.Id));
      else if (id === 31) checkSourceOfRevocations(all.inside(Tag.Sequence));
      else {
        const pair = all.inside(Tag.Sequence);
        checkId(pair.contents(Tag.Id));
        skipGeneralName(pair);
        pair.finish();
      }
    }
  }
  all.finish();
}
