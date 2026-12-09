// Made by tools/from-rust/cc.sh.
import { bitOf, ch } from "dough";
import { isAsciiAlphanumeric, isAsciiDigit, isAsciiHexDigit, isSameLowered } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { makeAsciiLowercase, trimAscii, trimAsciiStart, utf8Of, zeros } from "../rust/buf.ts";
import { toDigit } from "../rust/integers.ts";
import { AsmText } from "./records.ts";
import { Lower } from "./records-4.ts";
import { ThrownString } from "./records-8.ts";

export function isInName(c: u8): boolean {
  return isAsciiAlphanumeric(c) || c === 95 || c === 46 || c === 36 || c >= 128;
}

/** `text` starts with the opening quote. */
export function lengthOfString(text: Bytes): usize {
  let at: usize = 1;
  for (;;) {
    const at6 = at;
    if (!(at6 < text.length)) break;
    const c = text[at6];
    at += 1 + bitOf(c === ch("\\"));
    if (c === ch('"')) break;
  }
  return Math.min(at, text.length);
}

/** `text` starts with the apostrophe. The closing one may be left out. */
export function lengthOfCharacter(text: Bytes): usize {
  const end = 1 < text.length && text[1] === ch("\\") ? 3 : 2;
  return Math.min(end + bitOf(end < text.length && text[end] === ch("'")), text.length);
}

/** Zero at the end. */
export function asmTextAt(asmText: AsmText, i: usize): u8 {
  return i < asmText.rest.length ? asmText.rest[i] : 0;
}

export function asmTextTake(asmText: AsmText, n: usize): Bytes {
  const at = Math.min(n, asmText.rest.length);
  const taken = asmText.rest.subarray(0, at);
  const rest = asmText.rest.subarray(at);
  const taken2 = taken;
  const rest2 = rest;
  asmText.rest = rest2;
  return taken2;
}

export function asmTextTakeWhile(asmText: AsmText, isIn: (a: u8) => boolean): Bytes {
  let count = 0;
  for (const item of asmText.rest) {
    if (!isIn(item)) break;
    count++;
  }
  return asmTextTake(asmText, count);
}

/** Skips blanks. */
export function asmTextPeek(asmText: AsmText): u8 {
  asmText.rest = trimAsciiStart(asmText.rest);
  return asmTextAt(asmText.copy(), 0);
}

export function asmTextIsOver(asmText: AsmText): boolean {
  return asmTextPeek(asmText) === 0;
}

export function asmTextEat(asmText: AsmText, c: u8): boolean {
  const isNext = asmTextPeek(asmText) === c;
  asmTextTake(asmText, bitOf(isNext));
  return isNext;
}

export function asmTextExpect(asmText: AsmText, c: u8): void {
  const x = asmTextEat(asmText, c);
  if (x) return;
  throw new ThrownString(`"${utf8Of(c)}" expected`);
}

/** May be empty. */
export function asmTextWord(asmText: AsmText): Bytes {
  asmTextPeek(asmText);
  return asmTextTakeWhile(asmText, isInName);
}

export function asmTextEatWord(asmText: AsmText, word: Bytes): boolean {
  const behind = asmText.copy();
  const isNext = isSameLowered(asmTextWord(behind), word);
  if (isNext) asmText.become(behind.copy());
  return isNext;
}

/** A word, or anything in quotes. */
export function asmTextName(asmText: AsmText): Bytes {
  if (asmTextPeek(asmText) === ch('"')) {
    const quoted: Bytes = asmTextTake(asmText, lengthOfString(asmText.rest));
    return quoted.subarray(1, Math.max(quoted.length, 2) - 1);
  }
  const x: Bytes = asmTextTakeWhile(asmText, (c: u8): boolean => isInName(c) || c === 64 || c === 63);
  if (x.length === 0) throw new ThrownString("name expected");
  return x;
}

/** Up to a comma outside of brackets and quotes, which is dropped. */
export function asmTextItem(asmText: AsmText): Bytes {
  let at: usize = 0;
  let depth: i32 = 0;
  outer: for (;;) {
    const at6 = at;
    if (!(at6 < asmText.rest.length)) break;
    const c = asmText.rest[at6];
    matched: {
      switch (c) {
        case ch(","): {
          if (depth === 0) break outer;
          break;
        }
        case ch("("):
        case ch("["):
        case ch("{"): {
          depth++;
          break matched;
        }
        case ch(")"):
        case ch("]"):
        case ch("}"): {
          depth--;
          break matched;
        }
        case ch('"'): {
          at += lengthOfString(asmText.rest.subarray(at)) - 1;
          break matched;
        }
        case ch("'"): {
          at += lengthOfCharacter(asmText.rest.subarray(at)) - 1;
          break matched;
        }
      }
    }
    at++;
  }
  const item: Bytes = asmTextTake(asmText, at);
  asmTextTake(asmText, 1);
  return trimAscii(item);
}

/** Behind the backslash. */
export function asmTextEscaped(asmText: AsmText): u8 {
  const c = asmTextAt(asmText.copy(), 0);
  const value = (digits: Bytes, base: u32): u8 => {
    let sum: u32 = 0;
    for (const item of digits) {
      const item2: u32 | null = toDigit(item, base);
      if (item2 === null) continue;
      sum = (Math.imul(sum, base) >>> 0) + item2;
    }
    return sum & 255;
  };
  if (isAsciiDigit(c)) {
    const count = Math.min(asmText.rest.length, 3);
    let count2 = 0;
    for (let i = 0; i < count; i++) {
      const item = asmText.rest[i];
      if (!isAsciiDigit(item)) break;
      count2++;
    }
    return value(asmTextTake(asmText, count2), 8);
  }
  asmTextTake(asmText, 1);
  switch (c) {
    case ch("b"): {
      return 8;
    }
    case ch("f"): {
      return 12;
    }
    case ch("n"): {
      return 10;
    }
    case ch("r"): {
      return 13;
    }
    case ch("t"): {
      return 9;
    }
    case ch("v"): {
      return 11;
    }
    case ch("x"):
    case ch("X"): {
      return value(
        asmTextTakeWhile(asmText, (c2: u8): boolean => isAsciiHexDigit(c2)),
        16,
      );
    }
    default: {
      return c;
    }
  }
}

export function asmTextString(asmText: AsmText): Buf {
  asmTextExpect(asmText, ch('"'));
  const all = new Buf();
  for (;;) {
    const x = asmTextTake(asmText, 1);
    if (x.length === 1 && x[0] === ch('"')) return all;
    if (x.length === 1 && x[0] === ch("\\")) {
      all.push(asmTextEscaped(asmText));
    } else if (x.length === 1) {
      const c = x[0];
      all.push(c);
    } else {
      throw new ThrownString("unterminated string");
    }
  }
}

export function newLower(word: Bytes): Lower {
  const it = new Lower(zeros(32), 0);
  if (word.length <= 32) {
    const room: Bytes = it.first.subarray(0, word.length);
    room.set(word);
    makeAsciiLowercase(room);
    it.second = word.length;
  }
  return it;
}

export function lowerDeref(lower2: Lower): Bytes {
  return lower2.first.subarray(0, lower2.second);
}
