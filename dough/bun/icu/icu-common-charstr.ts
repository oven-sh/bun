// Made by tools/from-rust/bun.sh.
import { ch, i64, load16 } from "dough";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, listed } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { unsignedAbsI64 } from "../rust/integers.ts";
import { saturatingAddUsize } from "../rust/formatting.ts";
import { U_ILLEGAL_ARGUMENT_ERROR, U_INVARIANT_CONVERSION_ERROR } from "./constants-3.ts";
import { ArrayVecU820 } from "./records.ts";
import { CharstrSpan } from "./records-2.ts";
import { SmallChars } from "./records-9.ts";
import { ThrownFromBytesUntilNulError, ThrownUErrorCode } from "./records-11.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { bytesViewSlice_U162RangeUsize } from "./icu-common-bytes.ts";
import { fromBytesUntilNul } from "./model-core-ffi.ts";

/** `CharString::append` for the caller's text: `U_ILLEGAL_ARGUMENT_ERROR` if the length with the NUL exceeds `int32_t`. */
export function appendChars(chars2: Pinned<Buf>, s: Bytes): void {
  "use inline";
  if (chars2.length + s.length >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  chars2.add(s);
}

export function smallCharsAddToHeap(smallChars: Pinned<SmallChars>, text: Bytes): void {
  "use inline";
  smallChars.heap.add(smallChars.len <= 64 ? cut(smallChars.inline, 0, smallChars.len) : NOTHING);
  smallChars.heap.add(text);
}

export function smallCharsDefault(): SmallChars {
  "use inline";
  return new SmallChars(new Uint8Array(64), 0, new Buf());
}

export function smallCharsReserveAppend(smallChars: Pinned<SmallChars>, additional: usize): void {
  "use inline";
  const length = saturatingAddUsize(smallChars.len, additional);
  if (length <= 64) return;
  smallChars.heap.reserve(length - smallChars.heap.length);
}

export function smallCharsAdd(smallChars: Pinned<SmallChars>, unit: u8): void {
  const at = smallChars.len;
  if (at < 64) {
    smallChars.inline[at] = unit;
  } else {
    smallCharsAddToHeap(smallChars, listed([unit]));
  }
  smallChars.len = saturatingAddUsize(smallChars.len, 1);
}

export function smallCharsAddAll(smallChars: Pinned<SmallChars>, text: Bytes): void {
  let x: Bytes | null;
  if (smallChars.len <= 64) {
    const spare = cut(smallChars.inline, smallChars.len, 64);
    const spare2 = spare;
    x = text.length <= spare2.length ? cut(spare2, 0, text.length) : null;
  } else {
    x = null;
  }
  if (x !== null) {
    const slots: Bytes = x as Bytes;
    slots.set(text);
  } else {
    smallCharsAddToHeap(smallChars, text);
  }
  smallChars.len = saturatingAddUsize(smallChars.len, text.length);
}

export function smallCharsDeref(smallChars: Pinned<SmallChars>): Bytes {
  "use inline";
  return smallChars.len <= 64 ? cut(smallChars.inline, 0, smallChars.len) : smallChars.heap.bytes();
}

export function charstrSpanDefault(): CharstrSpan {
  "use inline";
  return new CharstrSpan(0, 0);
}

export function charStringsAdd(charStrings: Pinned<Buf>, text: Bytes): CharstrSpan {
  const start = charStrings.length;
  appendChars(charStrings, text);
  return charStringsTerminate(charStrings, start);
}

/** Adds `text` up to its first NUL. */
export function charStringsAddInvariant(charStrings: Pinned<Buf>, text: Bytes): CharstrSpan {
  const start = charStrings.length;
  const to = Math.trunc(text.length / 2);
  let x: Bytes;
  if (to > 0) {
    const to2 = to - 1;
    const units: Bytes = text.subarray(0, to2 * 2);
    x = units;
  } else {
    x = listed([]);
  }
  const to2 = Math.trunc(x.length / 2);
  let count = 0;
  for (let i = 0; i < to2; i++) {
    const item = load16(x, i * 2);
    if (item === 0) break;
    count++;
  }
  const rows: Bytes = bytesViewSlice_U162RangeUsize(x.subarray(0, to2 * 2), [0, count]);
  const to3 = Math.trunc(rows.length / 2);
  if (
    !allFrom(0, to3, i => {
      const c = load16(rows, i * 2);
      const at = c >>> 5;
      return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
    })
  ) {
    throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
  }
  if (charStrings.length + to3 >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  charStrings.reserve(to3);
  for (let i = 0; i < to3; i++) {
    charStrings.push(load16(rows, i * 2) & 255);
  }
  return charStringsTerminate(charStrings, start);
}

/** Both ways of appending keep the length below `i32::MAX`. */
export function charStringsTerminate(charStrings: Pinned<Buf>, start: usize): CharstrSpan {
  "use inline";
  const span = new CharstrSpan(start >>> 0, charStrings.length >>> 0);
  charStrings.push(0);
  return span;
}

export function charStringsGet(charStrings: Pinned<Buf>, span: CharstrSpan): Bytes {
  "use inline";
  let x: Bytes;
  if (span.start <= span.end && span.end <= charStrings.length) {
    const value: Bytes = cut(charStrings.room, span.start, span.end);
    x = value;
  } else {
    x = NOTHING;
  }
  return x;
}

export function charStringsGetCStr(charStrings: Pinned<Buf>, span: CharstrSpan): Bytes {
  let result: Bytes;
  try {
    let x: Bytes;
    if (span.start <= charStrings.length) {
      const value: Bytes = cut(charStrings.room, span.start, charStrings.length);
      x = value;
    } else {
      x = NOTHING;
    }
    result = fromBytesUntilNul(x);
  } catch (e) {
    if (!(e instanceof ThrownFromBytesUntilNulError)) throw e;
    result = NOTHING;
  }
  return result;
}

/** Returns the sign and the decimal digits. The `format_into` of signed types keeps a bounds check. */
export function charstrDecimal(number: i64): ArrayVecU820 {
  const sign: u8 | null = number < 0n ? ch("-") : null;
  const all: Lasting<u8[]> = sign !== null ? [sign] : [];
  const text = String(unsignedAbsI64(number));
  const new_ = pinned(new ArrayVecU820(new Uint8Array(20), 0));
  const all2 = new_.units;
  const count = all.length;
  const count2 = count + text.length;
  const count3 = Math.min(20, count2);
  for (let i = 0; i < count3; i++) {
    const unit = i < count ? all[i] : text.charCodeAt(i - count);
    all2[i] = unit as u8;
    new_.length = (new_.length + 1) & 255;
  }
  return new_.copy();
}
