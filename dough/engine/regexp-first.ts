"use dough";
import { fixed, stackGuard } from "dough";
import { CharSet, LINE_ENDS, lowestBit, Re, setOf, Term, termOf } from "./index.ts";

const WORDS = 17;
const END_WORD = 16;
const MOST_LOOKED_AT = 64;

export function fillBits(words: Fixed<u32>, from: u32, to: u32): void {
  const last = to >> 5;
  for (let i = from >> 5; i <= last; i++) {
    const low = i === from >> 5 ? -1 << from : -1;
    words[i] = (words[i] | (i === last ? low & (-1 >>> (31 - (to & 31))) : low)) >>> 0;
  }
}

/**
 * What the next code unit can be. There is a bit for each of the first 256, then one for all the others that end in the same byte, then
 * one for the end of the subject.
 */
export class First {
  /** What follows cannot fail. */
  isSure = false;
  readonly bits: Tail<Fixed<u32>>;

  constructor(words: u32) {
    this.bits = fixed<u32>(words, 0);
  }

  private fill(from: u32, to: u32): void {
    fillBits(this.bits, from, to);
  }

  addUnit(c: u32): void {
    const slot = c < 256 ? c : 256 + (c & 255);
    this.bits[slot >> 5] = (this.bits[slot >> 5] | (1 << slot)) >>> 0;
  }

  addUnits(first: u32, last: u32): void {
    if (first < 256) this.fill(first, Math.min(last, 255));
    if (last < 256) return;
    const from = Math.max(first, 256);
    if (last - from >= 255) return this.fill(256, 511);
    if ((from & 255) <= (last & 255)) return this.fill(256 + (from & 255), 256 + (last & 255));
    this.fill(256 + (from & 255), 511);
    this.fill(256, 256 + (last & 255));
  }

  addSet(set: CharSet): void {
    this.addAll(firstOfSet(set));
  }

  addEnd(): void {
    this.bits[END_WORD] = 1;
  }

  addEverything(): void {
    this.fill(0, 511);
    this.addEnd();
  }

  addAll(other: First): void {
    for (let i = 0; i < WORDS; i++) this.bits[i] = (this.bits[i] | other.bits[i]) >>> 0;
  }

  inverted(): First {
    const f = newFirst();
    for (let i = 0; i < END_WORD; i++) f.bits[i] = ~this.bits[i] >>> 0;
    f.bits[END_WORD] = this.bits[END_WORD] ^ 1;
    return f;
  }

  without(other: First): First {
    const f = newFirst();
    for (let i = 0; i < WORDS; i++) f.bits[i] = (this.bits[i] & ~other.bits[i]) >>> 0;
    return f;
  }

  has(slot: u32): boolean {
    return ((this.bits[slot >> 5] >>> slot) & 1) !== 0;
  }

  /** Of the slots */
  lowest(): int {
    const at = this.bits.findIndex(word => word !== 0);
    return at < 0 || at === END_WORD ? 511 : at * 32 + lowestBit(this.bits[at]);
  }

  count(): int {
    let count = 0;
    for (const word of this.bits) for (let rest = word; rest !== 0; rest = (rest & (rest - 1)) >>> 0) count++;
    return count;
  }

  hasEnd(): boolean {
    return this.bits[END_WORD] !== 0;
  }

  meets(other: First): boolean {
    for (let i = 0; i < WORDS; i++) if ((this.bits[i] & other.bits[i]) !== 0) return true;
    return false;
  }

  equals(other: First): boolean {
    for (let i = 0; i < WORDS; i++) if (this.bits[i] !== other.bits[i]) return false;
    return true;
  }

  isEverything(isWide: boolean): boolean {
    for (let i = 0; i < (isWide ? 16 : 8); i++) if (this.bits[i] !== 0xffffffff) return false;
    return this.hasEnd();
  }

  isNothing(): boolean {
    return !this.meets(this);
  }

  hasWide(): boolean {
    for (let i = 8; i < END_WORD; i++) if (this.bits[i] !== 0) return true;
    return false;
  }

  isOnlyEnd(): boolean {
    for (let i = 0; i < END_WORD; i++) if (this.bits[i] !== 0) return false;
    return this.hasEnd();
  }

  hash(): i32 {
    let h: i32 = 0;
    for (const word of this.bits) h = Math.imul(h ^ word, 0x01000193) ^ (h >>> 15);
    return h;
  }
}

export function newFirst(): First {
  return new First(WORDS);
}

/** It is not to be changed. */
export function firstOfSet(set: CharSet): First {
  const known = set.first;
  if (known !== null) return known;
  const f = newFirst();
  const bounds = set.bounds;
  for (let i = 0; i < bounds.length; i += 2) {
    const last = bounds[i + 1] - 1;
    if (bounds[i] <= 0xffff) f.addUnits(bounds[i], Math.min(last, 0xffff));
    if (last > 0xffff) f.addUnits(0xd7c0 + (Math.max(bounds[i], 0x10000) >> 10), 0xd7c0 + (last >> 10));
  }
  return (set.first = f);
}

const enum Pass {
  /** What comes after it has no say. */
  Never,
  Perhaps,
  /** It can match nothing, wherever it is. */
  Always,
}

let budget: PerThread<int> = 0;
let allowance: PerThread<int> = 0;
let startFails: PerThread<boolean> = false;
let lineFails: PerThread<boolean> = false;

export function beginAnalysis(): void {
  allowance = 1 << 18;
}

function addSequence(kids: Term[], from: int, into: First): Pass {
  let pass = Pass.Always;
  for (let i = from; i < kids.length && pass !== Pass.Never; i++) pass = Math.min(pass, addFirst(kids[i], into));
  return pass;
}

function addFirst(t: Term, into: First): Pass {
  stackGuard();
  if (--budget < 0 || --allowance < 0 || (t.kind === Re.Backref && t.set.isEmpty())) {
    into.addEverything();
    return Pass.Never;
  }
  switch (t.kind) {
    case Re.Char:
      into.addUnit(t.n);
      into.addUnit(t.other);
      return Pass.Never;
    case Re.Set:
    case Re.Backref:
      into.addSet(t.set);
      return t.kind === Re.Set || t.shortest > 0 ? Pass.Never : Pass.Perhaps;
    case Re.Seq:
      return addSequence(t.kids, 0, into);
    case Re.Alt: {
      let pass = Pass.Never;
      budget += t.kids.length * 2;
      for (const kid of t.kids) pass = Math.max(pass, addFirst(kid, into));
      return pass;
    }
    case Re.Group:
      return addFirst(t.kids[0], into);
    case Re.Repeat: {
      const pass = addFirst(t.kids[0], into);
      return t.min === 0 ? Pass.Always : pass;
    }
    case Re.Look:
      return t.isBehind || t.isNegative || addFirst(t.kids[0], into) !== Pass.Never ? Pass.Perhaps : Pass.Never;
    case Re.LineEnd:
      into.addSet(LINE_ENDS);
      into.addEnd();
      return Pass.Never;
    case Re.End:
      into.addEnd();
      return Pass.Never;
    case Re.Start:
      return startFails ? Pass.Never : Pass.Perhaps;
    case Re.LineStart:
      return lineFails ? Pass.Never : Pass.Perhaps;
    case Re.Empty:
    case Re.Clear:
      return Pass.Always;
    default:
      return Pass.Perhaps;
  }
}

/** What its last unit can be. True if it may have none. */
export function addLast(t: Term, into: First): boolean {
  stackGuard();
  if (--allowance < 0 || t.kind === Re.Backref) return into.addEverything(), true;
  if (t.kind === Re.Char || t.kind === Re.Set) {
    if (t.longest > 1) into.addUnits(0xdc00, 0xdfff);
    into.addSet(setOf(t)!);
    return false;
  }
  if (t.kind === Re.Seq) return t.kids.findLastIndex(kid => !addLast(kid, into)) < 0;
  if (t.kind === Re.Alt) return t.kids.reduce<boolean>((some, kid) => addLast(kid, into) || some, false);
  return t.longest === 0 || addLast(t.kids[0], into) || (t.kind === Re.Repeat && t.min === 0);
}

/** What is left to match: the parts of `term` from `from` on if it is a sequence, else all of it, and then `next`. */
export class Rest {
  private known: First | null = null;

  constructor(
    readonly term: Term,
    readonly from: int,
    /** Null where the match is complete. */
    readonly next: Rest | null,
    /** Something is checked that `term` does not tell. */
    readonly isChecked: boolean,
  ) {}

  first(): First {
    stackGuard();
    const known = this.known;
    if (known !== null) return known;
    const f = newFirst();
    budget = MOST_LOOKED_AT;
    const pass = this.term.kind === Re.Seq ? addSequence(this.term.kids, this.from, f) : addFirst(this.term, f);
    if (pass !== Pass.Never) {
      const after = firstOf(this.next);
      f.addAll(after);
      f.isSure = after.isSure && pass === Pass.Always && !this.isChecked;
    }
    this.known = f;
    return f;
  }

  /** What comes soon, as one term */
  soon(): Term {
    const all: Term[] = [];
    for (let r: Rest | null = this; r !== null && all.length < 4; r = r.next) {
      if (r.term.kind === Re.Repeat && r.term.max === 0) break;
      if (r.term.kind === Re.Seq) all.push(...r.term.kids.slice(r.from, r.from + 4));
      else all.push(r.term);
    }
    return termOf(Re.Seq, all.slice(0, 4));
  }

  /** So much it takes at least, going by what comes soon. */
  shortest(): int {
    let sum = 0;
    for (let r: Rest | null = this, left = MOST_LOOKED_AT; r !== null && left-- > 0; r = r.next) {
      if (r.term.kind !== Re.Seq) sum += r.term.shortest;
      else for (let i = r.from; i < r.term.kids.length && left-- > 0; i++) sum += r.term.kids[i].shortest;
    }
    return sum;
  }

  /** The term that is matched next, if that is plain to see. */
  leading(): Term | null {
    if (this.term.kind !== Re.Seq) return this.term;
    return this.from < this.term.kids.length ? this.term.kids[this.from] : (this.next?.leading() ?? null);
  }
}

function everything(isSure: boolean): First {
  const f = newFirst();
  f.addEverything();
  f.isSure = isSure;
  return f;
}

export const ANYTHING = everything(false);
const COMPLETE = everything(true);

export function firstOf(rest: Rest | null): First {
  return rest === null ? COMPLETE : rest.first();
}

/** For a match that does not begin at the start of the subject. */
export function firstAfterStart(pattern: Term): First {
  startFails = true;
  try {
    return new Rest(pattern, 0, null, false).first();
  } finally {
    startFails = false;
  }
}

/** Nor at the start of a line. */
export function firstInLine(pattern: Term): First {
  lineFails = true;
  try {
    return firstAfterStart(pattern);
  } finally {
    lineFails = false;
  }
}
