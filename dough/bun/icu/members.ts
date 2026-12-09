// Made by tools/from-rust/bun.sh.
import { load16, load32, load64, store16, store32, store64, u64 } from "dough";
import { unreachable } from "../rust/core.ts";
import { isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { copy16, zeros } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { AliasReplacer, CacheKey, Calendar } from "./records.ts";
import { DictionaryMatcherKind } from "./records-3.ts";
import type { DictionaryMatcher } from "./records-3.ts";
import { Lsr } from "./records-5.ts";
import { MaximizedLsr } from "./records-6.ts";
import { NumberCompactEntryKind } from "./records-7.ts";
import type { NumberCompactEntry } from "./records-7.ts";
import { RbnfKindKind } from "./records-8.ts";
import type { RbnfKind } from "./records-8.ts";
import { StringTrieU8s, Subtag11, Subtag15, Subtag3, Subtag4, Subtag8, TimeZoneRule, UcaseMapping } from "./records-10.ts";
import {
  Room1024U64,
  Room10U16,
  Room10U32,
  Room11U16,
  Room120U64,
  Room13U16,
  Room16U16,
  Room21U32,
  Room256Usize,
  Room27Boolean,
  Room31U16,
  Room32U16,
  Room384U16,
  Room38U16,
  Room58U32,
  Room8U16,
  Room8U64,
} from "./records-11.ts";

export function cloneCalendar(x: Pinned<Calendar>): Calendar {
  return new Calendar(x.fields.copy(), x.time, x.zone, x.week, x.cutover, x.calendarType, x.isTimeSet, x.areFieldsSet);
}

export function copied10U16(x: Lasting<u16[]>): Lasting<u16[]> {
  "use inline";
  return pinned(new Room10U16(x.slice())).all;
}

export function copied10U32(x: Lasting<u32[]>): Lasting<u32[]> {
  "use inline";
  return pinned(new Room10U32(x.slice())).all;
}

export function copied11U16(x: Lasting<u16[]>): Lasting<u16[]> {
  "use inline";
  return pinned(new Room11U16(x.slice())).all;
}

export function copied13U16(x: Lasting<u16[]>): Lasting<u16[]> {
  "use inline";
  return pinned(new Room13U16(x.slice())).all;
}

export function copied16U16(x: Lasting<u16[]>): Lasting<u16[]> {
  "use inline";
  return pinned(new Room16U16(x.slice())).all;
}

export function copied38U16(x: Lasting<u16[]>): Lasting<u16[]> {
  "use inline";
  return pinned(new Room38U16(x.slice())).all;
}

export function copied58U32(x: Lasting<u32[]>): Lasting<u32[]> {
  "use inline";
  return pinned(new Room58U32(x.slice())).all;
}

export function copied8U16(x: Lasting<u16[]>): Lasting<u16[]> {
  "use inline";
  return pinned(new Room8U16(x.slice())).all;
}

export function copied8U64(x: Lasting<u64[]>): Lasting<u64[]> {
  "use inline";
  return pinned(new Room8U64(x.slice())).all;
}

export function equalsAliasReplacer(x: Pinned<AliasReplacer>, y: Pinned<AliasReplacer>): boolean {
  return (
    (x.language === null || y.language === null ? x.language === null && y.language === null : isSame(x.language, y.language)) &&
    (x.script === null || y.script === null ? x.script === null && y.script === null : isSame(x.script, y.script)) &&
    (x.region === null || y.region === null ? x.region === null && y.region === null : isSame(x.region, y.region))
  );
}

export function equalsCacheKey(x: CacheKey, y: CacheKey): boolean {
  return isSame(x.name, y.name) && (x.tree === null || y.tree === null ? x.tree === null && y.tree === null : isSame(x.tree, y.tree));
}

export function equalsLsr(x: Pinned<Lsr>, y: Pinned<Lsr>): boolean {
  return equalsSubtag11(x.language, y.language) && equalsSubtag4(x.script, y.script) && equalsSubtag3(x.region, y.region);
}

export function equalsMaximizedLsr(x: Pinned<MaximizedLsr>, y: Pinned<MaximizedLsr>): boolean {
  return (
    equalsLsr(x.short, y.short) &&
    x.hasLongLanguage === y.hasLongLanguage &&
    (x.longScript === null || y.longScript === null
      ? x.longScript === null && y.longScript === null
      : isSame(x.longScript, y.longScript)) &&
    (x.longRegion === null || y.longRegion === null ? x.longRegion === null && y.longRegion === null : isSame(x.longRegion, y.longRegion))
  );
}

export function equalsNumberCompactEntry(x: NumberCompactEntry, y: NumberCompactEntry): boolean {
  switch (x.kind) {
    case NumberCompactEntryKind.Missing:
      return y.kind === NumberCompactEntryKind.Missing;
    case NumberCompactEntryKind.UseFallback:
      return y.kind === NumberCompactEntryKind.UseFallback;
    case NumberCompactEntryKind.Pattern:
      return y.kind === NumberCompactEntryKind.Pattern && x.value === y.value;
  }
}

export function equalsSubtag11(x: Pinned<Subtag11>, y: Pinned<Subtag11>): boolean {
  return isSame(x.bytes, y.bytes) && x.len === y.len;
}

export function equalsSubtag15(x: Pinned<Subtag15>, y: Pinned<Subtag15>): boolean {
  return isSame(x.bytes, y.bytes) && x.len === y.len;
}

export function equalsSubtag3(x: Pinned<Subtag3>, y: Pinned<Subtag3>): boolean {
  return isSame(x.bytes, y.bytes) && x.len === y.len;
}

export function equalsSubtag4(x: Pinned<Subtag4>, y: Pinned<Subtag4>): boolean {
  return isSame(x.bytes, y.bytes) && x.len === y.len;
}

export function equalsSubtag8(x: Pinned<Subtag8>, y: Pinned<Subtag8>): boolean {
  return isSame(x.bytes, y.bytes) && x.len === y.len;
}

export function equalsTimeZoneRule(x: TimeZoneRule, y: TimeZoneRule): boolean {
  return x.rawOffset === y.rawOffset && x.dstSavings === y.dstSavings;
}

export function equalsUcaseMapping(x: UcaseMapping, y: UcaseMapping): boolean {
  return x.kind === y.kind && x.locale === y.locale;
}

export function filled1024U64(x: u64): Lasting<u64[]> {
  "use inline";
  return pinned(new Room1024U64(new Array<u64>(1024).fill(x))).all;
}

export function filled10U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room10U32(new Array<u32>(10).fill(x))).all;
}

export function filled120U64(x: u64): Lasting<u64[]> {
  "use inline";
  return pinned(new Room120U64(new Array<u64>(120).fill(x))).all;
}

export function filled16U16(x: u16): Lasting<u16[]> {
  "use inline";
  return pinned(new Room16U16(new Array<u16>(16).fill(x))).all;
}

export function filled21U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room21U32(new Array<u32>(21).fill(x))).all;
}

export function filled256Usize(x: usize): Lasting<usize[]> {
  "use inline";
  return pinned(new Room256Usize(new Array<usize>(256).fill(x))).all;
}

export function filled27Boolean(x: boolean): Lasting<boolean[]> {
  "use inline";
  return pinned(new Room27Boolean(new Array<boolean>(27).fill(x))).all;
}

export function filled31U16(x: u16): Lasting<u16[]> {
  "use inline";
  return pinned(new Room31U16(new Array<u16>(31).fill(x))).all;
}

export function filled32U16(x: u16): Lasting<u16[]> {
  "use inline";
  return pinned(new Room32U16(new Array<u16>(32).fill(x))).all;
}

export function filled384U16(x: u16): Lasting<u16[]> {
  "use inline";
  return pinned(new Room384U16(new Array<u16>(384).fill(x))).all;
}

export function filled58U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room58U32(new Array<u32>(58).fill(x))).all;
}

export function pack1(b: Bytes): [u8] {
  "use inline";
  return [b[0]];
}

export function pack2(b: Bytes): [u16] {
  "use inline";
  return [load16(b, 0)];
}

export function pack4(b: Bytes): [u32] {
  "use inline";
  return [load32(b, 0)];
}

export function put11(to: Uint8Array, at: usize, from: Uint8Array): void {
  "use inline";
  to[at + 10] = from[10];
  store16(to, at + 8, load16(from, 8));
  store32(to, at + 4, load32(from, 4));
  store32(to, at + 0, load32(from, 0));
}

export function put15(to: Uint8Array, at: usize, from: Uint8Array): void {
  "use inline";
  to[at + 14] = from[14];
  store16(to, at + 12, load16(from, 12));
  store32(to, at + 8, load32(from, 8));
  store32(to, at + 4, load32(from, 4));
  store32(to, at + 0, load32(from, 0));
}

export function put2(to: Uint8Array, at: usize, from: Uint8Array): void {
  "use inline";
  store16(to, at + 0, load16(from, 0));
}

export function put24(to: Uint8Array, at: usize, from: Uint8Array): void {
  "use inline";
  copy16(to, at + 8, from, 8);
  store64(to, at + 0, load64(from, 0));
}

export function put3(to: Uint8Array, at: usize, from: Uint8Array): void {
  "use inline";
  to[at + 2] = from[2];
  store16(to, at + 0, load16(from, 0));
}

export function put31(to: Uint8Array, at: usize, from: Uint8Array): void {
  "use inline";
  copy16(to, at + 15, from, 15);
  to[at + 14] = from[14];
  store16(to, at + 12, load16(from, 12));
  store32(to, at + 8, load32(from, 8));
  store32(to, at + 4, load32(from, 4));
  store32(to, at + 0, load32(from, 0));
}

export function put4(to: Uint8Array, at: usize, from: Uint8Array): void {
  "use inline";
  store32(to, at + 0, load32(from, 0));
}

export function put8(to: Uint8Array, at: usize, from: Uint8Array): void {
  "use inline";
  store64(to, at + 0, load64(from, 0));
}

export function put9(to: Uint8Array, at: usize, from: Uint8Array): void {
  "use inline";
  to[at + 8] = from[8];
  store32(to, at + 4, load32(from, 4));
  store32(to, at + 0, load32(from, 0));
}

export function unpack1(x: [u8]): Bytes {
  "use inline";
  const b = zeros(1);
  b[0] = x[0];
  return b;
}

export function unpack2(x: [u16]): Bytes {
  "use inline";
  const b = zeros(2);
  store16(b, 0, x[0]);
  return b;
}

export function unpack4(x: [u32]): Bytes {
  "use inline";
  const b = zeros(4);
  store32(b, 0, x[0]);
  return b;
}

export function withByDigitsOfRbnfKind(x: RbnfKind, value: boolean): RbnfKind {
  switch (x.kind) {
    case RbnfKindKind.FractionalPart:
      return { kind: RbnfKindKind.FractionalPart, byDigits: value, useSpaces: x.useSpaces };
    default:
      unreachable();
  }
}

export function withTrieOfDictionaryMatcher(x: DictionaryMatcher, value: StringTrieU8s): DictionaryMatcher {
  switch (x.kind) {
    case DictionaryMatcherKind.Bytes:
      return { kind: DictionaryMatcherKind.Bytes, trie: value, transformConstant: x.transformConstant, offset: x.offset };
    default:
      unreachable();
  }
}
