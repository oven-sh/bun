// Made by tools/from-rust/bun.sh.
import { load16 } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, listed } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { EXTENSION_CAPACITY } from "./constants.ts";
import { NAME_CAPACITY } from "./constants-2.ts";
import { U_BUFFER_OVERFLOW_ERROR, U_ILLEGAL_ARGUMENT_ERROR, U_INVALID_FORMAT_ERROR } from "./constants-3.ts";
import { Boundaries, BreakIterator } from "./records.ts";
import { Exceptions, Extras } from "./records-3.ts";
import type { LocidStorage } from "./records-5.ts";
import { Opened } from "./records-7.ts";
import { RBBIData } from "./records-8.ts";
import { RuleBasedBreakIterator, SmallChars } from "./records-9.ts";
import { UResOpenType } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_BOUNDARIES, BYTES_GRAPHEME } from "./literals.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { U_ICUDATA_BRKITR } from "./tables-3.ts";
import { bytesViewSlice_U162RangeFromUsize } from "./icu-common-bytes.ts";
import { smallCharsAdd, smallCharsDeref } from "./icu-common-charstr.ts";
import { breakCacheReset, checkpointsDefault } from "./icu-common-rbbi-cache.ts";
import { newRuleBasedBreakIterator, ruleBasedBreakIteratorTryClone } from "./icu-common-rbbi.ts";
import { exceptionsIsExceptionAt } from "./icu-common-filteredbrk.ts";
import { rbbiDataRead } from "./icu-common-rbbidata.ts";
import { localeGetName } from "./icu-common-locid.ts";
import { udataOpen } from "./icu-common-udata.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetByKeyWithFallback } from "./icu-common-uresbund-3.ts";
import { uResourceBundleGetStringByKeyWithFallback } from "./icu-common-uresbund-4.ts";

export function breakIteratorTryClone(breakIterator: Pinned<BreakIterator>): BreakIterator {
  "use inline";
  const x2 = pinned(ruleBasedBreakIteratorTryClone(breakIterator.rules));
  const x: Pinned<Exceptions> | null = breakIterator.exceptions;
  return new BreakIterator(x2.moved(), x !== null ? x : null);
}

export function brkiterLoadRules(locale: LocidStorage, type_: Bytes): [Pinned<RBBIData>, Extras | null] {
  const x2: Bytes = localeGetName(locale);
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const bundle = pinned(openWithType(U_ICUDATA_BRKITR, x2, UResOpenType.LocaleRoot, lent));
  const table = pinned(uResourceBundleGetByKeyWithFallback(bundle, BYTES_BOUNDARIES));
  const x: Bytes = uResourceBundleGetStringByKeyWithFallback(table, type_);
  const to = Math.trunc(x.length / 2);
  let x3: Bytes;
  if (to > 0) {
    const to2 = to - 1;
    const units: Bytes = x.subarray(0, to2 * 2);
    x3 = units;
  } else {
    x3 = listed([]);
  }
  const file: Bytes = x3;
  if (Math.trunc(file.length / 2) >= NAME_CAPACITY) throw new ThrownUErrorCode(U_BUFFER_OVERFLOW_ERROR);
  const to2 = Math.trunc(file.length / 2);
  let found: usize | null = null;
  let count = 0;
  for (let i = 0; i < to2; i++) {
    const item = load16(file, i * 2);
    if (item === 0) break;
    if (item === 46) {
      found = count;
      break;
    }
    count++;
  }
  const result: usize | null = found;
  if (result === null) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  const to3 = Math.trunc(file.length / 2);
  const count2 = Math.min(to3, result);
  for (let i = 0; i < count2; i++) {
    const u = load16(file, i * 2);
    const at = u >>> 5;
    const item = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (u & 31))) !== 0 ? u & 255 : 0;
    if (item === 0) break;
    smallCharsAdd(chars2, item);
  }
  const nameLength = smallCharsDeref(chars2).length;
  const rows: Bytes = bytesViewSlice_U162RangeFromUsize(file, [result + 1, result + 1]);
  const to4 = Math.trunc(rows.length / 2);
  let count3 = 0;
  for (let i = 0; i < to4; i++) {
    if (!(count3 < EXTENSION_CAPACITY)) break;
    const u = load16(rows, i * 2);
    const at = u >>> 5;
    const item = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (u & 31))) !== 0 ? u & 255 : 0;
    if (item === 0) break;
    count3++;
    smallCharsAdd(chars2, item);
  }
  const all = smallCharsDeref(chars2);
  const x4: [Bytes, Bytes] = nameLength <= all.length ? [cut(all, 0, nameLength), cut(all, nameLength)] : [NOTHING, NOTHING];
  const name: Bytes = x4[0];
  const extension: Bytes = x4[1];
  const item = udataOpen(U_ICUDATA_BRKITR, extension, name);
  const x5: [Pinned<RBBIData>, Extras | null] | null = rbbiDataRead(item);
  if (x5 === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  return x5;
}

export function breakIteratorBuildInstance(locale: LocidStorage, type_: Bytes): BreakIterator {
  "use inline";
  const x: [Pinned<RBBIData>, Extras | null] = brkiterLoadRules(locale, type_);
  const data = pinned(x[0].copy());
  const extras: Extras | null = x[1];
  return new BreakIterator(newRuleBasedBreakIterator(data, extras), null);
}

export function breakIteratorCreateCharacterRules(locale: LocidStorage): RuleBasedBreakIterator {
  return pinned(breakIteratorBuildInstance(locale, BYTES_GRAPHEME)).rules.moved();
}

/** Sets `text` and returns an iterator over its boundaries. */
export function breakIteratorBoundaries(breakIterator: Pinned<BreakIterator>, text: Lasting<u16[]>): Boundaries {
  breakCacheReset(breakIterator.rules.breakCache, 0, 0);
  breakIterator.rules.breakCache.checkpoints.become(checkpointsDefault());
  breakIterator.rules.segmenter.dictionaryCache.breaks.length = 0;
  return new Boundaries(breakIterator, text);
}

export function breakIteratorSkipExceptions(
  breakIterator: Pinned<BreakIterator>,
  text: Lasting<u16[]>,
  n: i32,
  step: (a: Pinned<RuleBasedBreakIterator>, b: Lasting<u16[]>) => i32,
): i32 {
  "use inline";
  const exceptions = breakIterator.exceptions;
  if (exceptions !== null) {
    while (exceptionsIsExceptionAt(exceptions, text, n)) {
      n = step(breakIterator.rules, text);
    }
  }
  return n;
}
