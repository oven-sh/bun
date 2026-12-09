"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, cut, isAsciiLower, isAsciiUpper, isSame, isText, lower, upper } from "../../../rust/bytes.ts";
import { Ref, orderOf } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { isAscii } from "../../../rust/highway.ts";
import { mappedBytes, numberTotalCmp } from "../../../rust/rare.ts";
import { inCase } from "../../../rust/texts.ts";
import { type SliceOf, pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { ch, floatOf, int, latin1, u64, wrapU64 } from "dough";
import { fmtParseF64, hexPairValue } from "../../bun-core/fmt.ts";
import { containsChar, firstNonAscii } from "../../bun-core/string/immutable.ts";
import { type Wtf8Codepoints, wtf8Codepoints, wtf8CodepointsNext, wtf8ToUtf16 } from "../../bun-core/string/immutable/wtf8-text.ts";
import { charAndSize, isIdentifierStart, isTypeScriptIdentifierPart, lastChar } from "../../bun-core/string/index.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Utf8Chunks } from "../../model/core/str/lossy.ts";
import { numberToString as atomNumberToString } from "../../sema/atom.ts";

/** The last code point of `text`. */
export function lastCodePoint(text: Bytes): u32 | null {
  "use inline";
  return text.length !== 0 ? lastChar(text)[0] >>> 0 : null;
}

/**
 * Returns what follows `prefix` in `text`, if `/^prefix/iu` matches. `prefix` must be ASCII without capitals.
 *
 * With these flags U+017F matches `s` and U+212A matches `k`, and both match `\w`. No other non-ASCII character
 * case-folds to an ASCII character.
 */
export function stripPrefixIgnoringCase(text: Bytes, prefix: Bytes): Bytes | null {
  let rest = text;
  for (const c of prefix) {
    const bytes = rest;
    if (bytes.length >= 1) {
      const first = bytes[0];
      const rest2 = cut(bytes, 1);
      if (lower(first) === c) {
        rest = rest2;
        continue;
      }
    }
    done2: {
      if (bytes.length >= 2 && bytes[0] === 197 && bytes[1] === 191) {
        const rest2 = cut(bytes, 2);
        if (c === ch("s")) {
          rest = rest2;
          break done2;
        }
      }
      {
        if (!(bytes.length >= 3 && bytes[0] === 226 && bytes[1] === 132 && bytes[2] === 170)) return null;
        const rest2 = cut(bytes, 3);
        if (c !== ch("k")) return null;
        rest = rest2;
      }
    }
  }
  return rest;
}

/** The first byte of the non-ASCII character that case-folds to `c`, or `c` if there's none. */
export function firstByteOfOtherCase(c: u8): u8 {
  "use inline";
  if (c === ch("s")) return 197;
  if (c === ch("k")) return 226;
  return c;
}

/** `/^\w/iu.test(text)` */
export function startsWithWordIgnoringCase(text: Bytes): boolean {
  "use inline";
  if (
    (text.length >= 1 &&
      ((text[0] >= ch("0") && text[0] <= ch("9")) ||
        (text[0] >= ch("A") && text[0] <= ch("Z")) ||
        text[0] === ch("_") ||
        (text[0] >= ch("a") && text[0] <= ch("z")))) ||
    (text.length >= 2 && text[0] === 197 && text[1] === 191) ||
    (text.length >= 3 && text[0] === 226 && text[1] === 132 && text[2] === 170)
  )
    return true;
  return false;
}

/** `/\w$/iu.test(text)` */
export function endsWithWordIgnoringCase(text: Bytes): boolean {
  if (
    (text.length >= 1 &&
      ((text[text.length - 1] >= ch("0") && text[text.length - 1] <= ch("9")) ||
        (text[text.length - 1] >= ch("A") && text[text.length - 1] <= ch("Z")) ||
        text[text.length - 1] === ch("_") ||
        (text[text.length - 1] >= ch("a") && text[text.length - 1] <= ch("z")))) ||
    (text.length >= 2 && text[text.length - 2] === 197 && text[text.length - 1] === 191) ||
    (text.length >= 3 && text[text.length - 3] === 226 && text[text.length - 2] === 132 && text[text.length - 1] === 170)
  )
    return true;
  return false;
}

function mapCase(
  text: Bytes,
  isUnchanged: (a: u8) => boolean,
  ascii: (a: Bytes) => Pinned<Buf>,
  unicode: (a: string) => string,
): Cow<Bytes, Pinned<Buf>> {
  if (firstNonAscii(text) === null) {
    if (text.every(x => isUnchanged(x))) return { kind: CowKind.Borrowed, value: text };
    return { kind: CowKind.Owned, value: ascii(text) };
  }
  const out = pinned(new Buf(text.length));
  const iterator: Pinned<Utf8Chunks> = new Utf8Chunks(text);
  for (let chunk = iterator.next(); chunk !== null; chunk = iterator.next()) {
    out.addText(unicode(latin1(chunk.valid)));
    out.add(chunk.invalid);
  }
  return { kind: CowKind.Owned, value: out };
}

/** True if `text` ends with `ending`, ignoring the case of ASCII letters. */
export function endsWithIgnoreAsciiCase(text: Bytes, ending: Bytes): boolean {
  let bytes: Bytes | null;
  if (text.length >= ending.length) {
    const from = text.length - ending.length;
    bytes = from <= text.length ? cut(text, from) : null;
  } else {
    bytes = null;
  }
  return bytes !== null && eqIgnoreAsciiCase(bytes, ending);
}

/** `text.toLowerCase()` */
export function toLowerCase(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  return mapCase(
    text,
    c => !isAsciiUpper(c),
    a => {
      return mappedBytes(a, lower);
    },
    a => {
      return inCase(a, false);
    },
  );
}

/** `text.toUpperCase()` */
export function toUpperCase(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  return mapCase(
    text,
    c => !isAsciiLower(c),
    a => {
      return mappedBytes(a, upper);
    },
    a => {
      return inCase(a, true);
    },
  );
}

/** `text === text.toUpperCase()` */
export function isUpperCase(text: Bytes): boolean {
  "use inline";
  if (isAscii(text)) return !text.some(x => isAsciiLower(x));
  return isSame(cowDeref_U8s(toUpperCase(text)), text);
}

/** `text === text.toLowerCase()` */
export function isLowerCase(text: Bytes): boolean {
  "use inline";
  if (isAscii(text)) return !text.some(x => isAsciiUpper(x));
  return isSame(cowDeref_U8s(toLowerCase(text)), text);
}

/** ESLint's and typescript-eslint's `upperCaseFirst`: `text[0].toUpperCase() + text.slice(1)`. */
export function upperCaseFirst(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  const [c, size]: [i32, usize] = charAndSize(text, 0);
  // For a character outside the BMP, `text[0]` is a lone surrogate, which has no case.
  if (size === 0 || c > 0xffff) return { kind: CowKind.Borrowed, value: text };
  const upperCase = toUpperCase(cut(text, 0, size));
  if (upperCase.kind === CowKind.Borrowed) return { kind: CowKind.Borrowed, value: text };
  const first = upperCase.value;
  first.add(cut(text, size));
  return { kind: CowKind.Owned, value: first };
}

/**
 * The spec's `Decode`. `preserved` has the characters whose escapes are kept: none for `decodeURIComponent`,
 * `;/?:@&=+$,#` for `decodeURI`. Returns `null` where JavaScript throws: an escape is incomplete or isn't UTF-8.
 */
export function decodeUri(text: Bytes, preserved: Bytes): Pinned<Buf> | null {
  const decoded = pinned(new Buf(text.length));
  let at: usize = 0;
  for (;;) {
    const at2 = at;
    if (at2 >= text.length) break;
    const byte = text[at2];
    if (byte !== ch("%")) {
      decoded.push(byte);
      at++;
      continue;
    }
    const to = at + 3;
    if (!(at <= to && to <= text.length && to - at === 3 && text[at] === ch("%"))) return null;
    const high = text[at + 1];
    const low = text[at + 2];
    const first2 = hexPairValue(high, low);
    if (first2 === null) return null;
    let len: usize;
    matched: {
      if (first2 < 128) {
        len = 1;
        break matched;
      }
      if (first2 >= 192 && first2 < 224) {
        len = 2;
        break matched;
      }
      switch (first2) {
        case 224:
        case 225:
        case 226:
        case 227:
        case 228:
        case 229:
        case 230:
        case 231:
        case 232:
        case 233:
        case 234:
        case 235:
        case 236:
        case 237:
        case 238:
        case 239:
          len = 3;
          break matched;
        case 240:
        case 241:
        case 242:
        case 243:
        case 244:
        case 245:
        case 246:
        case 247:
          len = 4;
          break matched;
      }
      return null;
    }
    const bytes2 = pinned(new Buf());
    let found: boolean = true;
    for (let i = 0; i < len; i++) {
      const at2 = at + 3 * i;
      const to = at2 + 3;
      let x: u8 | null;
      if (at2 <= to && to <= text.length && to - at2 === 3 && text[at2] === ch("%")) {
        const high = text[at2 + 1];
        const low = text[at2 + 2];
        x = hexPairValue(high, low);
      } else {
        x = null;
      }
      if (x !== null) bytes2.push(x);
      if (x === null) {
        found = false;
        break;
      }
    }
    if (!found) return null;
    const bytes = bytes2.bytes();
    if (!isUtf8(bytes)) return null;
    if (containsChar(preserved, first2)) decoded.add(cut(text, at, at + 3));
    else decoded.add(bytes2.bytes());
    at += 3 * len;
  }
  return decoded;
}

/** `String(n)` */
export function numberToString(n: number): Buf {
  return atomNumberToString(n);
}

/** True if `text` is an `IdentifierName` without escapes. Reserved words count. */
export function isIdentifierName(text: Bytes): boolean {
  let left = wtf8Codepoints(text);
  let found: u32 | null = null;
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(left);
    const result = wtf8CodepointsNext(ref);
    left = ref.value;
    if (result === null) break;
    found = result[1];
    break;
  }
  const result = found;
  if (!(result !== null && isIdentifierStart(result))) return false;
  let holds: boolean = true;
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(left);
    const result = wtf8CodepointsNext(ref);
    left = ref.value;
    if (result === null) break;
    if (!isTypeScriptIdentifierPart(result[1] | 0)) {
      holds = false;
      break;
    }
  }
  return holds;
}

/**
 * The npm package `natural-compare`, which `sort-keys` and `member-ordering` sort with. It's like
 * `strings::orderUtf16`, but a run of digits compares as a number, and ASCII is ordered punctuation, digits, upper
 * case, lower case.
 */
export function naturalCompare(a: Bytes, b: Bytes): int {
  if (isSame(a, b)) return 0;
  if (firstNonAscii(a) === null && firstNonAscii(b) === null) return compareUnits_U8(a, b);
  return compareUnits(wtf8ToUtf16(a).all(), wtf8ToUtf16(b).all());
}

/** The code unit `code`'s position in the order. */
function rank(code: u32): u32 {
  if (code < 45 || code >= 128) return code;
  switch (code) {
    case 45:
      return 65;
  }
  if (code < 48) return (code - 1) >>> 0;
  if (code < 58) return (code + 18) >>> 0;
  if (code < 65) return (code - 11) >>> 0;
  if (code < 91) return (code + 11) >>> 0;
  if (code < 97) return (code - 37) >>> 0;
  if (code < 123) return (code + 5) >>> 0;
  return (code - 63) >>> 0;
}

function codeAt<U extends SliceOf<number>>(text: U, at: usize): u32 {
  return rank(at < text.length ? text[at] : 0);
}

/** The number that starts at `start`, and where it ends. */
function numberAt(text: Lasting<u16[]>, start: usize): [number, usize] {
  let end: usize = start;
  for (;;) {
    const code = codeAt(text, end);
    if (!(code >= 66 && code < 76)) break;
    end++;
  }
  let value: number;
  if (end - start <= 15) {
    let sum: u64 = 0n;
    for (let i = start; i < end; i++) {
      const code = text[i];
      sum = wrapU64(wrapU64(sum * 10n) + u64(((code & 255) - ch("0")) & 255));
    }
    value = Number(sum);
  } else {
    const all = pinned(new Buf());
    all.reserve(Math.max(end - start, 0));
    for (let i = start; i < end; i++) {
      const code = text[i];
      all.push(code & 255);
    }
    value = fmtParseF64(all.bytes()) ?? floatOf(0x7ff0000000000000n);
  }
  return [value, end];
}

/** The number that starts at `start`, and where it ends. */
function numberAt_U8(text: Bytes, start: usize): [number, usize] {
  let end: usize = start;
  for (;;) {
    const code = codeAt(text, end);
    if (!(code >= 66 && code < 76)) break;
    end++;
  }
  let value: number;
  if (end - start <= 15) {
    let sum: u64 = 0n;
    for (let i = start; i < end; i++) {
      const code = text[i];
      sum = wrapU64(wrapU64(sum * 10n) + u64((code - ch("0")) & 255));
    }
    value = Number(sum);
  } else {
    const all = pinned(new Buf());
    all.reserve(Math.max(end - start, 0));
    for (let i = start; i < end; i++) {
      const code = text[i];
      all.push(code);
    }
    value = fmtParseF64(all.bytes()) ?? floatOf(0x7ff0000000000000n);
  }
  return [value, end];
}

function compareUnits(a: Lasting<u16[]>, b: Lasting<u16[]>): int {
  let atA: usize = 0;
  let atB: usize = 0;
  for (;;) {
    const codeA = codeAt(a, atA);
    const codeB = codeAt(b, atB);
    if (codeA >= 67 && codeA < 76 && codeB >= 67 && codeB < 76) {
      const numberAt2 = numberAt(a, atA);
      const numberAt3 = numberAt(b, atB);
      const [valueA, endA] = numberAt2;
      const [valueB, endB] = numberAt3;
      if (valueA !== valueB) return numberTotalCmp(+valueA, +valueB);
      atA = endA;
      atB = endB;
      continue;
    }
    if (codeA !== codeB) return orderOf(codeA, codeB);
    if (codeB === 0) return 0;
    atA++;
    atB++;
  }
}

function compareUnits_U8(a: Bytes, b: Bytes): int {
  let atA: usize = 0;
  let atB: usize = 0;
  for (;;) {
    const codeA = codeAt(a, atA);
    const codeB = codeAt(b, atB);
    if (codeA >= 67 && codeA < 76 && codeB >= 67 && codeB < 76) {
      const numberAt2 = numberAt_U8(a, atA);
      const numberAt3 = numberAt_U8(b, atB);
      const [valueA, endA] = numberAt2;
      const [valueB, endB] = numberAt3;
      if (valueA !== valueB) return numberTotalCmp(+valueA, +valueB);
      atA = endA;
      atB = endB;
      continue;
    }
    if (codeA !== codeB) return orderOf(codeA, codeB);
    if (codeB === 0) return 0;
    atA++;
    atB++;
  }
}

/** `esutils.keyword.isKeywordES6(name, false)`, or `null`, `true` or `false`. */
function isReservedWordEs6(name: Bytes): boolean {
  if (
    isText(name, "if") ||
    isText(name, "in") ||
    isText(name, "do") ||
    isText(name, "var") ||
    isText(name, "for") ||
    isText(name, "new") ||
    isText(name, "try") ||
    isText(name, "this") ||
    isText(name, "else") ||
    isText(name, "case") ||
    isText(name, "void") ||
    isText(name, "with") ||
    isText(name, "enum") ||
    isText(name, "while") ||
    isText(name, "break") ||
    isText(name, "catch") ||
    isText(name, "throw") ||
    isText(name, "const") ||
    isText(name, "yield") ||
    isText(name, "class") ||
    isText(name, "super") ||
    isText(name, "return") ||
    isText(name, "typeof") ||
    isText(name, "delete") ||
    isText(name, "switch") ||
    isText(name, "export") ||
    isText(name, "import") ||
    isText(name, "default") ||
    isText(name, "finally") ||
    isText(name, "extends") ||
    isText(name, "function") ||
    isText(name, "continue") ||
    isText(name, "debugger") ||
    isText(name, "instanceof") ||
    isText(name, "null") ||
    isText(name, "true") ||
    isText(name, "false")
  )
    return true;
  return false;
}

/** `esutils.keyword.isIdentifierES6(name)`: an identifier that isn't a reserved word outside strict mode. */
export function isIdentifierEs6(name: Bytes): boolean {
  "use inline";
  return isIdentifierName(name) && !isReservedWordEs6(name);
}

/**
 * `esutils.keyword.isIdentifierES5(name)`: the same, but `yield` is an identifier, and it rejects characters outside
 * the BMP and characters that are only letters because of `Other_ID_Start` or `Other_ID_Continue`, because ES5 uses
 * general categories.
 */
export function isIdentifierEs5(name: Bytes): boolean {
  if (!(isIdentifierName(name) && (isText(name, "yield") || !isReservedWordEs6(name)))) return false;
  const ref: Gc<Ref<Wtf8Codepoints>> = new Ref<Wtf8Codepoints>(wtf8Codepoints(name));
  let found: boolean = true;
  for (let next = wtf8CodepointsNext(ref); next !== null; next = wtf8CodepointsNext(ref)) {
    const [at, c] = next;
    let holds: boolean;
    switch (c) {
      case 6277:
      case 6278:
        holds = at !== 0;
        break;
      case 8472:
      case 8494:
      case 12443:
      case 12444:
      case 183:
      case 903:
      case 4969:
      case 4970:
      case 4971:
      case 4972:
      case 4973:
      case 4974:
      case 4975:
      case 4976:
      case 4977:
      case 6618:
        holds = false;
        break;
      default:
        holds = c <= 0xffff;
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  return found;
}
