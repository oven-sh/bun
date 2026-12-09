// Made by tools/from-rust/bun.sh.
import { subarray } from "dough";
import { Ref, wrappingSub } from "../rust/core.ts";
import { with1, with2, with3, with5 } from "../rust/lists.ts";
import type { Bytes } from "../rust/bytes.ts";
import { filled } from "../rust/vec.ts";
import { CodePoints } from "./records-2.ts";
import { copied10U16, copied11U16, copied13U16, copied16U16, copied38U16, copied8U16 } from "./members.ts";

/** Widens each byte to a code unit, for string constants. */
export function fromLatin1_1(text: Bytes): [u16] {
  "use inline";
  let units: [u16] = [0];
  let i: usize = 0 as usize;
  while (i < 1) {
    const at = i;
    units = with1(units, at, text[i]);
    i++;
  }
  return units;
}

/** Widens each byte to a code unit, for string constants. */
export function fromLatin1_10(text: Bytes): Lasting<u16[]> {
  const units: Lasting<u16[]> = filled<u16>(10, 0);
  let i: usize = 0 as usize;
  while (i < 10) {
    units[i] = text[i];
    i++;
  }
  return copied10U16(units);
}

/** Widens each byte to a code unit, for string constants. */
export function fromLatin1_11(text: Bytes): Lasting<u16[]> {
  const units: Lasting<u16[]> = filled<u16>(11, 0);
  let i: usize = 0 as usize;
  while (i < 11) {
    units[i] = text[i];
    i++;
  }
  return copied11U16(units);
}

/** Widens each byte to a code unit, for string constants. */
export function fromLatin1_13(text: Bytes): Lasting<u16[]> {
  const units: Lasting<u16[]> = filled<u16>(13, 0);
  let i: usize = 0 as usize;
  while (i < 13) {
    units[i] = text[i];
    i++;
  }
  return copied13U16(units);
}

/** Widens each byte to a code unit, for string constants. */
export function fromLatin1_16(text: Bytes): Lasting<u16[]> {
  const units: Lasting<u16[]> = filled<u16>(16, 0);
  let i: usize = 0 as usize;
  while (i < 16) {
    units[i] = text[i];
    i++;
  }
  return copied16U16(units);
}

/** Widens each byte to a code unit, for string constants. */
export function fromLatin1_2(text: Bytes): [u16, u16] {
  "use inline";
  let units: [u16, u16] = [0, 0];
  let i: usize = 0 as usize;
  while (i < 2) {
    const at = i;
    units = with2(units, at, text[i]);
    i++;
  }
  return units;
}

/** Widens each byte to a code unit, for string constants. */
export function fromLatin1_3(text: Bytes): [u16, u16, u16] {
  "use inline";
  let units: [u16, u16, u16] = [0, 0, 0];
  let i: usize = 0 as usize;
  while (i < 3) {
    const at = i;
    units = with3(units, at, text[i]);
    i++;
  }
  return units;
}

/** Widens each byte to a code unit, for string constants. */
export function fromLatin1_38(text: Bytes): Lasting<u16[]> {
  const units: Lasting<u16[]> = filled<u16>(38, 0);
  let i: usize = 0 as usize;
  while (i < 38) {
    units[i] = text[i];
    i++;
  }
  return copied38U16(units);
}

/** Widens each byte to a code unit, for string constants. */
export function fromLatin1_5(text: Bytes): [u16, u16, u16, u16, u16] {
  let units: [u16, u16, u16, u16, u16] = [0, 0, 0, 0, 0];
  let i: usize = 0 as usize;
  while (i < 5) {
    const at = i;
    units = with5(units, at, text[i]);
    i++;
  }
  return units;
}

/** Widens each byte to a code unit, for string constants. */
export function fromLatin1_8(text: Bytes): Lasting<u16[]> {
  const units: Lasting<u16[]> = filled<u16>(8, 0);
  let i: usize = 0 as usize;
  while (i < 8) {
    units[i] = text[i];
    i++;
  }
  return copied8U16(units);
}

export function getSupplementary(lead: u32, trail: u32): u32 {
  "use inline";
  return (((((lead << 10) >>> 0) + trail) >>> 0) - 0x35fdc00) >>> 0;
}

/** Returns the code point that contains the unit at `i`. */
export function utf16Get(s: Lasting<u16[]>, i: usize): u32 {
  const c = i < s.length ? s[i] : 0;
  if ((c & 0xfffff800) >>> 0 === 55296) {
    if ((c & 0x400) === 0) {
      const at = i + 1;
      if (at < s.length) {
        const c2 = s[at];
        if ((c2 & 0xfffffc00) >>> 0 === 56320) return getSupplementary(c, c2);
      }
    } else {
      const at = wrappingSub(i, 1);
      if (at < s.length) {
        const c2 = s[at];
        if ((c2 & 0xfffffc00) >>> 0 === 55296) return getSupplementary(c2, c);
      }
    }
  }
  return c;
}

/** Returns whether `i` is the index of the second unit of a surrogate pair. */
export function splitsPair(s: Lasting<u16[]>, i: usize): boolean {
  "use inline";
  const from = wrappingSub(i, 1);
  if (from <= s.length && s.length - from >= 2) {
    const lead = s[from];
    const trail = s[from + 1];
    if ((trail & 0xfffffc00) >>> 0 === 56320 && (lead & 0xfffffc00) >>> 0 === 55296) return true;
  }
  return false;
}

export function codePointsNext(codePoints2: Ref<CodePoints>): u32 | null {
  if (!(codePoints2.value.value.length > 0)) return null;
  const first = codePoints2.value.value[0];
  const rest: Lasting<u16[]> = subarray(codePoints2.value.value, 1);
  const x = (first & 0xfffffc00) >>> 0 === 55296;
  if (x && rest.length > 0) {
    const second = rest[0];
    const rest2: Lasting<u16[]> = subarray(rest, 1);
    if ((second & 0xfffffc00) >>> 0 === 56320) {
      codePoints2.value = codePoints2.value.withValue(rest2);
      return getSupplementary(first, second);
    }
  }
  codePoints2.value = codePoints2.value.withValue(rest);
  return first;
}

export function codePointsNextBack(codePoints2: Ref<CodePoints>): u32 | null {
  if (!(codePoints2.value.value.length > 0)) return null;
  const to = codePoints2.value.value.length - 1;
  const last = codePoints2.value.value[codePoints2.value.value.length - 1];
  const rest: Lasting<u16[]> = subarray(codePoints2.value.value, 0, to);
  const x = (last & 0xfffffc00) >>> 0 === 56320;
  if (x && rest.length > 0) {
    const before = rest[rest.length - 1];
    const rest2: Lasting<u16[]> = subarray(rest, 0, rest.length - 1);
    if ((before & 0xfffffc00) >>> 0 === 55296) {
      codePoints2.value = codePoints2.value.withValue(rest2);
      return getSupplementary(before, last);
    }
  }
  codePoints2.value = codePoints2.value.withValue(rest);
  return last;
}
