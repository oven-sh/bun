// Made by tools/from-rust/bun.sh.
import { bitOf, ch } from "dough";
import { Ref } from "../rust/core.ts";
import { fromU32, toDigit } from "../rust/integers.ts";
import { getSupplementary } from "./icu-common-utf16.ts";

export function unescapeAt(s: Lasting<u16[]>, offset: Ref<usize>): u32 | null {
  const isAt = (offset2: usize, c: u8): boolean => offset2 < s.length && s[offset2] === c;
  let radix: u32 = 16 as u32;
  let braces: boolean = false as boolean;
  let minDigits: i32;
  let maxDigits: i32;
  const at = offset.value;
  if (!(at < s.length)) return null;
  const x = s[at];
  if (x <= 255 && x === ch("u")) {
    minDigits = 4;
    maxDigits = 4;
  } else if (x <= 255 && x === ch("U")) {
    minDigits = 8;
    maxDigits = 8;
  } else if (x <= 255 && x === ch("x") && isAt(offset.value + 1, ch("{"))) {
    braces = true as boolean;
    minDigits = 1;
    maxDigits = 7;
  } else if (x <= 255 && x === ch("x")) {
    minDigits = 1;
    maxDigits = 2;
  } else if (x <= 255 && x >= ch("0") && x <= ch("7")) {
    radix = 8;
    minDigits = 1;
    maxDigits = 3;
  } else {
    const at6 = offset.value;
    let c: u32 = at6 < s.length ? s[at6] : 0;
    offset.value++;
    if ((c & 0xfffffc00) >>> 0 === 55296) {
      const at7 = offset.value;
      if (at7 < s.length) {
        const c2 = s[at7];
        if ((c2 & 0xfffffc00) >>> 0 === 56320) {
          offset.value++;
          c = getSupplementary(c, c2);
        }
      }
    }
    const c2 = c;
    const x3: u32 | null = fromU32(c2);
    let x2: u32;
    if (x3 !== null && x3 === 97) {
      x2 = 7;
    } else if (x3 !== null && x3 === 98) {
      x2 = 8;
    } else if (x3 !== null && x3 === 99 && offset.value < s.length) {
      const at7 = offset.value;
      let c3: u32 = at7 < s.length ? s[at7] : 0;
      offset.value++;
      if ((c3 & 0xfffffc00) >>> 0 === 55296) {
        const at8 = offset.value;
        if (at8 < s.length) {
          const c22 = s[at8];
          if ((c22 & 0xfffffc00) >>> 0 === 56320) {
            offset.value++;
            c3 = getSupplementary(c3, c22);
          }
        }
      }
      x2 = c3 & 31;
    } else if (x3 !== null && x3 === 101) {
      x2 = 27;
    } else if (x3 !== null && x3 === 102) {
      x2 = 12;
    } else if (x3 !== null && x3 === 110) {
      x2 = 10;
    } else if (x3 !== null && x3 === 114) {
      x2 = 13;
    } else if (x3 !== null && x3 === 116) {
      x2 = 9;
    } else if (x3 !== null && x3 === 118) {
      x2 = 11;
    } else {
      x2 = c2;
    }
    return x2;
  }
  offset.value += bitOf(radix === 16) + bitOf(braces);
  let result: u32 = 0 as u32;
  let digits: i32 = 0 as i32;
  while (digits < maxDigits) {
    const at6 = offset.value;
    const c: u32 | null = at6 < s.length ? fromU32(s[at6]) : null;
    if (c === null) break;
    const digit: u32 | null = toDigit(c, radix);
    if (digit === null) break;
    result = ((Math.imul(result, radix) >>> 0) + digit) >>> 0;
    offset.value++;
    digits = (digits + 1) | 0;
  }
  if (digits < minDigits || (braces && !isAt(offset.value, ch("}"))) || result > 0x10ffff) return null;
  offset.value += bitOf(braces);
  if ((result & 0xfffffc00) >>> 0 === 55296) {
    const at6 = offset.value;
    if (at6 < s.length) {
      const next = s[at6];
      let ahead: usize = offset.value + 1;
      let trail: u32;
      if (isAt(offset.value, ch("\\"))) {
        const lent = new Ref<usize>(ahead);
        const result2 = unescapeAt(s, lent);
        ahead = lent.value;
        trail = result2 ?? 0;
      } else {
        trail = next;
      }
      if ((trail & 0xfffffc00) >>> 0 === 56320) {
        offset.value = ahead;
        result = getSupplementary(result, trail);
      }
    }
  }
  return result;
}
