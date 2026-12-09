"use on demand";
"use among threads";
import { charInBytes } from "../../../rust/buf.ts";
import { type Bytes, cut, endsWithText } from "../../../rust/bytes.ts";
import { holdsFor } from "../../../rust/core.ts";
import { isAsciiCode } from "../../../rust/formatting.ts";
import { anyFrom, either } from "../../../rust/lists.ts";
import { Vec, isSameList, partitionPoint, pinned } from "../../../rust/vec.ts";
import { bitOf, subarray, u64 } from "dough";
import { firstNonAscii } from "../../bun-core/string/immutable.ts";
import { EMOJI, EMOJI_MODIFIER_BASE, NARROW_EMOJI, OXFMT_ZERO_WIDTH, WIDE } from "./width-tables.ts";
import { Flavor, flavorIsOxfmt } from "../options.ts";
import { oddBlocks } from "../../model/highway.ts";

function isIn(table: Lasting<[u32, u32][]>, c: u32): boolean {
  "use inline";
  const after = partitionPoint(table, 0, table.length, range => range[0] <= c);
  return after > 0 && c <= table[after - 1][1];
}

const VARIATION_SELECTOR_16: u32 = 65039;
const ZERO_WIDTH_JOINER: u32 = 8205;
const COMBINING_ENCLOSING_KEYCAP: u32 = 8419;

function isSkinTone(c: u32): boolean {
  "use inline";
  return c >= 0x1f3fb && c <= 0x1f3ff;
}

function isRegionalIndicator(c: u32): boolean {
  "use inline";
  return c >= 0x1f1e6 && c <= 0x1f1ff;
}

/**
 * Returns how many characters at the start of `chars` form one emoji, as the `emoji-regex` package defines it. This
 * accepts any sequence that's joined like an emoji, while the package only accepts the ones recommended for
 * interchange.
 */
function emojiLen(chars: Lasting<u32[]>): usize {
  const first = 0 < chars.length ? chars[0] : 0;
  switch (first) {
    case 35:
    case 42:
    case 48:
    case 49:
    case 50:
    case 51:
    case 52:
    case 53:
    case 54:
    case 55:
    case 56:
    case 57: {
      const mark = (1 < chars.length ? chars[1] : 0) === VARIATION_SELECTOR_16 ? 2 : 1;
      if ((mark < chars.length ? chars[mark] : 0) === COMBINING_ENCLOSING_KEYCAP) return mark + 1;
      return 0;
    }
  }
  if (isRegionalIndicator(first)) {
    if (isRegionalIndicator(1 < chars.length ? chars[1] : 0)) return 2;
    return 0;
  }
  if (!isIn(EMOJI, first)) return 0;
  let len: usize = 0;
  for (;;) {
    const at = len;
    const base = at < chars.length ? chars[at] : 0;
    len++;
    const holds =
      (len < chars.length ? chars[len] : 0) === VARIATION_SELECTOR_16 ||
      holdsFor(len, at => isSkinTone(at < chars.length ? chars[at] : 0) && isIn(EMOJI_MODIFIER_BASE, base));
    if (holds) len++;
    // The flags of England, Scotland and Wales.
    if (base === 0x1f3f4) {
      const char = len < chars.length ? chars[len] : 0;
      if (char >= 0xe0020 && char <= 0xe007e) {
        for (;;) {
          const char = len < chars.length ? chars[len] : 0;
          if (!(char >= 0xe0020 && char <= 0xe007e)) break;
          len++;
        }
        if ((len < chars.length ? chars[len] : 0) === 0xe007f) len++;
      }
    }
    if (
      (len < chars.length ? chars[len] : 0) === ZERO_WIDTH_JOINER &&
      holdsFor(len + 1, at => isIn(EMOJI, at < chars.length ? chars[at] : 0))
    ) {
      len++;
    } else {
      return len;
    }
  }
}

/**
 * The `unicode-width` crate, which oxfmt measures with, counts every character up to U+00A0 in a text as one column.
 * Prettier gives a control character zero width.
 */
function controlCharacterHasWidth(flavor: Flavor): boolean {
  return flavorIsOxfmt(flavor);
}

function widthOfNonAscii(text: Bytes, flavor: Flavor): u32 {
  "use cold";
  let width: u32 = 0;
  let rest = text;
  // ASCII only needs a closer look next to non-ASCII characters. For example, `#` is part of an emoji before a
  // keycap, or when joined to one.
  while (rest.length !== 0) {
    const ascii = firstNonAscii(rest) ?? rest.length;
    const plain = ascii === rest.length ? ascii : Math.max(ascii - 1, 0);
    let count = 0;
    for (let i = 0; i < plain; i++) {
      if (!(isPrintable(rest[i]) || controlCharacterHasWidth(flavor))) continue;
      count++;
    }
    width = (width + (count >>> 0)) >>> 0;
    rest = cut(rest, plain);
    let len: usize = ascii - plain;
    for (;;) {
      let count = 0;
      for (let i = len; i < rest.length; i++) {
        if (isAsciiCode(rest[i])) break;
        count++;
      }
      len += count;
      if (len === rest.length || !endsWithText(cut(rest, 0, len), "\xe2\x80\x8d")) break;
      len++;
    }
    const more = widthOfCharacters(cut(rest, 0, len), flavor);
    width = (width + more) >>> 0;
    rest = cut(rest, len);
  }
  return width;
}

/**
 * True if the `unicode-width` crate gives `c` zero width after `before`. These are the other ligatures it knows, where
 * `before` already counts as one column.
 */
function endsLigature(before: Lasting<u32[]>, c: u32): boolean {
  switch (c) {
    case 6016:
    case 6017:
    case 6018:
    case 6020:
    case 6021:
    case 6022:
    case 6023:
    case 6025:
    case 6026:
    case 6027:
    case 6028:
    case 6030:
    case 6031:
    case 6032:
    case 6033:
    case 6034:
    case 6035:
    case 6037:
    case 6038:
    case 6039:
    case 6040:
    case 6043:
    case 6044:
    case 6045:
    case 6048:
    case 6050:
    case 6055:
    case 6059:
    case 6060:
    case 6063: {
      // A Khmer letter under another one.
      const all: Lasting<u32[]> = [6098];
      return before.length >= 1 && isSameList(subarray(before, before.length - 1), all, (x, y) => x === y);
    }
    case 42236:
    case 42237:
      if (before.length >= 1 && before[before.length - 1] >= 42232 && before[before.length - 1] <= 42235) return true;
      return false;
    case 1500: {
      // Two Lisu tone letters.
      // Hebrew alef and lamed, two consonants of Tifinagh, Old Turkic, each with a joiner.
      const all: Lasting<u32[]> = [1488, 8205];
      return before.length >= 2 && isSameList(subarray(before, before.length - 2), all, (x, y) => x === y);
    }
  }
  if ((c >= 11569 && c <= 11621) || c === 11631) {
    if (
      before.length >= 2 &&
      ((before[before.length - 2] >= 11569 && before[before.length - 2] <= 11621) || before[before.length - 2] === 11631) &&
      before[before.length - 1] === 8205
    )
      return true;
    return false;
  }
  switch (c) {
    case 68611: {
      const all: Lasting<u32[]> = [68658, 8205];
      return before.length >= 2 && isSameList(subarray(before, before.length - 2), all, (x, y) => x === y);
    }
  }
  return false;
}

function widthOfCharacters(text: Bytes, flavor: Flavor): u32 {
  const chars = pinned(new Vec<u32>(256));
  for (let next: usize = 0; next < text.length;) {
    const found = charInBytes(text, next);
    next = next + found[1];
    chars.push(found[0]);
  }
  let width: u32 = 0;
  let i: usize = 0;
  // The `unicode-width` crate treats an Arabic lam and the alef after it as one ligature.
  let followsLam: boolean = false;
  for (;;) {
    if (i >= chars.length) break;
    const c = chars.room[i];
    let isAlefOfLigature: boolean = followsLam && flavorIsOxfmt(flavor);
    if (isAlefOfLigature) {
      // A joiner or non-joiner between them breaks the ligature.
      switch (c) {
        case 1570:
        case 1571:
        case 1573:
        case 1575:
        case 1649:
        case 1650:
        case 1651:
        case 1653:
        case 1907:
        case 1908:
          isAlefOfLigature = true;
          break;
        default:
          isAlefOfLigature = false;
      }
    }
    let holds: boolean;
    switch (c) {
      case 1604:
      case 1717:
      case 1718:
      case 1719:
      case 1720:
      case 1898:
      case 2214:
      case 2247:
        holds = true;
        break;
      default:
        holds = false;
    }
    let holds2 = holds;
    if (!holds2) {
      let holds: boolean = followsLam && isIn(OXFMT_ZERO_WIDTH, c);
      if (holds) {
        let holds2: boolean;
        switch (c) {
          case 1541:
          case 2192:
          case 2193:
          case 2274:
          case 8204:
          case 8205:
          case 8293:
          case 8294:
          case 8295:
          case 8296:
          case 8297:
            holds2 = true;
            break;
          default:
            holds2 = false;
        }
        holds = !holds2;
      }
      holds2 = holds;
    }
    followsLam = holds2;
    // No emoji that `emoji-regex` knows starts with a skin tone, so the joiner after it counts as a column.
    const len = emojiLen(subarray(chars.room, i, chars.length));
    const emojiLen2 = len >= 2 && isSkinTone(c) && !flavorIsOxfmt(flavor) ? 1 : len;
    if (emojiLen2 !== 0) {
      const more = emojiLen2 === 1 && isIn(NARROW_EMOJI, c) ? 1 : 2;
      width = (width + more) >>> 0;
      i += emojiLen2;
      continue;
    }
    i++;
    let x: u32;
    if (c <= 31 || (c >= 127 && c <= 159)) x = bitOf(controlCharacterHasWidth(flavor));
    else if (c >= 32 && c <= 126) x = 1;
    else if ((c >= 0x300 && c <= 879) || (c >= 65024 && c <= 65039)) x = 0;
    else if (isAlefOfLigature) x = 0;
    else if (flavorIsOxfmt(flavor) && endsLigature(subarray(chars.room, 0, i - 1), c)) x = 0;
    else if (flavorIsOxfmt(flavor) && isIn(OXFMT_ZERO_WIDTH, c)) x = 0;
    else if (isIn(WIDE, c)) x = 2;
    else x = 1;
    width = (width + x) >>> 0;
  }
  return width;
}

/**
 * True if `isPlain` is true for every byte. It checks whole blocks without branching, which the compiler vectorizes,
 * so `isPlain` has to be branch-free too.
 */
function allBytes(text: Bytes, isPlain2: (a: u8) => boolean): boolean {
  const length = text.length;
  const count = Math.trunc(length / 64);
  const rest = cut(text, length - (length % 64));
  let found: boolean = true;
  for (let i = 0; i < count; i++) {
    const block = text.subarray(i * 64, (i + 1) * 64);
    let sum: u8 = 0;
    for (const item of block) sum |= bitOf(!isPlain2(item));
    if (sum !== 0) {
      found = false;
      break;
    }
  }
  if (!found) return false;
  let sum: u8 = 0;
  for (const item of rest) sum |= bitOf(!isPlain2(item));
  return sum === 0;
}

/** 0x20 to 0x7E */
function isPrintable(byte: u8): boolean {
  "use inline";
  return ((byte - 32) & 255) < 95;
}

/** True if `text` is a single line of printable ASCII, so its width equals its length. */
export function isAllPrintable(text: Bytes): boolean {
  return allBytes(text, isPrintable);
}

/** Number of bytes that each bit of `OddBlocks` covers. */
const BLOCK: usize = 64;

export function oddBlocksMark(self: Pinned<Vec<u64>>, source: Bytes): void {
  "use inline";
  oddBlocks(source, self);
}

/**
 * True if the text from `start` to `end`, which has no tab or line break, is as many columns wide as it has bytes
 * and has no backslash. False negatives are possible.
 */
export function oddBlocksIsPlain(self: Pinned<Vec<u64>>, start: u32, end: u32): boolean {
  "use inline";
  const from = Math.trunc(start / BLOCK);
  const end2 = Math.trunc(end / BLOCK) + 1;
  return !anyFrom(from, end2, i => {
    const at = Math.trunc(i / 64);
    return at >= self.length || ((self.room[at] >> u64(i % 64)) & 1n) !== 0n;
  });
}

/** `text` must not contain line breaks. */
export function stringWidth(text: Bytes): u32 {
  "use inline";
  return stringWidthAs(text, Flavor.Prettier);
}

/** Same, with `flavor`'s width rules. */
export function stringWidthAs(text: Bytes, flavor: Flavor): u32 {
  "use inline";
  if (allBytes(text, byte => either(isPrintable(byte), byte === 127))) return text.length >>> 0;
  return widthOfNonAscii(text, flavor);
}
