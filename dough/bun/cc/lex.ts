// Made by tools/from-rust/cc.sh.
import { bitOf, ch, int, load64, u64, wrapU64 } from "dough";
import { filled } from "../rust/core.ts";
import { isAsciiDigit, isText, kept, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { ByteSet, hasByte, indexOfAnyChar, indexOfChar, memmem, repeated, stripPrefix, zeros } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { with2, with4 } from "../rust/lists.ts";
import { rotateLeftU64 } from "../rust/integers.ts";
import { C_DIGIT, C_DOLLAR, C_ID, C_NL, C_NUL, C_OP, C_OTHER, C_PFX, C_SINGLE, C_SPACE } from "./constants.ts";
import { LB, LC, LEX_COMMA, LEX_MARGIN, LP } from "./constants-2.ts";
import { MOST_BYTES_OF_TEXT, QUEST, RB, RC, RP, SEMI, STOP } from "./constants-3.ts";
import { TILDE } from "./constants-4.ts";
import { Ident } from "./records-4.ts";
import { BYTES_22, BYTES_28_20_29_5C_A, BYTES_29, BYTES_5C_A } from "./literals.ts";
import { CLASS, IN_CHARACTER, IN_STRING } from "./tables.ts";
import { FIRST_BYTES, UP_TO_NEWLINE, UP_TO_SLASH } from "./tables-2.ts";
import { BEHIND_FILE } from "./tables-3.ts";

export function newTok(k: u8, fl: u8, v: u32): u64 {
  "use inline";
  return u64(k) | wrapU64(u64(fl) << 8n) | wrapU64(u64(v) << 32n);
}

export function tokK(tok: u64): u8 {
  "use inline";
  return int(tok & 255n);
}

export function tokFl(tok: u64): u8 {
  "use inline";
  return int((tok >> 8n) & 255n);
}

export function tokAux(tok: u64): u16 {
  "use inline";
  return int((tok >> 16n) & 0xffffn);
}

export function tokV(tok: u64): u32 {
  "use inline";
  return int(tok >> 32n);
}

export function tokHas(tok: u64, fl: u8): boolean {
  "use inline";
  return (tok & wrapU64(u64(fl) << 8n)) !== 0n;
}

export function tokWithK(tok: u64, k: u8): u64 {
  "use inline";
  return (tok & 0xffffffffffffff00n) | u64(k);
}

export function tokWithFl(tok: u64, fl: u8): u64 {
  "use inline";
  return (tok & 0xffffffffffff00ffn) | wrapU64(u64(fl) << 8n);
}

export function tokWithAux(tok: u64, aux: u16): u64 {
  "use inline";
  return (tok & 0xffffffff0000ffffn) | wrapU64(u64(aux) << 16n);
}

export function tokWithV(tok: u64, v: u32): u64 {
  "use inline";
  return (tok & 0xffffffffn) | wrapU64(u64(v) << 32n);
}

export function tokPlus(tok: u64, fl: u8): u64 {
  "use inline";
  return tok | wrapU64(u64(fl) << 8n);
}

export function identKey(ident: Ident): Wide {
  "use inline";
  return ident.pre;
}

export function identKind(ident: Ident): u8 {
  "use inline";
  return ident.token & 255;
}

export function identSetKind(ident: Ident, kind: u8): void {
  ident.token = (ident.token & 65280) | kind;
}

/** Returns those that it has had. */
export function identSetFl(ident: Ident, fl: u8): u8 {
  const before = ident.token >> 8;
  ident.token = (ident.token & 255) | (fl << 8);
  return before;
}

export function identStopBatch(ident: Ident): void {
  ident.token |= STOP << 8;
}

export function identTag(ident: Ident): u32 {
  return ident.tag;
}

export function identSetTag(ident: Ident, s: u32): void {
  ident.tag = s;
}

export function identLengthOfName(ident: Ident): usize {
  const key = identKey(ident);
  const x = !key.shr(127).isZero();
  if (x) return int(key.shr(96).low) & 0x7fffffff;
  return 16 - (0 + Math.trunc(key.leadingZeros() / 8));
}

export function identName(ident: Ident, longNames: Bytes): Bytes {
  const key = identKey(ident);
  if (!key.shr(127).isZero())
    return longNames.subarray(int(key.high & 0xffffffffn), int(key.high & 0xffffffffn) + (int(key.shr(96).low) & 0x7fffffff));
  return ident.pre.toLeBytes().subarray(0, 16 - (0 + Math.trunc(key.leadingZeros() / 8)));
}

export function newLexText(): Buf {
  const text = new Buf(0x100000);
  text.resize(2 * LEX_MARGIN, 0);
  return text;
}

/** Where what is added next starts. */
export function lexTextEnd(lexText: Buf): usize {
  return lexText.length - LEX_MARGIN;
}

/** A zero follows. */
export function lexTextAdd(lexText: Buf, parts: Bytes[]): u32 {
  const at = lexTextEnd(lexText);
  lexText.truncate(at);
  for (const item of parts) {
    lexText.add(item);
  }
  lexText.resize(lexText.length + 1 + LEX_MARGIN, 0);
  return at >>> 0;
}

/** A newline lies ahead of a file. Returns where it starts and its length. */
export function lexTextAddFile(lexText: Buf, fill: (a: Buf) => boolean): [u32, u32] | null {
  const before = lexTextEnd(lexText);
  lexText.truncate(before);
  lexText.push(10);
  if (!fill(lexText) || lexText.length > MOST_BYTES_OF_TEXT + 0x4000000) {
    lexText.truncate(before);
    lexText.resize(before + LEX_MARGIN, 0);
    return null;
  }
  tidy(lexText, before + 1);
  const len = lexText.length - before - 1;
  lexText.add(BEHIND_FILE);
  lexText.resize(lexText.length + 64 + LEX_MARGIN, 0);
  return [(before >>> 0) + 1, len >>> 0];
}

/** Whether `next` may go on with what `before` ends in. */
export function belongsTo(before: Bytes, next: u8): boolean {
  const isWord = (c: u8): boolean => isId(c) || c === ch(".");
  const isOperator = (c: u8): boolean => hasByte("!#%&*+-./:<=>^|", c);
  if (before.length >= 1 && before[before.length - 1] === ch("\\")) return next !== 10;
  if (
    before.length >= 1 &&
    (before[before.length - 1] === ch("e") ||
      before[before.length - 1] === ch("E") ||
      before[before.length - 1] === ch("p") ||
      before[before.length - 1] === ch("P")) &&
    (next === 43 || next === 45)
  )
    return true;
  if (
    before.length >= 2 &&
    (before[before.length - 2] === ch("e") ||
      before[before.length - 2] === ch("E") ||
      before[before.length - 2] === ch("p") ||
      before[before.length - 2] === ch("P")) &&
    (before[before.length - 1] === ch("+") || before[before.length - 1] === ch("-")) &&
    isAsciiDigit(next)
  )
    return true;
  if (before.length >= 1) {
    const last = before[before.length - 1];
    if (isWord(last) && (isWord(next) || hasByte("\"'(", next))) return true;
  }
  if (before.length >= 1) {
    const last = before[before.length - 1];
    return isOperator(last) && isOperator(next);
  }
  return false;
}

/** Where a line splice ends that starts at `p`. */
export function endOfSplice(text: Bytes, p: usize): usize | null {
  const x: Bytes | null = stripPrefix(text.subarray(p), "\\");
  if (x === null) return null;
  let count = 0;
  for (const item of x) {
    if (!hasByte(" \t\r", item)) break;
    count++;
  }
  return count < x.length && x[count] === 10 ? p + count + 2 : null;
}

/** Drops the byte order mark of a file, and leaves no line splice but of two bytes, and none in an identifier, a number, a punctuator or an escape sequence. */
export function tidy(text: Buf, start: usize): void {
  const hasMark = startsWithText(text.room.subarray(start, text.length), "\xef\xbb\xbf");
  const from = start + 3 * bitOf(hasMark);
  let from2: usize = from;
  let to: usize = start;
  let seen: usize = from2;
  for (;;) {
    const distance: usize | null = indexOfChar(text.room.subarray(seen, text.length), ch("\\"));
    if (distance === null) break;
    const at = seen + distance;
    seen = at + 1;
    if (endOfSplice(text.bytes(), at) === null) continue;
    if (from2 !== to) text.room.copyWithin(to, from2, at);
    const next = to + at - from2;
    from2 = at;
    to = next;
    let splices: i32 = 0;
    while (from2 < text.length) {
      const end: usize | null = endOfSplice(text.bytes(), from2);
      if (end !== null) {
        splices++;
        from2 = end;
      } else if (belongsTo(text.room.subarray(start, to), text.room[from2])) {
        text.room[to] = text.room[from2];
        from2 = from2 + 1;
        to = to + 1;
      } else {
        break;
      }
    }
    const end = splices;
    for (let i = 0; i < end; i++) {
      text.room.set(BYTES_5C_A, to);
      to += 2;
    }
    seen = from2;
  }
  text.drain(to, from2);
}

export function classes(): [Bytes, Bytes] {
  const c: Bytes = repeated(C_OTHER, 256);
  const s: Bytes = zeros(256);
  let i: usize = 0;
  while (i < 0x100) {
    const b = i & 255;
    let x: u8;
    matched: {
      switch (b) {
        case ch("L"):
        case ch("u"):
        case ch("U"): {
          x = C_PFX;
          break matched;
        }
      }
      if ((b >= ch("a") && b <= ch("z")) || (b >= ch("A") && b <= ch("Z")) || b === ch("_") || b >= 127) {
        x = C_ID;
        break matched;
      }
      switch (b) {
        case ch("$"): {
          x = C_DOLLAR;
          break matched;
        }
        case ch("0"):
        case ch("1"):
        case ch("2"):
        case ch("3"):
        case ch("4"):
        case ch("5"):
        case ch("6"):
        case ch("7"):
        case ch("8"):
        case ch("9"): {
          x = C_DIGIT;
          break matched;
        }
        case 10: {
          x = C_NL;
          break matched;
        }
      }
      if (b >= 1 && b <= ch(" ")) {
        x = C_SPACE;
        break matched;
      }
      switch (b) {
        case ch("("):
        case ch(")"):
        case ch("["):
        case ch("]"):
        case ch("{"):
        case ch("}"):
        case ch(";"):
        case ch(","):
        case ch("~"):
        case ch("?"): {
          x = C_SINGLE;
          break matched;
        }
        case 0: {
          x = C_NUL;
          break matched;
        }
      }
      x = C_OP;
    }
    c[i] = x;
    let x2: u8;
    switch (b) {
      case ch("("): {
        x2 = LP;
        break;
      }
      case ch(")"): {
        x2 = RP;
        break;
      }
      case ch("["): {
        x2 = LB;
        break;
      }
      case ch("]"): {
        x2 = RB;
        break;
      }
      case ch("{"): {
        x2 = LC;
        break;
      }
      case ch("}"): {
        x2 = RC;
        break;
      }
      case ch(";"): {
        x2 = SEMI;
        break;
      }
      case ch(","): {
        x2 = LEX_COMMA;
        break;
      }
      case ch("~"): {
        x2 = TILDE;
        break;
      }
      case ch("?"): {
        x2 = QUEST;
        break;
      }
      default: {
        x2 = 0;
      }
    }
    s[i] = x2;
    i++;
  }
  return [kept(c), kept(s)];
}

export function isId(c: u8): boolean {
  "use inline";
  const x = CLASS[c];
  if (x === C_ID || x === C_DIGIT || x === C_PFX || x === C_DOLLAR) return true;
  return false;
}

export function lexMix(a: u64, b: u64): u64 {
  "use inline";
  const r = new Wide(a, 0n).mul(new Wide(b, 0n));
  return r.low ^ r.high;
}

export function hash16(key: Wide): u64 {
  "use inline";
  return lexMix(key.low ^ 0x9e3779b97f4a7c15n, key.high ^ 0xc2b2ae3d27d4eb4fn);
}

export function hashOfShort(key: Wide): u32 {
  "use inline";
  const folded: u64 = key.low ^ rotateLeftU64(key.high, 3);
  return int(wrapU64(folded * 0x9e3779b97f4a7c15n) >> 36n);
}

export function firstBytes(bytes: Bytes, n: usize): Wide {
  "use inline";
  const low: u64 = load64(bytes, 0);
  const high: u64 = load64(bytes, 8);
  return new Wide(low & FIRST_BYTES[8 + n], 0n).or(new Wide(high & FIRST_BYTES[n], 0n).shl(64));
}

/** `sorted` starts with zero. */
export function allBut(sorted: Bytes): ByteSet {
  const ranges: Gc<[u8, u8][]> = filled<[u8, u8]>(8, [1, 1]);
  let i: usize = 0;
  while (i < 8) {
    ranges[i] = [sorted[i] + 1, i + 1 < 8 ? sorted[i + 1] - 1 : 255];
    i++;
  }
  return new ByteSet(ranges);
}

/** `sorted` starts with zero. */
export function allBut10(sorted: Bytes): ByteSet {
  const ranges: Gc<[u8, u8][]> = filled<[u8, u8]>(10, [1, 1]);
  let i: usize = 0;
  while (i < 10) {
    ranges[i] = [sorted[i] + 1, i + 1 < 10 ? sorted[i + 1] - 1 : 255];
    i++;
  }
  return new ByteSet(ranges);
}

/** `sorted` starts with zero. */
export function allBut2(sorted: Bytes): ByteSet {
  let ranges: [[u8, u8], [u8, u8]] = [
    [1, 1],
    [1, 1],
  ];
  let i: usize = 0;
  while (i < 2) {
    const at = i;
    ranges = with2(ranges, at, [sorted[i] + 1, i + 1 < 2 ? sorted[i + 1] - 1 : 255]);
    i++;
  }
  return new ByteSet([ranges[0], ranges[1]]);
}

/** `sorted` starts with zero. */
export function allBut4(sorted: Bytes): ByteSet {
  let ranges: [[u8, u8], [u8, u8], [u8, u8], [u8, u8]] = [
    [1, 1],
    [1, 1],
    [1, 1],
    [1, 1],
  ];
  let i: usize = 0;
  while (i < 4) {
    const at = i;
    ranges = with4(ranges, at, [sorted[i] + 1, i + 1 < 4 ? sorted[i + 1] - 1 : 255]);
    i++;
  }
  return new ByteSet([ranges[0], ranges[1], ranges[2], ranges[3]]);
}

/** `sorted` starts with zero. */
export function allBut6(sorted: Bytes): ByteSet {
  const ranges: Gc<[u8, u8][]> = filled<[u8, u8]>(6, [1, 1]);
  let i: usize = 0;
  while (i < 6) {
    ranges[i] = [sorted[i] + 1, i + 1 < 6 ? sorted[i + 1] - 1 : 255];
    i++;
  }
  return new ByteSet(ranges);
}

export function behind(set: ByteSet, s: Bytes, p: usize): usize {
  "use inline";
  return p + set.prefixLength(s.subarray(p));
}

/** `p` is behind the opening of a comment. */
export function skipBlockComment(s: Bytes, p: usize): usize {
  "use inline";
  if (s[p] === 0) return p;
  for (;;) {
    p = behind(UP_TO_SLASH, s, p + 1);
    if (s[p] === 0) return p;
    if (s[p - 1] === ch("*")) return p + 1;
  }
}

export function isSpliced(s: Bytes, nl: usize): boolean {
  "use inline";
  return s[nl - 1] === ch("\\");
}

/** To the newline that ends a line comment. */
export function skipLineComment(s: Bytes, p: usize): usize {
  for (;;) {
    p = behind(UP_TO_NEWLINE, s, p);
    if (s[p] === 0 || !isSpliced(s, p)) return p;
    p++;
  }
}

export function wordAheadOf(s: Bytes, p: usize): Bytes {
  "use cold";
  const isPart = (c: u8): boolean => isId(c) || c === 46 || c === 39;
  let count = 0;
  for (let i = p - 1; i >= 0; i--) {
    const item = s[i];
    if (!isPart(item)) break;
    count++;
  }
  const word: Bytes = s.subarray(p - count, p);
  let count2 = 0;
  for (const item of word) {
    if (isId(item)) break;
    count2++;
  }
  return word.subarray(count2);
}

export function isPrefixOfRawString(word: Bytes): boolean {
  if ((word.length === 1 && word[0] === ch("R")) || isText(word, "LR") || isText(word, "uR") || isText(word, "UR") || isText(word, "u8R"))
    return true;
  return false;
}

/** `p` is behind the opening quote. Returns the characters, and where the literal ends. */
export function partsOfRawString(s: Bytes, p: usize): [Bytes, usize] | null {
  "use cold";
  const x: usize | null = indexOfAnyChar(s.subarray(p, p + 17), BYTES_28_20_29_5C_A);
  if (x === null) return null;
  const open = p + x;
  if (s[open] !== ch("(")) return null;
  const close = concat(BYTES_29, s.subarray(p, open), BYTES_22);
  const x2: usize | null = indexOfChar(s.subarray(open + 1), 0);
  if (x2 === null) return null;
  const file: Bytes = s.subarray(open + 1, open + 1 + x2);
  const x3: usize | null = memmem(file, close.bytes());
  if (x3 === null) return null;
  return [file.subarray(0, x3), open + 1 + x3 + close.length];
}

/** `p` is behind the opening quote. Stops behind the closing one, or at the end of the line. */
export function skipQuoted(s: Bytes, p: usize, q: u8): usize {
  "use inline";
  if (isId(s[p - 2])) {
    if (q === ch("'") && isId(s[p]) && isAsciiDigit(wordAheadOf(s, p - 1)[0])) return p;
    if (q === ch('"') && isPrefixOfRawString(wordAheadOf(s, p - 1))) {
      const x: [Bytes, usize] | null = partsOfRawString(s, p);
      return x !== null ? x[1] : p;
    }
  }
  const inside = q === ch('"') ? IN_STRING : IN_CHARACTER;
  for (;;) {
    p = behind(inside, s, p);
    const x = s.subarray(p, p + 2);
    const c = x[0];
    const d = x[1];
    if (c === q) return p + 1;
    if (c !== ch("\\")) return p;
    p += d === 0 ? 1 : 2;
  }
}

export function commentThatGoesBeyond(s: Bytes, p: usize, end: usize): usize | null {
  "use cold";
  while (p < end) {
    const x2 = s.subarray(p, p + 2);
    let x: usize;
    if (isText(x2, "/*")) {
      const behind = skipBlockComment(s, p + 2);
      if (behind > end) return p;
      x = behind;
    } else if (isText(x2, "//")) {
      x = skipLineComment(s, p);
    } else if (x2[0] === ch('"') || x2[0] === ch("'")) {
      const quote = x2[0];
      x = skipQuoted(s, p + 1, quote);
    } else {
      x = p + 1;
    }
    p = x;
  }
  return null;
}

/** The byte at `p`, or what the digraph stands for that has its `%` there. */
export function withoutDigraph(s: Bytes, p: usize): u8 {
  "use inline";
  const c = s[p];
  {
    switch (c) {
      case ch("%"): {
        if (s[p - 1] === ch("<")) {
          return ch("{");
        }
        if (s[p + 1] === ch(">")) {
          return ch("}");
        }
        if (s[p + 1] === ch(":")) return ch("#");
        break;
      }
    }
    return c;
  }
}
