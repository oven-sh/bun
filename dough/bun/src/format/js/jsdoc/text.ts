"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, cut } from "../../../../rust/bytes.ts";
import { checkedAddUsize, checkedMulUsize } from "../../../../rust/integers.ts";
import { ch } from "dough";
import { firstChar, lastChar } from "../../text.ts";

/** `str::trimStartMatches` */
export function trimStartMatches(text: Bytes, matches: (a: u32) => boolean): Bytes {
  "use inline";
  for (;;) {
    const char = firstChar(text);
    if (!(char !== null && matches(char[0]))) break;
    const len = char[1];
    text = cut(text, len);
  }
  return text;
}

/** `str::trimEndMatches` */
export function trimEndMatches(text: Bytes, matches: (a: u32) => boolean): Bytes {
  "use inline";
  for (;;) {
    const char = lastChar(text);
    if (!(char !== null && matches(char[0]))) break;
    const len = char[1];
    text = cut(text, 0, text.length - len);
  }
  return text;
}

export function pushSpaces(out: Pinned<Buf>, n: usize): void {
  "use inline";
  out.resize(out.length + n, ch(" "));
}

/** Parses the ASCII digits `digits` as a number. */
export function parseIndex(digits: Bytes): usize | null {
  let sum: usize | null = 0;
  for (const digit of digits) {
    if (sum === null) break;
    const f = (all: usize, given: u8): usize | null => {
      const mulUsize = checkedMulUsize(all, 10);
      if (mulUsize === null) return null;
      return checkedAddUsize(mulUsize, (given - ch("0")) & 255);
    };
    sum = f(sum, digit);
  }
  return sum;
}

export function pushNumber(out: Pinned<Buf>, number: usize): void {
  out.addText(String(number));
}
