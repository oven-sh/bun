"use dough";
import { CharSet, firstUnitsOf, Flag, isAnchored, LINE_ENDS, Lowering, NO_CHARS, Re, setOf, Term, UNLIMITED, WORD_CHARS } from "./index.ts";

const MOST_STRETCHES = 32;

function tableBy(entry: (unit: u32) => int): string {
  let all = "";
  for (let c = 0; c < 256; c++) all += String.fromCharCode(entry(c));
  return all;
}

const tableOf = (set: CharSet): string => tableBy(c => (set.has(c) ? 1 : 0));

/** So many units out of a set, or one of some ways */
export class Stretch {
  readonly ways: Stretch[][] = [];
  /** The first that fits is taken. */
  areInOrder = false;
  /** Of one that is empty: the register that is told how far it has got. Else -1. */
  mark: int = -1;
  /** The unit has to be there, and is left there. */
  isAhead = false;
  orEnd = false;
  /** Those out of the set that take one of `escaped` along */
  escapes: CharSet = NO_CHARS;
  escaped: CharSet = NO_CHARS;
  private known = "";
  constructor(
    readonly set: CharSet,
    public min: u32,
    public max: u32,
  ) {}

  /** Says of each unit whether it counts, or in which of the ways it can be the first */
  table(): string {
    if (this.known !== "") return this.known;
    const firsts = this.ways.map<CharSet>(firstIn), bit = (set: CharSet, c: u32, k: int): int => (set.has(c) ? 1 << k : 0);
    const own = (c: u32): int => (this.escapes.has(c) ? 2 : bit(this.set, c, 0)) | (this.escapes.isEmpty() ? 0 : bit(this.escaped, c, 2));
    return (this.known = tableBy(c => (firsts.length === 0 ? own(c) : firsts.reduce<int>((all, set, k) => all | bit(set, c, k), 0) & 255)));
  }

  /** It goes on as long as the units are out of the set. */
  isRun(): boolean {
    return this.max === UNLIMITED && this.escapes.isEmpty();
  }

  isUnit(): boolean {
    return !this.isAhead && this.ways.length === 0 && this.min === 1 && this.max === 1 && this.set.size() === 1;
  }
}

export const canBeEmpty = (parts: Stretch[]): boolean => parts.every(it => it.min === 0);

export const mayBeAtEnd = (parts: Stretch[]): boolean => parts.every(it => it.min === 0 || it.orEnd || it.ways.some(mayBeAtEnd));

export const enum Begins {
  AtStart,
  BeforeEnd,
  Anywhere,
  AsTold,
  BeforeLastRun,
}

/** A pattern that never has to go back in a narrow text, as far as it matters whether it is found */
export class Straight {
  constructor(
    readonly begins: Begins,
    readonly parts: Stretch[],
    readonly endsAtEnd: boolean,
    /** Of what it matches, if it begins before the end, or of what is before the last run */
    readonly length: int,
  ) {}

  private known = "";

  /** Says of each unit whether it cannot be the first */
  tableOfOthers(): string {
    return (this.known ||= tableOf(firstIn(this.parts).complement()));
  }
}

function ahead(set: CharSet, orEnd: boolean): Stretch {
  const it = new Stretch(set, 1, 1);
  [it.isAhead, it.orEnd] = [true, orEnd];
  return it;
}

/** Null if they may have taken nothing */
function lastOf(parts: Stretch[]): CharSet | null {
  const it = parts.findLast(part => part.mark < 0);
  if (it === undefined || it.min === 0 || it.isAhead || !it.escapes.isEmpty()) return null;
  let all = it.set;
  for (const way of it.ways) {
    const its = lastOf(way);
    if (its === null) return null;
    all = all.union(its);
  }
  return all;
}

/** If all it asks for is what the next unit is */
function aheadOf(t: Term, before: Stretch[]): Stretch | null {
  if (t.kind === Re.End || t.kind === Re.LineEnd) return ahead(t.kind === Re.End ? NO_CHARS : LINE_ENDS, true);
  if (t.kind === Re.Boundary || t.kind === Re.NotBoundary) {
    const last = lastOf(before), inWords = last?.intersection(WORD_CHARS).size() ?? -1;
    if (inWords !== 0 && inWords !== last?.size()) return null;
    return (inWords === 0) === (t.kind === Re.Boundary) ? ahead(WORD_CHARS, false) : ahead(WORD_CHARS.complement(), true);
  }
  if (t.kind !== Re.Look || t.isBehind) return null;
  let [all, orEnd] = [NO_CHARS, false];
  for (const kid of t.kids[0].kind === Re.Alt ? t.kids[0].kids : t.kids) {
    const isEnd = kid.kind === Re.End || kid.kind === Re.LineEnd;
    if (!isEnd && kid.kind !== Re.Char && kid.kind !== Re.Set) return null;
    [all, orEnd] = [all.union(isEnd ? aheadOf(kid, before)!.set : setOf(kid)!), orEnd || isEnd];
  }
  return t.isNegative ? ahead(all.complement(), !orEnd) : ahead(all, orEnd);
}

const single = (t: Term | undefined): CharSet | null => (t?.kind === Re.Char || t?.kind === Re.Set ? setOf(t) : null);
const repeated = (t: Term | undefined, least: u32): CharSet | null =>
  t?.kind === Re.Repeat && t.isGreedy && t.min === least && t.max === UNLIMITED ? single(t.kids[0]) : null;

/** `(?:a|\\.)*`, or after `a*` `(?:\\.a*)*` */
function withEscapes(t: Term, before: Stretch[]): Stretch | null {
  const body = t.kids[0], isAlt = body.kind === Re.Alt && body.kids.length === 2;
  if (t.max !== UNLIMITED || t.min > (isAlt ? 1 : 0) || t.hasGroups()) return null;
  const pair = !isAlt ? body : body.kids[0].kind === Re.Seq ? body.kids[0] : body.kids[1], other = body.kids.find(kid => kid !== pair);
  if (pair.kind !== Re.Seq || pair.kids.length !== (isAlt ? 2 : 3)) return null;
  const plain = isAlt ? (single(other) ?? repeated(other, 1)) : repeated(pair.kids[2], 0);
  const [escapes, escaped, last] = [single(pair.kids[0]), single(pair.kids[1]), before.at(-1)];
  if (plain === null || escapes === null || escaped === null || !plain.intersection(escapes).isEmpty()) return null;
  const size = plain.size();
  const isSame = last?.isRun() === true && last.min === 0 && last.set.size() === size && last.set.union(plain).size() === size;
  if (!isAlt && !isSame) return null;
  if (!isAlt) before.pop();
  const it = new Stretch(plain.union(escapes), t.min, UNLIMITED);
  [it.escapes, it.escaped] = [escapes, escaped];
  return it;
}

class Survey {
  private count = 0;
  isGreedy = true;
  constructor(private readonly looks: boolean, private readonly marks: boolean) {}

  private group(t: Term, into: Stretch[]): boolean {
    const mark = (r: int): void => void (this.marks && (into[into.push(new Stretch(NO_CHARS, 0, 0)) - 1].mark = r));
    mark(2 * t.n);
    const isGathered = this.gather(t.kids[0], into);
    mark(2 * t.n + 1);
    return isGathered;
  }

  gather(t: Term, into: Stretch[]): boolean {
    if (++this.count > 2 * MOST_STRETCHES) return false;
    this.isGreedy &&= t.isGreedy;
    if (t.kind === Re.Seq) return t.kids.every(kid => this.gather(kid, into));
    if (t.kind === Re.Group) return this.group(t, into);
    if (t.kind === Re.Empty || t.kind === Re.Clear) return true;
    if (t.kind === Re.Alt) {
      const it = new Stretch(NO_CHARS, 1, 1);
      into.push(it);
      for (const kid of t.kids) if (!this.gather(kid, it.ways[it.ways.push([]) - 1])) return false;
      if (it.ways.some(canBeEmpty)) it.min = 0;
      return true;
    }
    const next = !this.looks ? null : t.kind === Re.Repeat ? withEscapes(t, into) : aheadOf(t, into);
    if (next !== null) return into.push(next), true;
    const body = t.kind === Re.Repeat ? t.kids[0] : t;
    if ((body.kind !== Re.Char && body.kind !== Re.Set) || t.min > 255) return false;
    if (this.looks && t.max > 255 && t.max !== UNLIMITED) return false;
    into.push(new Stretch(setOf(body)!, body === t ? 1 : t.min, body === t ? 1 : t.max));
    return true;
  }
}

function firstOf(parts: Stretch[], from: int, following: CharSet): CharSet {
  let all = NO_CHARS;
  for (let i = from; i < parts.length; i++) {
    all = parts[i].ways.reduce<CharSet>((some, way) => some.union(firstOf(way, 0, NO_CHARS)), all.union(parts[i].set));
    if (parts[i].min > 0) return all;
  }
  return all.union(following);
}

/** What it could give back the next would take, and get no further than it has. */
function isCovered(it: Stretch, next: Stretch | undefined): boolean {
  const isPlain = it.ways.length === 0 && it.escapes.isEmpty();
  return isPlain && next?.min === 0 && next.isRun() && next.set.union(it.set).size() === next.set.size();
}

function isStraight(parts: Stretch[], following: CharSet): boolean {
  for (const [i, it] of parts.entries()) {
    const after = firstOf(parts, i + 1, following);
    let seen = it.min === it.max || isCovered(it, parts.find((part, k) => k > i && part.mark < 0)) ? NO_CHARS : after;
    if (!seen.intersection(it.set).isEmpty()) return false;
    for (const way of it.ways) {
      const first = firstOf(way, 0, NO_CHARS);
      if (!seen.intersection(first).isEmpty() || !isStraight(way, after)) return false;
      seen = seen.union(first);
    }
  }
  return true;
}

export const firstIn = (parts: Stretch[]): CharSet => firstOf(parts, 0, NO_CHARS);

/** Nor as far as it matters where it ends. What nothing follows that could fail has no reason to go back. */
function isExact(parts: Stretch[]): boolean {
  const last = Math.max(parts.findLastIndex(it => it.min > 0), 0);
  for (const it of parts.slice(last)) if (!(it.areInOrder = it.ways.every(isExact))) return false;
  return isStraight(parts.slice(0, last), firstOf(parts, last, NO_CHARS));
}

/** -1 if it varies */
function lengthOf(parts: Stretch[]): int {
  let all = 0;
  for (const it of parts) {
    const each = it.ways.length === 0 ? (it.isAhead ? 0 : it.min === it.max ? it.min : -1) : lengthOf(it.ways[0]);
    if (each < 0 || it.ways.some(way => lengthOf(way) !== each)) return -1;
    all += each;
  }
  return all;
}

/** What follows the last run fails wherever that begins. */
function endsInRun(parts: Stretch[]): boolean {
  const last = Math.max(parts.findLastIndex(it => it.min > 0), 0);
  const arePlain = parts.slice(last).every(it => it.ways.length === 0 && it.escapes.isEmpty());
  return parts.findLast(it => it.mark < 0)?.isRun() === true && arePlain && isExact(parts);
}

/** From where a match begins. `marks`: with the places of the groups */
function exactOf(tree: Term, isSticky: boolean, marks: boolean): Straight | null {
  const kids = tree.kind === Re.Seq ? tree.kids.slice() : [tree], parts: Stretch[] = [], survey = new Survey(true, marks);
  const startsAtStart = !isSticky && isAnchored(tree) && kids.shift() !== undefined;
  const endsAtEnd = kids.at(-1)?.kind === Re.End && kids.pop() !== undefined;
  if (!kids.every(kid => survey.gather(kid, parts)) || !survey.isGreedy) return null;
  if (endsAtEnd ? !isStraight(parts, NO_CHARS) && !endsInRun(parts) : !isExact(parts)) return null;
  if (isSticky || startsAtStart) return new Straight(isSticky ? Begins.AsTold : Begins.AtStart, parts, endsAtEnd, 0);
  if (endsAtEnd && lengthOf(parts) >= 0) return new Straight(Begins.BeforeEnd, parts, false, lengthOf(parts));
  const last = parts.findLastIndex(it => it.mark < 0), run = parts.at(last);
  const before = parts.slice(0, Math.max(last, 0)), length = lengthOf(before);
  const isApart = before.every(it => it.mark >= 0) || lastOf(before)?.intersection(run!.set).isEmpty() === true;
  const isFromEnd = endsAtEnd && run!.isRun() && run!.min <= 1 && length >= 0 && isApart;
  return new Straight(isFromEnd ? Begins.BeforeLastRun : Begins.Anywhere, parts, endsAtEnd, length);
}

/** A bit for each group that takes part in every match */
function sureGroupsOf(t: Term): i32 {
  if (t.kind !== Re.Seq && t.kind !== Re.Group) return 1;
  return t.kids.reduce<i32>((all, kid) => all | sureGroupsOf(kid), t.kind === Re.Group && t.n < 32 ? 1 << t.n : 1);
}

/** Of what is lowered for narrow texts */
function straightOf(tree: Term): Straight | null {
  const kids = tree.kind === Re.Seq ? tree.kids.slice() : [tree], parts: Stretch[] = [], survey = new Survey(false, false);
  const startsAtStart = kids[0].kind === Re.Start && kids.shift() !== undefined;
  const endsAtEnd = kids.at(-1)?.kind === Re.End && kids.pop() !== undefined;
  if (!kids.every(kid => survey.gather(kid, parts))) return null;
  while (!endsAtEnd && parts.at(-1)?.min === 0) parts.pop();
  while (!startsAtStart && parts.at(0)?.min === 0) parts.shift();
  if (parts.length === 0) return null;
  if (!endsAtEnd) parts[parts.length - 1].max = parts[parts.length - 1].min;
  if (!startsAtStart) parts[0].max = parts[0].min;
  if (!isStraight(parts, NO_CHARS)) return null;
  if (startsAtStart) return new Straight(Begins.AtStart, parts, endsAtEnd, 0);
  const length = lengthOf(parts);
  if (endsAtEnd) return length < 0 ? null : new Straight(Begins.BeforeEnd, parts, false, length);
  return parts.length === 1 && length === 1 && parts[0].ways.length === 0 ? new Straight(Begins.Anywhere, parts, false, 0) : null;
}

/** What plaits want to know of a pattern. All but `sure` is about narrow texts. */
export class Outline {
  readonly sure: i32;
  readonly isAnchored: boolean;
  /** To tell whether it is found, where, and where the groups are */
  readonly enough: Straight | null;
  readonly exact: Straight | null;
  readonly marked: Straight | null;
  /** Says of each unit whether a match can begin with it, and whether it cannot. Empty if that is not known. */
  readonly first: string;
  readonly others: string;

  constructor(parsed: Term, flags: u8, groups: int, isShort: boolean) {
    this.sure = sureGroupsOf(parsed);
    const tree = new Lowering(false, (flags & (Flag.Unicode | Flag.UnicodeSets)) !== 0).lower(parsed);
    const first = firstUnitsOf(tree), isSticky = (flags & Flag.Sticky) !== 0;
    this.isAnchored = isAnchored(tree);
    this.enough = isShort && !isSticky ? straightOf(tree) : null;
    this.exact = isShort ? exactOf(tree, isSticky, false) : null;
    this.marked = isShort && groups > 1 ? exactOf(tree, isSticky, true) : this.exact;
    this.first = first === null ? "" : tableBy(c => (first.has(c) ? 1 : 0));
    this.others = first === null ? "" : tableBy(c => (first.has(c) ? 0 : 1));
  }
}
