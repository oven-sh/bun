// The searches that Bun does with Highway. They say -1 if there is nothing.
import { ch, ctz64, eq, equalBits, gt, load, or, popcount64, simd128, splat8, sub, topBits } from "dough";
import { hasCode } from "./bytes.ts";

/** The quote, a backslash, or what is not printable ASCII. */
export function indexOfInterestingInString(text: Uint8Array, quote: u8): int {
  const d = simd128();
  let i = 0;
  for (; i + d.bytes <= text.length; i += d.bytes) {
    const v = load(d, text, i);
    const odd = gt(sub(v, splat8(d, 0x20)), splat8(d, 0x7e - 0x20));
    const found = topBits(or(odd, or(eq(v, splat8(d, quote)), eq(v, splat8(d, ch("\\"))))));
    if (found !== 0n) return i + ctz64(found);
  }
  for (; i < text.length; i++) if (text[i] === quote || text[i] === ch("\\") || text[i] < 0x20 || text[i] > 0x7e) return i;
  return -1;
}

/** What ends a comment or a line, or is not ASCII */
export function indexOfInterestingInComment(text: Uint8Array): int {
  const d = simd128();
  let i = 0;
  for (; i + d.bytes <= text.length; i += d.bytes) {
    const v = load(d, text, i);
    const found = topBits(or(or(v, eq(v, splat8(d, ch("*")))), or(eq(v, splat8(d, ch("\r"))), eq(v, splat8(d, ch("\n"))))));
    if (found !== 0n) return i + ctz64(found);
  }
  for (; i < text.length; i++) if (text[i] === ch("*") || text[i] === ch("\r") || text[i] === ch("\n") || text[i] > 127) return i;
  return -1;
}

export function indexOfNewlineOrNonAsciiOrHashOrAt(text: Uint8Array): int {
  const d = simd128();
  let i = 0;
  for (; i + d.bytes <= text.length; i += d.bytes) {
    const v = load(d, text, i);
    const odd = gt(sub(v, splat8(d, 0x20)), splat8(d, 0x7f - 0x20));
    const found = topBits(or(odd, or(eq(v, splat8(d, ch("#"))), eq(v, splat8(d, ch("@"))))));
    if (found !== 0n) return i + ctz64(found);
  }
  for (; i < text.length; i++) if (text[i] === ch("#") || text[i] === ch("@") || text[i] < 0x20 || text[i] > 127) return i;
  return -1;
}

/** Or the length */
export function indexOfNewlineOrNonAscii(text: Uint8Array, from: usize): usize {
  const d = simd128();
  let i = from;
  for (; i + d.bytes <= text.length; i += d.bytes) {
    const found = topBits(gt(sub(load(d, text, i), splat8(d, 0x20)), splat8(d, 0x7f - 0x20)));
    if (found !== 0n) return i + ctz64(found);
  }
  while (i < text.length && text[i] >= 0x20 && text[i] <= 127) i++;
  return i;
}

function outside(v: U8<128>, least: u8, most: u8): u64 {
  "use inline";
  const d = simd128();
  return topBits(gt(sub(v, splat8(d, least)), splat8(d, (most - least) & 255)));
}

/** A control character but those from the tab to `lastSpace`, or a byte that may begin a character that is not seen. Or the length. */
export function nextSuspect(text: Uint8Array, from: usize, lastSpace: u8): usize {
  const d = simd128();
  let i = from;
  for (; i + d.bytes <= text.length; i += d.bytes) {
    const v = load(d, text, i);
    let found = outside(v, 0x20, 0x7e) & outside(v, 9, lastSpace);
    if (found === 0n) continue;
    found &= outside(v, 0x80, 0xc1) & outside(v, 0xc3, 0xcc) & outside(v, 0xce, 0xd7) & outside(v, 0xd9, 0xe0) & outside(v, 0xe4, 0xee) & outside(v, 0xf4, 0xff);
    if (found !== 0n) return i + ctz64(found);
  }
  while (i < text.length && text[i] >= 0x20 && text[i] < 0x7f) i++;
  return i;
}

function wordBits(v: U8<128>): u64 {
  "use inline";
  const d = simd128();
  const others = outside(or(v, splat8(d, 0x20)), ch("a"), ch("z")) & outside(v, ch("0"), ch("9"));
  return (others ^ 0xffffn) | topBits(or(v, or(eq(v, splat8(d, ch("_"))), eq(v, splat8(d, ch("$"))))));
}

/** The first byte does not count. */
export function countTokenStarts(text: Uint8Array): usize {
  const d = simd128(), last = new Uint8Array(d.bytes).fill(ch(" "));
  let count = 0, wasInWord: u64 = 0n;
  for (let i = 0; i < text.length; i += d.bytes) {
    if (i + d.bytes > text.length) last.set(text.subarray(i));
    const v = i + d.bytes > text.length ? load(d, last, 0) : load(d, text, i), words = wordBits(v);
    const blanks = topBits(or(eq(v, splat8(d, ch(" "))), eq(v, splat8(d, 9))));
    count += d.bytes - popcount64(blanks | (words & ((words << 1n) | wasInWord)) | (i === 0 ? 1n : 0n));
    wasInWord = words >> 15n;
  }
  return count;
}

export function indexOfSpaceOrNewlineOrNonAscii(text: Uint8Array, from: u32): int {
  for (let i = from; i < text.length; i++) if (text[i] <= 0x20 || text[i] > 127) return i;
  return -1;
}

export function indexOfNeedsEscape(text: Uint8Array, quote: u8): int {
  const d = simd128();
  const other = quote === ch("`") ? ch("$") : quote;
  let i = 0;
  for (; i + d.bytes <= text.length; i += d.bytes) {
    const v = load(d, text, i);
    const odd = or(gt(sub(v, splat8(d, 0x20)), splat8(d, 0x7e - 0x20)), eq(v, splat8(d, other)));
    const found = topBits(or(odd, or(eq(v, splat8(d, quote)), eq(v, splat8(d, ch("\\"))))));
    if (found !== 0n) return i + ctz64(found);
  }
  for (; i < text.length; i++)
    if (text[i] === quote || text[i] === other || text[i] === ch("\\") || text[i] < 0x20 || text[i] > 0x7e) return i;
  return -1;
}

export function indexOfAny(text: Uint8Array, wanted: string): int {
  const d = simd128();
  let i = 0;
  for (; i + d.bytes <= text.length; i += d.bytes) {
    const v = load(d, text, i);
    let found: u64 = 0n;
    for (let k = 0; k < wanted.length; k++) found |= equalBits(v, splat8(d, wanted.charCodeAt(k) & 255));
    if (found !== 0n) return i + ctz64(found);
  }
  for (; i < text.length; i++) if (hasCode(wanted, text[i])) return i;
  return -1;
}

export function isAsciiWithoutNull(text: Uint8Array): boolean {
  const d = simd128();
  let i = 0;
  for (; i + d.bytes <= text.length; i += d.bytes) {
    const v = load(d, text, i);
    if (topBits(or(v, eq(v, splat8(d, 0)))) !== 0n) return false;
  }
  for (; i < text.length; i++) if (text[i] === 0 || text[i] > 127) return false;
  return true;
}
