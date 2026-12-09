// The name and the version in a package.json that is plain JSON, without a tree.
import { ctz64, eq, equalBits, load, min8, or, simd128, splat8, u64 } from "dough";

const UNSURE = -1, DEEPEST = 32;
const isDigit = (c: u8): boolean => c >= 48 && c <= 57;
const isHex = (c: u8): boolean => isDigit(c) || ((c | 32) >= 97 && (c | 32) <= 102);
const byteAt = (text: Uint8Array, at: usize): u8 => (at < text.length ? text[at] : 0);

function afterSpace(text: Uint8Array, from: usize): usize {
  if (byteAt(text, from) > 32) return from;
  const d = simd128();
  let at = from;
  for (; at + 16 <= text.length; at += 16) {
    const v = load(d, text, at), is = (c: u8): U8<128> => eq(v, splat8(d, c));
    const others = equalBits(or(or(is(32), is(10)), or(is(13), is(9))), splat8(d, 0));
    if (others !== 0n) return at + ctz64(others);
  }
  while (at < text.length && (text[at] === 32 || text[at] === 10 || text[at] === 13 || text[at] === 9)) at++;
  return at;
}

function nextSpecial(text: Uint8Array, from: usize): usize {
  const d = simd128();
  let at = from;
  for (; at + 16 <= text.length; at += 16) {
    const v = load(d, text, at);
    const found = equalBits(v, splat8(d, 34)) | equalBits(v, splat8(d, 92)) | equalBits(v, min8(v, splat8(d, 31)));
    if (found !== 0n) return at + ctz64(found);
  }
  while (at < text.length && text[at] !== 34 && text[at] !== 92 && text[at] >= 32) at++;
  return at;
}

function afterString(text: Uint8Array, quote: usize): int {
  for (let at = nextSpecial(text, quote + 1); ; at = nextSpecial(text, at + 2)) {
    if (byteAt(text, at) === 34) return at + 1;
    if (byteAt(text, at) !== 92) return UNSURE;
    const next = byteAt(text, at + 1);
    if (next === 117 ? ![2, 3, 4, 5].every(i => isHex(byteAt(text, at + i))) : ![34, 92, 47, 98, 102, 110, 114, 116].includes(next)) return UNSURE;
  }
}

function afterDigits(text: Uint8Array, from: usize): int {
  let at = from;
  while (isDigit(byteAt(text, at))) at++;
  return at === from || at - from > 15 ? UNSURE : at;
}

function afterNumber(text: Uint8Array, from: usize): int {
  const first = byteAt(text, from) === 45 ? from + 1 : from, end = afterDigits(text, first);
  if (end < 0 || (byteAt(text, first) === 48 && end > first + 1)) return UNSURE;
  return byteAt(text, end) === 46 ? afterDigits(text, end + 1) : end;
}

function isWord(text: Uint8Array, at: usize, word: string): boolean {
  for (let i = 0; i < word.length; i++) if (byteAt(text, at + i) !== word.charCodeAt(i)) return false;
  return true;
}

const afterWord = (text: Uint8Array, at: usize, word: string): int => (isWord(text, at, word) ? at + word.length : UNSURE);

function afterValue(text: Uint8Array, at: usize, depth: int): int {
  switch (byteAt(text, at)) {
    case 34: return afterString(text, at);
    case 91: return afterMembers(text, at, 93, depth + 1, null);
    case 123: return afterMembers(text, at, 125, depth + 1, null);
    case 102: return afterWord(text, at, "false");
    case 110: return afterWord(text, at, "null");
    case 116: return afterWord(text, at, "true");
    default: return afterNumber(text, at);
  }
}

/** Where they begin, and above that how long they are, in 16 bits each */
class Found {
  name: u32 = 0;
  version: u32 = 0;

  /** Whether it is known what the member means */
  note(text: Uint8Array, key: usize, keyEnd: usize, value: usize, end: usize): boolean {
    if (nextSpecial(text, key + 1) + 1 !== keyEnd) return false;
    const isName = this.name === 0 && isWord(text, key, '"name"');
    if (byteAt(text, value) !== 34 || !(isName || (this.version === 0 && isWord(text, key, '"version"')))) return true;
    if (nextSpecial(text, value + 1) + 1 !== end || end - value > 1024) return false;
    const place = ((value + 1) | ((end - value - 2) << 16)) >>> 0;
    if (isName) this.name = place;
    else this.version = place;
    return true;
  }
}

function afterMembers(text: Uint8Array, open: usize, close: u8, depth: int, found: Found | null): int {
  let at = afterSpace(text, open + 1);
  if (depth > DEEPEST) return UNSURE;
  if (byteAt(text, at) === close) return at + 1;
  for (;;) {
    const key = at;
    let keyEnd = 0;
    if (close === 125) {
      const after = byteAt(text, at) === 34 ? afterString(text, at) : UNSURE;
      if (after < 0) return UNSURE;
      keyEnd = after;
      at = afterSpace(text, after);
      if (byteAt(text, at) !== 58) return UNSURE;
      at = afterSpace(text, at + 1);
    }
    const end = afterValue(text, at, depth);
    if (end < 0 || found?.note(text, key, keyEnd, at, end) === false) return UNSURE;
    at = afterSpace(text, end);
    if (byteAt(text, at) === close) return at + 1;
    if (byteAt(text, at) !== 44) return UNSURE;
    at = afterSpace(text, at + 1);
  }
}

/** As in `Found`, the version above the name. 0 if it takes the parser to tell. */
export function nameAndVersion(text: Uint8Array): u64 {
  const found = new Found(), open = afterSpace(text, 0);
  if (text.length > 0xffff || byteAt(text, open) !== 123) return 0n;
  const end = afterMembers(text, open, 125, 0, found);
  return end < 0 || afterSpace(text, end) < text.length || found.name === 0 || found.version === 0 ? 0n : u64(found.name) | (u64(found.version) << 32n);
}
