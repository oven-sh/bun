"use dough";
import { CharSet, NO_CHARS } from "./index.ts";

export const enum Re {
  Empty,
  /** `n` or `other`. */
  Char,
  Set,
  Seq,
  Alt,
  /** Captures as number `n`. */
  Group,
  Repeat,
  Look,
  /** To group `n`. */
  Backref,
  Start,
  End,
  LineStart,
  LineEnd,
  Boundary,
  NotBoundary,
  /** Stands where groups were that cannot take part. */
  Clear,
}

export const UNLIMITED = 0xffffffff;

export class Term {
  kids: Term[] = [];
  set: CharSet = NO_CHARS;
  n: u32 = 0;
  other: u32 = 0;
  min: u32 = 0;
  max: u32 = 0;
  isGreedy = true;
  isBehind = false;
  isNegative = false;
  ignoresCase = false;
  /** Of a repetition: nothing comes of giving back what it has taken. */
  isFinal = false;
  /** The groups inside are among `firstGroup` up to, but not including, `endGroup`. */
  firstGroup: u32 = 0;
  endGroup: u32 = 0;
  /** How many code units it matches. */
  shortest: u32 = 0;
  longest: u32 = 0;

  constructor(readonly kind: Re) {}

  hasGroups(): boolean {
    return this.firstGroup < this.endGroup;
  }

  add(kid: Term): void {
    this.kids.push(kid);
    this.cover(kid);
  }

  cover(other: Term): void {
    if (!other.hasGroups()) return;
    this.firstGroup = this.hasGroups() ? Math.min(this.firstGroup, other.firstGroup) : other.firstGroup;
    this.endGroup = Math.max(this.endGroup, other.endGroup);
  }
}

export function termOf(kind: Re, kids: Term[]): Term {
  const t = new Term(kind);
  for (const kid of kids) t.add(kid);
  return t;
}

export function charTerm(c: u32, ignoresCase: boolean): Term {
  const t = new Term(Re.Char);
  t.n = c;
  t.other = c;
  t.ignoresCase = ignoresCase;
  return t;
}

export function setTerm(set: CharSet): Term {
  const t = new Term(Re.Set);
  t.set = set;
  return t;
}

export const DIGITS = new CharSet([48, 58]);
export const WORD_CHARS = new CharSet([48, 58, 65, 91, 95, 96, 97, 123]);
/** With those that fold to `s` and `k`. */
export const FOLDED_WORD_CHARS = new CharSet([48, 58, 65, 91, 95, 96, 97, 123, 0x17f, 0x180, 0x212a, 0x212b]);
export const LINE_ENDS = new CharSet([10, 11, 13, 14, 0x2028, 0x202a]);
export const SPACES = new CharSet([
  9, 14, 32, 33, 0xa0, 0xa1, 0x1680, 0x1681, 0x2000, 0x200b, 0x2028, 0x202a, 0x202f, 0x2030, 0x205f, 0x2060, 0x3000, 0x3001, 0xfeff, 0xff00,
]);

export function isLead(c: u32): boolean {
  return (c & 0x1ffc00) === 0xd800;
}

export function isTrail(c: u32): boolean {
  return (c & 0x1ffc00) === 0xdc00;
}

export function fromPair(lead: u16, trail: u16): Int<0x10000, 0x10ffff> {
  return 0x10000 + ((lead & 1023) << 10) + (trail & 1023);
}
