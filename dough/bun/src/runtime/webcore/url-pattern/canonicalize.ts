"use on demand";
import { Buf, oneByte } from "../../../../rust/buf.ts";
import { type Bytes, isAsciiHexDigit, lower } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { checkedAddU16, checkedMulU16 } from "../../../../rust/integers.ts";
import { pinned, vecOf } from "../../../../rust/vec.ts";
import type { Url } from "../../../../url/url.ts";
import { bitOf, ch, copyOver, letters, subarray } from "dough";
import { boundedArrayAlignedAsSlice_U85 } from "../../../bun-core/bounded-array.ts";
import { itoa } from "../../../bun-core/fmt.ts";
import { copyU8IntoU16 } from "../../../bun-core/string/immutable/unicode.ts";
import {
  CoreString,
  encodedSliceCharAt,
  encodedSliceEqAscii,
  encodedSliceIsEmpty,
  encodedSliceStartsWithAscii,
  encodedSliceSubstring,
} from "../../../bun-core/string/index.ts";
import { BoundedArrayAligned } from "../../../model/core/bounded-array.ts";
import {
  ENCODED_SLICE_EMPTY,
  EncodedSlice,
  createUninitializedLatin1,
  createUninitializedUtf16,
  maxLength,
} from "../../../model/core/string.ts";
import { Kind, type PatternError, PatternErrorKind, ThrownPatternError } from "../urlpattern.ts";
import {
  parsedFromString,
  parsedSetFragmentIdentifier,
  parsedSetHost,
  parsedSetPassword,
  parsedSetPathname,
  parsedSetQuery,
  parsedSetUsername,
  urlEncodedPassword,
  urlEncodedUsername,
  urlFragmentIdentifier,
  urlHost,
  urlPassword,
  urlPathname,
  urlPort as urlUrlPort,
  urlProtocol,
  urlQuery,
  urlUsername,
} from "../../../url/index.ts";

export const SPECIAL_SCHEMES: Lasting<[Bytes, u16 | null][]> = [
  [letters("ftp"), 21],
  [letters("file"), null],
  [letters("http"), 80],
  [letters("https"), 443],
  [letters("ws"), 80],
  [letters("wss"), 443],
];

/** `null` for a scheme that is not special. */
function specialScheme(protocol: EncodedSlice): [Bytes, u16 | null] | null {
  let found: [Bytes, u16 | null] | null = null;
  for (const item of SPECIAL_SCHEMES) {
    const scheme = item[0];
    if (encodedSliceEqAscii(protocol, scheme)) {
      found = item;
      break;
    }
  }
  return found;
}

export function defaultPort(protocol: EncodedSlice): u16 | null {
  "use inline";
  const scheme = specialScheme(protocol);
  if (scheme === null) return null;
  return scheme[1];
}

/** Latin-1 or UTF-16, and what holds it. */
export const enum TextKind {
  Borrowed,
  Owned,
  PartOf,
  Digits,
}
export type Text =
  | { readonly kind: TextKind.Borrowed; readonly value: EncodedSlice }
  | { readonly kind: TextKind.Owned; readonly value: CoreString }
  | { readonly kind: TextKind.PartOf; readonly first: Url; readonly second: (a: Url) => EncodedSlice }
  | { readonly kind: TextKind.Digits; readonly value: Pinned<BoundedArrayAligned<u8, 5, Buf>> };

export function TEXT_EMPTY(): Text {
  return { kind: TextKind.Borrowed, value: ENCODED_SLICE_EMPTY };
}

export function TEXT_WILDCARD(): Text {
  return { kind: TextKind.Borrowed, value: EncodedSlice.latin1(letters("*")) };
}

export function textGet(self: Text): EncodedSlice {
  switch (self.kind) {
    case TextKind.Borrowed:
      return self.value;
    case TextKind.Owned:
      return self.value.toEncodedSlice();
    case TextKind.PartOf: {
      const url = self.first;
      return self.second(url);
    }
    case TextKind.Digits: {
      const digits = self.value;
      return EncodedSlice.latin1(boundedArrayAlignedAsSlice_U85(digits));
    }
  }
}

function textPort(port: u16 | null): Text {
  "use inline";
  const digits = pinned(BoundedArrayAligned.newU8(5));
  if (port !== null) digits.appendSliceAssumeCapacity<Buf, Bytes>(itoa<u16>(port));
  return { kind: TextKind.Digits, value: digits };
}

export function textComponentOf(url: Url, kind: Kind): Text {
  switch (kind) {
    case Kind.Protocol:
      return { kind: TextKind.Borrowed, value: urlProtocol(url) };
    case Kind.Username:
      return { kind: TextKind.Owned, value: urlUsername(url) };
    case Kind.Password:
      return { kind: TextKind.Owned, value: urlPassword(url) };
    case Kind.Hostname:
      return { kind: TextKind.Borrowed, value: urlHost(url) };
    case Kind.Pathname:
      return { kind: TextKind.Borrowed, value: urlPathname(url) };
    case Kind.Port: {
      const urlPort = urlUrlPort(url);
      return textPort(urlPort <= 0xffff ? urlPort : null);
    }
    case Kind.Search:
      return { kind: TextKind.Borrowed, value: urlQuery(url) };
    default:
      return { kind: TextKind.Borrowed, value: urlFragmentIdentifier(url) };
  }
}

export function allocated(string_: CoreString): CoreString {
  "use inline";
  if (string_.isDead()) throw new ThrownPatternError({ kind: PatternErrorKind.OutOfMemory });
  return string_;
}

function checkLength(length: usize): void {
  "use inline";
  if (length > maxLength()) throw new ThrownPatternError({ kind: PatternErrorKind.OutOfMemory });
}

/** They are not all empty. */
export function canonicalizeConcat(pieces: Lasting<EncodedSlice[]>): CoreString {
  let len: usize = 0;
  for (const piece of pieces) len += piece.len;
  let start: usize = 0;
  const ref: Gc<Ref<Lasting<EncodedSlice[]>>> = new Ref<Lasting<EncodedSlice[]>>(pieces);
  let found: boolean = false;
  for (;;) {
    const left = ref.value;
    if (left.length === 0) break;
    ref.value = subarray(left, 1);
    if (left[0].is16bit()) {
      found = true;
      break;
    }
  }
  if (!found) {
    const [string_, units] = createUninitializedLatin1(len);
    const string2 = allocated(string_);
    for (const piece of pieces) {
      units.set(piece.bytes, start);
      start += piece.len;
    }
    return string2;
  }
  const [string_, units] = createUninitializedUtf16(len);
  const string2 = allocated(string_);
  for (const piece of pieces) {
    const units2 = subarray(units, start, start + piece.len);
    if (piece.is16bit()) copyOver(units2, 0, piece.utf16Slice());
    else copyU8IntoU16(units2, piece.bytes);
    start += piece.len;
  }
  return string2;
}

function concatWithinLimit(first: EncodedSlice, second: EncodedSlice): CoreString {
  checkLength(first.len + second.len);
  const all: Lasting<EncodedSlice[]> = [first, second];
  return canonicalizeConcat(vecOf(all).all());
}

function dummyUrl(): Url {
  return parsedFromString(CoreString.staticString("https://w/"))!;
}

export function withoutPrefix(value: EncodedSlice, prefix: u8): EncodedSlice {
  "use inline";
  return encodedSliceSubstring(value, bitOf(encodedSliceStartsWithAscii(value, oneByte(prefix))));
}

function withoutSuffix(value: EncodedSlice, suffix: u8): EncodedSlice {
  if (value.len >= 1) {
    const last = value.len - 1;
    if (encodedSliceCharAt(value, last) === suffix) return value.substringWithLen(0, last);
  }
  return value;
}

/** The port state of the URL parser, with a state override. `null` if there is no digit. */
function parsePort(value: EncodedSlice): u16 | null {
  let port: u16 | null = null;
  const end = value.len;
  for (let index = 0; index < end; index++) {
    const digit = encodedSliceCharAt(value, index);
    if (!(digit <= 255 && (digit === 9 || digit === 10 || digit === 13))) {
      if (digit <= 255 && digit >= ch("0") && digit <= ch("9")) {
        const shifted = checkedMulU16(port ?? 0, 10);
        const next = shifted !== null ? checkedAddU16(shifted, (digit - ch("0")) & 255) : null;
        if (next === null) throw new ThrownPatternError(INVALID);
        port = next;
      } else {
        if (port === null) throw new ThrownPatternError(INVALID);
        break;
      }
    }
  }
  return port;
}

const INVALID: PatternError = { kind: PatternErrorKind.Type, value: "Invalid input to canonicalize a URL port string." };

export const enum EncodingKind {
  Protocol,
  Username,
  Password,
  Hostname,
  IPv6Hostname,
  Port,
  Pathname,
  OpaquePathname,
  Search,
  Hash,
}
export type Encoding =
  | { readonly kind: EncodingKind.Protocol }
  | { readonly kind: EncodingKind.Username }
  | { readonly kind: EncodingKind.Password }
  | { readonly kind: EncodingKind.Hostname }
  | { readonly kind: EncodingKind.IPv6Hostname }
  | { readonly kind: EncodingKind.Port; readonly default_: u16 | null }
  | { readonly kind: EncodingKind.Pathname }
  | { readonly kind: EncodingKind.OpaquePathname }
  | { readonly kind: EncodingKind.Search }
  | { readonly kind: EncodingKind.Hash };

export function encodingOfPathname(protocol: EncodedSlice): Encoding {
  "use inline";
  if (encodedSliceIsEmpty(protocol) || specialScheme(protocol) !== null) return { kind: EncodingKind.Pathname };
  return { kind: EncodingKind.OpaquePathname };
}

export function encodingWithoutDelimiter(self: Encoding, value: EncodedSlice): EncodedSlice {
  switch (self.kind) {
    case EncodingKind.Protocol:
      return withoutSuffix(value, ch(":"));
    case EncodingKind.Search:
      return withoutPrefix(value, ch("?"));
    case EncodingKind.Hash:
      return withoutPrefix(value, ch("#"));
    default:
      return value;
  }
}

/** The result is ASCII. */
export function encodingCanonicalize(self: Encoding, value: EncodedSlice): Text {
  if (encodedSliceIsEmpty(value)) return TEXT_EMPTY();
  const encodedSlice = encodingWithoutDelimiter(self, value);
  switch (self.kind) {
    case EncodingKind.Protocol: {
      const url = concatWithinLimit(encodedSlice, EncodedSlice.latin1(letters("://w/")));
      const url2 = parsedFromString(url);
      if (url2 === null) {
        throw new ThrownPatternError({ kind: PatternErrorKind.Type, value: "Invalid input to canonicalize a URL protocol string." });
      }
      return { kind: TextKind.PartOf, first: url2, second: urlProtocol };
    }
    case EncodingKind.Username: {
      let url = dummyUrl();
      const ref = new Ref<Url>(url);
      parsedSetUsername(ref, encodedSlice);
      url = ref.value;
      return { kind: TextKind.PartOf, first: url, second: urlEncodedUsername };
    }
    case EncodingKind.Password: {
      let url = dummyUrl();
      const ref = new Ref<Url>(url);
      parsedSetPassword(ref, encodedSlice);
      url = ref.value;
      return { kind: TextKind.PartOf, first: url, second: urlEncodedPassword };
    }
    case EncodingKind.Hostname: {
      let url = dummyUrl();
      const ref = new Ref<Url>(url);
      const result = parsedSetHost(ref, encodedSlice);
      url = ref.value;
      if (!result) throw new ThrownPatternError({ kind: PatternErrorKind.Type, value: "Invalid input to canonicalize a URL host string." });
      return { kind: TextKind.PartOf, first: url, second: urlHost };
    }
    case EncodingKind.IPv6Hostname: {
      const [string_, units] = createUninitializedLatin1(encodedSlice.len);
      const string2 = allocated(string_);
      for (let index = 0; index < units.length; index++) {
        const c = encodedSliceCharAt(encodedSlice, index);
        if (!(c <= 255 && (isAsciiHexDigit(c) || c === 91 || c === 93 || c === 58))) {
          throw new ThrownPatternError({ kind: PatternErrorKind.Type, value: "Invalid input to canonicalize a URL IPv6 host string." });
        }
        units[index] = lower(c);
      }
      return { kind: TextKind.Owned, value: string2 };
    }
    case EncodingKind.Port: {
      const default_ = self.default_;
      const encodedSlicePort = parsePort(encodedSlice);
      return textPort(encodedSlicePort !== null && default_ !== encodedSlicePort ? encodedSlicePort : null);
    }
    case EncodingKind.Pathname: {
      let url = dummyUrl();
      if (encodedSliceStartsWithAscii(encodedSlice, letters("/"))) {
        checkLength(encodedSlice.len);
        const ref = new Ref<Url>(url);
        parsedSetPathname(ref, encodedSlice);
        url = ref.value;
        return { kind: TextKind.PartOf, first: url, second: urlPathname };
      }
      const prefixed = concatWithinLimit(EncodedSlice.latin1(letters("/-")), encodedSlice);
      const ref = new Ref<Url>(url);
      parsedSetPathname(ref, prefixed.toEncodedSlice());
      url = ref.value;
      return { kind: TextKind.PartOf, first: url, second: (url: Url): EncodedSlice => encodedSliceSubstring(urlPathname(url), 2) };
    }
    case EncodingKind.OpaquePathname: {
      const url = concatWithinLimit(EncodedSlice.latin1(letters("a:")), encodedSlice);
      const url2 = parsedFromString(url);
      if (url2 === null) {
        throw new ThrownPatternError({ kind: PatternErrorKind.Type, value: "Invalid input to canonicalize a URL opaque path string." });
      }
      return { kind: TextKind.PartOf, first: url2, second: urlPathname };
    }
    case EncodingKind.Search: {
      let url = dummyUrl();
      const ref = new Ref<Url>(url);
      parsedSetQuery(ref, encodedSlice);
      url = ref.value;
      return { kind: TextKind.PartOf, first: url, second: urlQuery };
    }
    case EncodingKind.Hash: {
      let url = dummyUrl();
      const ref = new Ref<Url>(url);
      parsedSetFragmentIdentifier(ref, encodedSlice);
      url = ref.value;
      return { kind: TextKind.PartOf, first: url, second: urlFragmentIdentifier };
    }
  }
}
