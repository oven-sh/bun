"use dough";
import { ch, narrowBytes, u64 } from "dough";
import { wyhash11 } from "../hash/wyhash.ts";

export const MAX = 0xffffffffffffffffn;
const ZERO = narrowBytes("0", 0);

/** A part of the text that was parsed, which whoever has the part has to keep. */
class Part implements Value {
  constructor(
    /** Negative for "0", which need not be in the text. */
    readonly start: i32,
    readonly end: i32,
    readonly hash: u64,
  ) {}

  get isEmpty(): boolean {
    return this.start === this.end;
  }

  in(text: Uint8Array): View<Uint8Array> {
    return this.start < 0 ? ZERO : text.subarray(this.start, this.end);
  }
}
const NOTHING = new Part(0, 0, 0n);

function partOf(text: Uint8Array, start: usize, end: usize): Part {
  return new Part(start, end, wyhash11(0n, text.subarray(start, end)));
}

function isDigit(c: int): boolean {
  return c >= ch("0") && c <= ch("9");
}

function isLetter(c: int): boolean {
  return (c | 32) >= ch("a") && (c | 32) <= ch("z");
}

export function isSpace(c: int): boolean {
  return c === ch(" ") || (c >= ch("\t") && c <= ch("\r"));
}

function numberIn(digits: Uint8Array): u64 | null {
  let n: u64 = 0n;
  for (const c of digits) {
    if (!isDigit(c) || n > 1844674407370955161n || (n === 1844674407370955161n && c > ch("5"))) return null;
    n = n * 10n + u64(c - ch("0"));
  }
  return digits.length === 0 ? null : n;
}

function orderNumbers(a: u64, b: u64): int {
  return a < b ? -1 : a > b ? 1 : 0;
}

function orderBytes(a: Uint8Array, b: Uint8Array): int {
  for (let i = 0; i < a.length && i < b.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

function endOfIdentifier(s: Uint8Array, from: usize): int {
  const dot = s.indexOf(ch("."), from);
  return dot < 0 ? s.length : dot;
}

function orderPre(a: Uint8Array, b: Uint8Array): int {
  for (let i = 0, k = 0; ;) {
    if (i > a.length || k > b.length) return k <= b.length ? -1 : i <= a.length ? 1 : 0;
    const left = a.subarray(i, endOfIdentifier(a, i));
    const right = b.subarray(k, endOfIdentifier(b, k));
    const x = numberIn(left);
    const y = numberIn(right);
    const order = x !== null ? (y !== null ? orderNumbers(x, y) : -1) : y !== null ? 1 : orderBytes(left, right);
    if (order !== 0) return order;
    i += left.length + 1;
    k += right.length + 1;
  }
}

export class Tag implements Value {
  constructor(
    readonly pre: Part,
    readonly build: Part,
  ) {}

  get hasPre(): boolean {
    return !this.pre.isEmpty;
  }
}
export const NO_TAG = new Tag(NOTHING, NOTHING);
export const ZERO_PRE = new Tag(new Part(-1, 0, 0xb8f8325b21a8a1e5n), NOTHING);

export class Version implements Value {
  constructor(
    readonly major: u64,
    readonly minor: u64,
    readonly patch: u64,
    readonly tag: Tag,
  ) {}

  get isZero(): boolean {
    return this.major === 0n && this.minor === 0n && this.patch === 0n;
  }

  hasNumbersOf(other: Version): boolean {
    return this.major === other.major && this.minor === other.minor && this.patch === other.patch;
  }

  equals(other: Version): boolean {
    return this.hasNumbersOf(other) && this.tag.pre.hash === other.tag.pre.hash;
  }

  /** Negative if this one comes first. */
  orderWithoutBuild(other: Version, text: Uint8Array, otherText: Uint8Array): int {
    const order = orderNumbers(this.major, other.major) || orderNumbers(this.minor, other.minor) || orderNumbers(this.patch, other.patch);
    if (order !== 0) return order;
    if (this.tag.hasPre && other.tag.hasPre) return orderPre(this.tag.pre.in(text), other.tag.pre.in(otherText));
    return this.tag.hasPre ? -1 : other.tag.hasPre ? 1 : 0;
  }
}

export const enum Wildcard {
  None,
  Major,
  Minor,
  Patch,
}

const enum Inside {
  Nothing,
  Pre,
  Build,
}

export class Parsed implements Value {
  wildcard: Wildcard = Wildcard.None;
  isValid = true;
  overflows = false;
  major: u64 | null = null;
  minor: u64 | null = null;
  patch: u64 | null = null;
  tag: Tag = NO_TAG;
  /** Where it has stopped. */
  end: usize = 0;

  min(): Version {
    return new Version(this.major ?? 0n, this.minor ?? 0n, this.patch ?? 0n, this.tag);
  }

  max(): Version {
    return new Version(this.major ?? MAX, this.minor ?? MAX, this.patch ?? MAX, this.tag);
  }

  private readTag(text: Uint8Array, from: usize, lacksHyphen: boolean): usize {
    let pre = NOTHING;
    let build = NOTHING;
    let inside = Inside.Nothing as Inside;
    let start = from;
    let i = from;
    for (; i < text.length; i++) {
      const c = text[i];
      if (c === ch("+")) {
        if (inside === Inside.Pre || (inside === Inside.Nothing && lacksHyphen)) pre = partOf(text, start, i);
        if (inside !== Inside.Build) start = i + 1;
        inside = Inside.Build;
      } else if (c === ch("-")) {
        if (inside !== Inside.Nothing) continue;
        inside = Inside.Pre;
        start = i + 1;
      } else if (!isLetter(c) && !isDigit(c) && c !== ch(".")) {
        if (inside === Inside.Pre) pre = partOf(text, start, i);
        if (inside === Inside.Build) build = partOf(text, start, i);
        inside = Inside.Nothing;
        break;
      }
    }
    if (inside === Inside.Nothing && lacksHyphen) pre = partOf(text, from, i);
    if (inside === Inside.Pre) pre = partOf(text, start, i);
    if (inside === Inside.Build) build = partOf(text, start, i);
    this.tag = new Tag(pre, build);
    return i;
  }

  read(text: Uint8Array, from: usize): void {
    let i = from;
    let parts = 0;
    this.end = text.length;
    this.isValid = from < text.length;
    if (!this.isValid) return;
    while (i < text.length && (isSpace(text[i]) || text[i] === ch("v") || text[i] === ch("="))) i++;
    while (i < text.length && text[i] !== ch(" ")) {
      const c = text[i];
      if (c === ch("|") || c === ch("^") || c === ch("#") || c === ch("&") || c === ch("%") || c === ch("!")) {
        i = Math.max(i - 1, from);
        break;
      }
      if (isDigit(c)) {
        const start = i;
        while (i < text.length && isDigit(text[i])) i++;
        if (parts < 3) {
          const n = numberIn(text.subarray(start, i));
          if (n === null) this.isValid = false;
          this.overflows = n === null && this.wildcard === Wildcard.None;
          if (this.overflows) break;
          if (parts === 0) this.major = n;
          else if (parts === 1) this.minor = n;
          else this.patch = n;
          parts++;
        }
        if (i < text.length && text[i] === ch(".") && parts !== 3) i++;
      } else if (c === ch("x") || c === ch("*") || c === ch("X")) {
        if (i > from && isDigit(text[i - 1])) this.isValid = false;
        while (i < text.length && (text[i] === ch("x") || text[i] === ch("*") || text[i] === ch("X"))) i++;
        if (i < text.length && text[i] === ch(".")) i++;
        if (this.wildcard === Wildcard.None && parts < 3) this.wildcard = ++parts;
      } else {
        const hasTag =
          c === ch("-") || c === ch("+")
            ? parts >= (c === ch("+") ? 1 : 2) || this.wildcard !== Wildcard.None
            : this.wildcard === Wildcard.None && parts >= 2 && isLetter(c);
        if (hasTag) i = this.readTag(text, i, isLetter(c));
        else this.isValid = false;
        break;
      }
    }
    if (this.wildcard === Wildcard.None && parts < 3) {
      if (parts === 0) this.isValid = false;
      this.wildcard = parts + 1;
    }
    this.end = i;
  }
}

export function parseVersion(text: Uint8Array, from: usize): Parsed {
  const parsed = new Parsed();
  parsed.read(text, from);
  return parsed;
}

/** Null unless it is all of the text, and has all of its numbers. */
export function parseExact(text: Uint8Array): Version | null {
  let end = text.length;
  while (end > 0 && isSpace(text[end - 1])) end--;
  const parsed = parseVersion(text.subarray(0, end), 0);
  return parsed.isValid && parsed.wildcard === Wildcard.None && parsed.end === end ? parsed.min() : null;
}
