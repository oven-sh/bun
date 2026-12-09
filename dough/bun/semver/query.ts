"use dough";
import { ch, latin1 } from "dough";
import {
  belowNextMajor,
  belowNextMinor,
  belowNextPatch,
  Comparator,
  comparator,
  fromNextMajor,
  fromNextMinor,
  NULL_SET,
  Op,
  Range,
  UNSET,
  wildcardRange,
} from "./range.ts";
import { isSpace, NO_TAG, Parsed, parseExact, parseVersion, Tag, Version, Wildcard, ZERO_PRE } from "./version.ts";

/** Alternatives, each of them ranges that all have to hold. */
export class Group implements Value {
  private first = new Range(UNSET);
  private readonly more: Range[] = [];
  /** Where the alternatives after the first one start */
  private readonly starts: usize[] = [];

  get count(): int {
    return this.starts.length + 1;
  }

  private at(i: usize): Range {
    return i === 0 ? this.first : this.more[i - 1];
  }

  private startOf(alternative: usize): usize {
    return alternative === 0 ? 0 : alternative <= this.starts.length ? this.starts[alternative - 1] : this.more.length + 1;
  }

  /** Whether `test` holds for all the ranges of an alternative. */
  every(alternative: usize, test: (range: Range) => boolean): boolean {
    const end = this.startOf(alternative + 1);
    for (let i = this.startOf(alternative); i < end; i++) if (!test(this.at(i))) return false;
    return true;
  }

  some(test: (alternative: usize) => boolean): boolean {
    for (let i = 0; i <= this.starts.length; i++) if (test(i)) return true;
    return false;
  }

  /** Null if it has several ranges, or that one has two sides. */
  only(alternative: usize): Comparator | null {
    const start = this.startOf(alternative);
    return this.startOf(alternative + 1) === start + 1 && this.at(start).right.op === Op.Unset ? this.at(start).left : null;
  }

  exactVersion(alternative: usize): Version | null {
    const only = this.only(alternative);
    return only !== null && only.op === Op.Eql ? only.version : null;
  }

  and(range: Range): void {
    const head = this.startOf(this.starts.length);
    if (this.at(head).left.op !== Op.Unset || this.at(head).right.op !== Op.Unset) this.more.push(range);
    else if (head === 0) this.first = range;
    else this.more[head - 1] = range;
  }

  or(range: Range): void {
    if (this.more.length === 0 && this.first.left.op === Op.Unset) this.first = range;
    else this.starts.push(this.more.push(range));
  }

  isSatisfiedBy(version: Version, text: Uint8Array, versionText: Uint8Array): boolean {
    return this.some(
      i =>
        this.every(i, r => r.isSatisfiedBy(version, text, versionText)) &&
        !(version.tag.hasPre && this.every(i, r => !r.namesPrereleaseOf(version))),
    );
  }
}

const enum Token {
  None,
  Version,
  Lt,
  Lte,
  Gt,
  Gte,
  Tilde,
  Caret,
}

function compatibleRange(isCaret: boolean, p: Parsed, floor: Tag): Range {
  const { major, minor, patch } = p;
  if (major === null) return p.isValid ? wildcardRange(p.min(), Wildcard.Major, floor) : new Range(UNSET);
  const lowest = isCaret ? floor : NO_TAG;
  if (minor === null) return new Range(comparator(Op.Gte, major, 0n, 0n, lowest), belowNextMajor(major));
  const isZero = isCaret && major === 0n;
  const left = comparator(
    Op.Gte,
    major,
    minor,
    patch ?? 0n,
    patch === null ? lowest : isZero && !p.tag.hasPre ? new Tag(floor.pre, p.tag.build) : p.tag,
  );
  if (isZero && minor === 0n && patch !== null) return new Range(left, belowNextPatch(0n, 0n, patch));
  return new Range(left, isCaret && !isZero ? belowNextMajor(major) : belowNextMinor(major, minor));
}

function rangeOf(token: Token, p: Parsed, floor: Tag): Range {
  if (token === Token.Caret || token === Token.Tilde) return compatibleRange(token === Token.Caret, p, floor);
  const v = p.min();
  if (token === Token.Version) return wildcardRange(v, p.wildcard, floor);
  const op = (token + 0) as Op;
  if (p.wildcard === Wildcard.None) return new Range(new Comparator(op, v));
  if (p.wildcard === Wildcard.Major)
    return (op === Op.Gt || op === Op.Lt) && p.isValid ? new Range(NULL_SET) : wildcardRange(v, Wildcard.Major, floor);
  if (op === Op.Gte || op === Op.Lt) return new Range(comparator(op, v.major, v.minor, 0n, op === Op.Gte ? floor : ZERO_PRE));
  if (op === Op.Gt)
    return new Range(p.wildcard === Wildcard.Minor ? fromNextMajor(v.major, floor) : fromNextMinor(v.major, v.minor, floor));
  return new Range(p.wildcard === Wildcard.Minor ? belowNextMajor(v.major) : belowNextMinor(v.major, v.minor));
}

function hyphenRange(first: Version, second: Parsed, floor: Tag): Range {
  const left = comparator(
    Op.Gte,
    first.major,
    first.minor,
    first.patch,
    first.tag.hasPre ? first.tag : new Tag(floor.pre, first.tag.build),
  );
  const v = second.min();
  if (second.wildcard === Wildcard.Major) return new Range(left);
  if (second.wildcard === Wildcard.Minor) return new Range(left, belowNextMajor(v.major));
  if (second.wildcard === Wildcard.Patch) return new Range(left, belowNextMinor(v.major, v.minor));
  return new Range(left, floor.hasPre && !v.tag.hasPre ? belowNextPatch(v.major, v.minor, v.patch) : new Comparator(Op.Lte, v));
}

function startsVersion(c: int): boolean {
  return (c >= ch("0") && c <= ch("9")) || c === ch("X") || c === ch("x") || c === ch("*");
}

function skip(text: Uint8Array, i: usize, c: u8): usize {
  while (i < text.length && text[i] === c) i++;
  return i;
}

function skipSpaces(text: Uint8Array, i: usize): usize {
  while (i < text.length && isSpace(text[i])) i++;
  return i;
}

/** Where the version after the hyphen starts, or -1. */
function afterHyphen(text: Uint8Array, i: usize): int {
  if (i >= text.length || (text[i] !== ch(" ") && text[i] !== ch("-"))) return -1;
  i = skipSpaces(text, i);
  if (i >= text.length || text[i] !== ch("-")) return -1;
  i = skipSpaces(text, i + 1);
  if (i < text.length && (text[i] === ch("v") || text[i] === ch("="))) i = skipSpaces(text, i + 1);
  return i < text.length && startsVersion(text[i]) ? i : -1;
}

function nullSet(): Group {
  const group = new Group();
  group.or(new Range(NULL_SET));
  return group;
}

export function parseQuery(text: Uint8Array, floor: Tag = NO_TAG): Group {
  const group = new Group();
  let token = Token.None as Token;
  let isOr = false;
  let isAfterComparator = false;
  for (let i: usize = 0; i < text.length;) {
    const c = text[i];
    const hasNoOperator = c === ch("=") || c === ch("v") || startsVersion(c);
    if (c === ch(">") || c === ch("<")) {
      i = skip(text, i + 1, ch(" "));
      const orEqual = i < text.length && text[i] === ch("=");
      token = c === ch(">") ? (orEqual ? Token.Gte : Token.Gt) : orEqual ? Token.Lte : Token.Lt;
      i = skip(text, orEqual ? i + 1 : i, ch(" "));
    } else if (hasNoOperator) {
      token = Token.Version;
      if (!startsVersion(c)) i = skip(text, i + 1, ch(" "));
    } else if (c === ch("~") || c === ch("^")) {
      token = c === ch("~") ? Token.Tilde : Token.Caret;
      i = skip(text, c === ch("~") && i + 1 < text.length && text[i + 1] === ch(">") ? i + 2 : i + 1, ch(" "));
    } else if (c === ch("-") || c === ch(" ")) {
      i = skip(text, i + 1, ch(" "));
      if (c === ch(" ")) continue;
    } else {
      token = Token.None;
      if (c === ch("|")) {
        isOr = true;
        i = skip(text, skip(text, i, ch("|")), ch(" "));
      } else {
        isAfterComparator = false;
        while (++i < text.length && text[i] !== ch(" ") && text[i] !== ch("|"));
      }
      continue;
    }
    const first = parseVersion(text, i);
    if (first.overflows) return nullSet();
    const second = afterHyphen(text, first.end);
    const isValid = first.isValid && second < 0;
    if (hasNoOperator && !(isAfterComparator && isValid)) isOr = true;
    i = first.end + 1;
    if (second < 0 && token === Token.None) continue;
    let range: Range;
    if (second < 0) {
      range = rangeOf(token, first, floor);
    } else {
      const last = parseVersion(text, second);
      if (last.overflows) return nullSet();
      i = last.end + 1;
      range = hyphenRange(first.min(), last, floor);
    }
    if (isOr) group.or(range);
    else group.and(range);
    isOr = false;
    isAfterComparator = isValid && first.end < text.length && text[first.end] === ch(" ");
  }
  return group;
}

function isAscii(text: Uint8Array): boolean {
  let all = 0;
  for (const c of text) all |= c;
  return all < 128;
}

export function satisfies(version: Uint8Array, range: Uint8Array): boolean {
  const v = isAscii(version) && isAscii(range) ? parseExact(version) : null;
  if (v === null) return false;
  const group = parseQuery(range);
  const exact = group.count === 1 ? group.exactVersion(0) : null;
  return exact !== null ? v.equals(exact) : group.isSatisfiedBy(v, range, version);
}

/** Or the one that is not valid. */
/** Three small numbers as one, or -1 if there is more to it */
function plainly(text: Uint8Array): int {
  let all = 0, part = -1, dots = 0;
  for (const c of text) {
    if (c >= 48 && c <= 57 && part < 6000) part = Math.max(part, 0) * 10 + c - 48;
    else if (c === 46 && part >= 0 && dots++ < 2) [all, part] = [(all % 65536) * 65536 + part, -1];
    else return -1;
  }
  return dots === 2 && part >= 0 ? all * 65536 + part : -1;
}

export function order(a: Uint8Array, b: Uint8Array): int | string {
  const x = plainly(a), y = plainly(b);
  if (x >= 0 && y >= 0) return x < y ? -1 : x > y ? 1 : 0;
  if (!isAscii(a) || !isAscii(b)) return 0;
  const left = parseVersion(a, 0);
  const right = parseVersion(b, 0);
  if (!left.isValid || !right.isValid) return latin1(left.isValid ? b : a);
  return Math.max(-1, Math.min(left.max().orderWithoutBuild(right.max(), a, b), 1));
}
