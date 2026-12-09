"use on demand";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { parseU32 } from "../../../rust/integers.ts";
import { hrefOfPath, narrowUnits, percentDecoded, urlChanged, urlIsOpaque, urlParsed, urlPart, urlPathStart } from "../../../rust/texts.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import type { Url } from "../../../url/url.ts";
import { bitOf, latin1 } from "dough";
import { CoreString } from "../../bun-core/string/index.ts";
import { EncodedSlice, ofText, string_TextOf, textOfSlice } from "../core/string.ts";

function part(url: Url, which: u8): EncodedSlice {
  "use inline";
  return EncodedSlice.latin1(narrowUnits(urlPart(url, which)) ?? NOTHING);
}

function orDead(text: string | null): CoreString {
  "use inline";
  return text !== null ? ofText(text) : CoreString.DEAD();
}

function change(url: Ref<Url>, which: u8, value: EncodedSlice): boolean {
  "use inline";
  const it = urlChanged(url.value, which, textOfSlice(value));
  let x: true | null;
  if (it !== null) {
    url.value = it;
    x = true;
  } else {
    x = null;
  }
  return x !== null;
}

export function URL__encodedPassword(url: Url): EncodedSlice {
  return part(url, 2);
}

export function URL__encodedUsername(url: Url): EncodedSlice {
  return part(url, 1);
}

export function URL__fragmentIdentifier(url: Url): EncodedSlice {
  return part(url, 8);
}

export function URL__pathname(url: Url): EncodedSlice {
  return part(url, 6);
}

export function URL__protocol(url: Url): EncodedSlice {
  return part(url, 0);
}

export function URL__query(url: Url): EncodedSlice {
  return part(url, 7);
}

export function URL__setFragmentIdentifier(url: Ref<Url>, value: EncodedSlice): void {
  change(url, 8, value);
}

export function URL__setPassword(url: Ref<Url>, value: EncodedSlice): void {
  change(url, 2, value);
}

export function URL__setPathname(url: Ref<Url>, value: EncodedSlice): void {
  change(url, 6, value);
}

export function URL__setQuery(url: Ref<Url>, value: EncodedSlice): void {
  change(url, 7, value);
}

export function URL__setUsername(url: Ref<Url>, value: EncodedSlice): void {
  change(url, 1, value);
}

export function URL__host(url: Url): EncodedSlice {
  return part(url, 4);
}

export function URL__setHost(url: Ref<Url>, value: EncodedSlice): boolean {
  return change(url, 4, value);
}

export function URL__hostname(url: Url): CoreString {
  return ofText(urlPart(url, 3));
}

export function URL__href(url: Url): CoreString {
  return ofText(urlPart(url, 9));
}

export function URL__username(url: Url): CoreString {
  "use inline";
  return ofText(percentDecoded(urlPart(url, 1)));
}

export function URL__password(url: Url): CoreString {
  "use inline";
  return ofText(percentDecoded(urlPart(url, 2)));
}

export function URL__port(url: Url): u32 {
  const bytes = part(url, 5).bytes;
  const x = isUtf8(bytes) ? parseU32(latin1(bytes), 10) : null;
  return x ?? 0xffffffff;
}

export function URL__hasOpaquePath(url: Url): boolean {
  return urlIsOpaque(url);
}

export function URL__getHref(input: CoreString, excludesFragment: boolean): CoreString {
  "use inline";
  const parsed = urlParsed(string_TextOf(input), null);
  return orDead(parsed !== null ? urlPart(parsed, 9 + bitOf(excludesFragment)) : null);
}

export function URL__getHrefJoin(base: CoreString, relative: CoreString, excludesFragment: boolean): CoreString {
  "use inline";
  const joined = urlParsed(string_TextOf(relative), urlParsed(string_TextOf(base), null));
  return orDead(joined !== null ? urlPart(joined, 9 + bitOf(excludesFragment)) : null);
}

export function URL__getFileURLString(input: CoreString): CoreString {
  "use inline";
  return orDead(hrefOfPath(string_TextOf(input)));
}

export function URL__originLength(bytes: Bytes, len: usize): usize {
  "use inline";
  const parsed = urlParsed(latin1(bytes.subarray(0, len)), null);
  return parsed !== null ? urlPathStart(parsed) : 0;
}

export function parsedFromStringWithBase(str: CoreString, base: Url | null): Url | null {
  "use inline";
  return urlParsed(string_TextOf(str), base);
}
