"use dough";
import { stackGuard } from "dough";
import * as E from "./index.ts";
import { ANYTHING, At, CharSet, First, firstOf, firstOfSet, newFirst, partOf, Re, How, Rest, Rx, setOf, Term } from "./index.ts";
import { termOf, UNLIMITED, UNSET, Writer } from "./index.ts";

const MOST_SWITCHES = 24;
const FEWEST_TO_SWITCH = 4;
/** What is found less often than this is looked for in several code units at a time. */
const RARE = 60;
const UNKNOWN = new Rest(new Term(Re.Backref), 0, null, true);
const NOTHING = new Rest(new Term(Re.Set), 0, null, true);
const MANY_GROUPS = 12;
const MANY_CHOICES = 5;
const MOSTLY = 600;
const IN_WORDS = firstOfSet(E.WORD_CHARS);
const WORD_FIRST = IN_WORDS.inverted();

/** What it ends with. */
function lastOf(t: Term): First {
  stackGuard();
  if (t.shortest === 0) return ANYTHING;
  if (t.kind === Re.Char || t.kind === Re.Set) return firstOfSet(setOf(t)!);
  if (t.kind === Re.Group || t.kind === Re.Repeat) return lastOf(t.kids[0]);
  if (t.kind === Re.Seq) return lastOf(t.kids[t.kids.length - 1]);
  if (t.kind !== Re.Alt) return ANYTHING;
  const all = newFirst();
  for (const kid of t.kids) all.addAll(lastOf(kid));
  return all;
}

function hasStart(t: Term): boolean {
  stackGuard();
  return t.kind === Re.Start || t.kids.some(hasStart);
}

function firstPlace(pattern: Term, isWide: boolean): E.Place | undefined {
  const rest = E.isAnchored(pattern) ? termOf(Re.Seq, pattern.kids.slice(1)) : pattern;
  return hasStart(rest) ? undefined : new E.Prefix(rest, isWide ? 0xffff : 255, 1).places.at(0);
}

/** What a match in a narrow text can begin with, or null if that is not known */
export function firstUnitsOf(pattern: Term): First | null {
  E.beginAnalysis();
  E.guessFrequencies();
  return firstPlace(pattern, false)?.first ?? null;
}

function rangeOf(first: First): u32 {
  let least = 0;
  let most = 255;
  while (least < most && !first.has(least)) least++;
  while (most > least && !first.has(most)) most--;
  return least | ((most - least) << 8);
}

function endsSubject(t: Term): boolean {
  stackGuard();
  if (t.kind === Re.Alt) return t.kids.every(endsSubject);
  return t.kind === Re.End || ((t.kind === Re.Seq || t.kind === Re.Group) && endsSubject(t.kids[t.kids.length - 1]));
}

function isMaskable(t: Term): boolean {
  const difference = t.n ^ t.other;
  return t.kind === Re.Char && (difference & (difference - 1)) === 0;
}

function choicesIn(t: Term): int {
  stackGuard();
  return t.kids.reduce<int>((sum, kid) => sum + choicesIn(kid), t.kind === Re.Alt || t.min !== t.max ? 1 : 0);
}

function hasEndlessLoop(t: Term): boolean {
  stackGuard();
  return (t.kind === Re.Repeat && t.max === UNLIMITED && setOf(t.kids[0]) === null) || (t.kind !== Re.Look && t.kids.some(hasEndlessLoop));
}

class Compiler extends Writer {
  private isBackward = false;
  /** How many instructions have been written that leave something on the stack. */
  private pushes: int = 0;
  private loops: int = 0;
  private whole: Term | null = null;
  /** The operands of `RequireLater` for the part of it that is being written, or none. */
  private later: u32[] = [];
  private switches: int = 0;
  /** How far every match has come here, or -1. */
  private distance: int = 0;
  /** Some have come so much less far, 1 at most. */
  private slack: int = 0;
  private startsAtBoundary = false;
  /** Where a group has not ended yet, a reference to it matches nothing. */
  private readonly hasEnded: boolean[] = [];

  constructor(
    isWide: boolean,
    private readonly isUnicode: boolean,
    private readonly groups: u32,
    private readonly hasBackrefs: boolean,
    private readonly entry: At,
    private readonly isGlobal: boolean,
    expected: u32,
  ) {
    super(isWide, isWide && isUnicode, groups * 2, expected);
    for (let i = 0; i < groups; i++) this.hasEnded.push(false);
  }

  program(pattern: Term): Fixed<u32> {
    E.beginAnalysis();
    E.guessFrequencies();
    const place = firstPlace(pattern, this.isWide);
    const later = E.firstAfterStart(pattern);
    const range = rangeOf(place !== undefined && (this.entry === At.Once || later.isNothing()) ? place.first : ANYTHING);
    this.code.push(Rx.Lose, Rx.Fail, 0, place?.probe().operand() ?? 0, 0, this.entry, range);
    this.reference(this.isGlobal && this.groups === 1 && !this.isWide ? this.operandsOfText(pattern) : 0);
    this.code.push(0);
    this.op(Rx.Try, 0, At.Lose);
    this.op(Rx.Try, 0, At.Search);
    if (this.entry === At.Search) this.search(pattern, later);
    if (this.entry === At.Once || later.isNothing()) this.distance = -1;
    this.land(At.Once + 1);
    this.whole = pattern;
    this.term(pattern, null);
    if (this.isGlobal && !later.isNothing()) {
      const step = this.groups * 2 <= E.MOST_NOTED ? this.groups * 2 : 2;
      this.op(Rx.MatchMore, step, this.entry, pattern.shortest === 0 ? 1 : 0, this.hasPairs ? 1 : 0);
    } else if (this.code[this.previous()] === Rx.End) this.code[this.previous()] = Rx.MatchAtEnd;
    else this.op(Rx.Match);
    return this.finish();
  }

  private search(pattern: Term, later: First): void {
    if (pattern.longest < UNLIMITED && endsSubject(pattern)) this.op(Rx.NearEnd, pattern.longest);
    else if (!later.isNothing()) this.checkEnd(pattern, false);
    const differs = hasStart(pattern) || later.isNothing();
    const atStart = differs ? this.op(Rx.AtStart, 0, At.Lose) : 0;
    if (!later.isNothing()) {
      if (differs) this.land(atStart + 2);
      E.writeScan(this, pattern, later, differs);
    }
    if (differs) this.land(atStart + 1);
    if (later.isNothing() && (choicesIn(pattern) >= MANY_CHOICES || hasEndlessLoop(pattern))) this.checkEnd(pattern, true);
    if (later.isNothing()) E.writeCheck(this, pattern);
  }

  private checkEnd(pattern: Term, isAll: boolean): void {
    const last = newFirst();
    if (!endsSubject(pattern) || (E.addLast(pattern, last) && !isAll) || E.frequencyOfFirst(last) > MOSTLY) return;
    this.op(Rx.Ends);
    this.set(last);
  }

  private operandsOfText(pattern: Term): u32 {
    const words: u32[] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    if (pattern.kind === Re.Seq) {
      const kids = pattern.kids;
      if (kids.length < 2 || kids.length > 16 || !kids.every(kid => isMaskable(kid) && (kid.n | kid.other) < 256)) return 0;
      const masks = kids.map(kid => ~(kid.n ^ kid.other) & 255);
      const probe = (i: int): u32 => masks[i] + (kids[i].n & masks[i]) * 65536;
      words[0] = kids.length - 1;
      words[1] = probe(0);
      words[2] = probe(kids.length - 1);
      for (let i = 0; i < kids.length; i++) {
        words[3 + (i >> 2)] = (words[3 + (i >> 2)] | (masks[i] << ((i & 3) * 8))) >>> 0;
        words[7 + (i >> 2)] = (words[7 + (i >> 2)] | ((kids[i].n & masks[i]) << ((i & 3) * 8))) >>> 0;
      }
    } else {
      const isUnit = pattern.longest === 1 && (pattern.kind === Re.Char || pattern.kind === Re.Set);
      const place = isUnit ? new E.Prefix(pattern, 255, 1).places.at(0) : undefined;
      if (place === undefined || !place.isExactly(place.probes())) return 0;
      words[1] = place.probes()[0].operand();
      words[2] = place.probes()[1].operand();
    }
    const at = this.reserve(words.length, 0);
    for (let i = 0; i < words.length; i++) this.setData(at + i, words[i]);
    return at;
  }

  // ── characters ──

  private single(t: Term): void {
    if (t.kind === Re.Char) {
      if (this.isBackward) this.op(Rx.EitherBack, t.n, t.other);
      else if (t.n === t.other) this.op(Rx.Char, t.n);
      else this.op(Rx.Either, t.n, t.other);
    } else if (!this.isOfUnits(t.set, this.isBackward)) {
      this.classOp(this.isBackward ? Rx.PointClassBack : Rx.PointClass, t.set);
    } else if (t.set.isEmpty()) {
      this.op(Rx.Fail);
    } else if (!this.isBackward && t.set.hasAllIn(0, this.limit - 1)) {
      this.op(Rx.Any);
    } else if (!this.isBackward && t.set.bounds.length === 2) {
      this.op(Rx.Range, t.set.bounds[0], t.set.bounds[1] - 1 - t.set.bounds[0]);
    } else {
      this.classOp(this.isBackward ? Rx.ClassBack : Rx.Class, t.set);
    }
  }

  /** How many parts it takes care of. */
  private text(kids: Term[], from: int): int {
    const width = this.isWide ? 16 : 8;
    let count = 0;
    while (count * width < 32 && from + count < kids.length && isMaskable(kids[from + count])) count++;
    if (count < 2) return 0;
    if (count === 3) count = 2;
    let mask: i32 = 0;
    let value: i32 = 0;
    for (let i = 0; i < count; i++) {
      mask |= (kids[from + i].n ^ kids[from + i].other) << (i * width);
      value |= kids[from + i].n << (i * width);
    }
    this.op(count * width === 32 ? Rx.Word : Rx.Half, ~mask >>> 0, value >>> 0);
    if (this.distance >= 0) this.distance = Math.min(this.distance + count, UNLIMITED);
    return count;
  }

  private sequence(t: Term, from: int, rest: Rest | null): void {
    const kids = t.kids;
    if (this.isBackward) {
      for (let i = kids.length - 1; i >= 0; i--) this.term(kids[i], UNKNOWN);
      return;
    }
    for (let i = from; i < kids.length; ) {
      const taken = this.text(kids, i);
      const isPlain = kids[i].kids.length === 0;
      if (this.isHalfKnown(kids[i], i > 0 ? kids[i - 1] : null, i + 1 === kids.length ? rest : new Rest(t, i + 1, rest, false))) {
        i++;
        continue;
      }
      if (t === this.whole) this.lookAhead(kids, i);
      if (taken === 0) this.term(kids[i], i + 1 === kids.length ? rest : isPlain ? UNKNOWN : new Rest(t, i + 1, rest, false));
      i += Math.max(taken, 1);
    }
  }

  private lookAhead(kids: Term[], i: int): void {
    this.later = [];
    if (!hasEndlessLoop(kids[i])) return;
    const required = new E.Required(termOf(Re.Seq, kids.slice(i + 1)), this.isWide ? 0xffff : 255);
    if (required.operands.length === 0) return;
    const least = kids.slice(0, i + 1).reduce<u32>((sum, kid) => Math.min(sum + kid.shortest, UNLIMITED), required.least);
    this.later = [this.newRegisters(), least, ...required.operands];
    this.op(Rx.Set, this.later[0], kids[i].shortest === 0 ? 0 : 1);
  }

  /** True if it is a boundary, and one look has been enough. */
  private isHalfKnown(t: Term, before: Term | null, rest: Rest | null): boolean {
    if ((t.kind !== Re.Boundary && t.kind !== Re.NotBoundary) || t.ignoresCase) return false;
    const last = before === null ? ANYTHING : lastOf(before), next = firstOf(rest);
    const isKnown = (f: First): boolean => !f.isSure && !(f.meets(WORD_FIRST) && f.meets(IN_WORDS));
    if (!isKnown(last) && !isKnown(next)) return false;
    this.startsAtBoundary ||= t.kind === Re.Boundary && this.distance === 0;
    this.op(isKnown(last) ? Rx.Peek : Rx.PeekBack);
    this.set((isKnown(last) ? last : next).meets(IN_WORDS) === (t.kind === Re.Boundary) ? IN_WORDS.inverted() : IN_WORDS);
    return true;
  }

  private afterFirstChar(t: Term, rest: Rest | null): void {
    if (t.kind === Re.Seq) this.sequence(t, 1, rest);
  }

  // ── choices ──

  private clear(t: Term): void {
    if (t.hasGroups()) this.op(Rx.Clear, t.firstGroup * 2, t.endGroup * 2);
  }

  /** After an alternative has matched: the groups of the others. */
  private wipe(t: Term, all: Term | null): void {
    if (all !== null) this.op(Rx.Wipe, all.firstGroup * 2, all.endGroup * 2, (t.hasGroups() ? t.firstGroup : all.endGroup) * 2, (t.hasGroups() ? t : all).endGroup * 2);
  }

  private firstWith(t: Term, rest: Rest | null): First {
    return this.isBackward ? ANYTHING : new Rest(t, 0, rest, false).first();
  }

  /** Where the two targets are. */
  private choice(first: First, second: First): u32 {
    if (first.meets(second)) this.pushes++;
    if (first.isEverything(this.isWide) && second.isEverything(this.isWide)) return this.op(Rx.Fork, 0, 0) + 1;
    this.op(Rx.Choice);
    const bit = this.twoSets(first, second);
    this.code.push(first.meets(second) ? bit : 0, 0, 0);
    return this.here() - 2;
  }

  /** How many alternatives there are, from `from` on, of which only one can match. */
  private exclusive(kids: Term[], firsts: First[], from: int, byChars: boolean): int {
    if (firsts.length - from < FEWEST_TO_SWITCH) return 0;
    const seen = newFirst();
    const units = new Set<u32>();
    let i = from;
    for (; i < firsts.length; i++) {
      const start = partOf(kids[i], 0);
      if (byChars ? start.kind !== Re.Char || units.has(start.n) || units.has(start.other) : seen.meets(firsts[i])) break;
      if (byChars) units.add(start.n).add(start.other);
      else seen.addAll(firsts[i]);
    }
    return i - from;
  }

  private fillSwitch(table: u32, first: First): void {
    for (let word = 0; word < this.endSlot >> 5; word++) {
      for (let rest = first.bits[word]; rest !== 0; rest = (rest & (rest - 1)) >>> 0) {
        this.setData(table + word * 32 + E.lowestBit(rest), this.here());
      }
    }
    if (first.hasEnd()) this.setData(table + this.endSlot, this.here());
  }

  /** Goes straight to the one of `count` alternatives that can match. Gives the operands that are for the alternatives after those. */
  private dispatch(kids: Term[], firsts: First[], from: int, count: int, later: First, rest: Rest | null, ends: u32[], by: Rx, wiped: Term | null): u32[] {
    const isTable = this.switches < MOST_SWITCHES && this.exclusive(kids, firsts, from, false) >= count;
    const toLater: u32[] = [];
    const units: u32[] = [];
    const targets = new Map<u32, u32>();
    const otherwise = this.op(isTable ? by : Rx.Lookup) + 2;
    const list = isTable ? this.reserve(this.endSlot + 1, otherwise) : this.reserve(count * 4 + 1, 0);
    this.reference(list);
    if (isTable) this.switches++;
    if (later.isNothing()) this.op(Rx.Fail);
    else toLater.push(this.op(Rx.Jump, 0) + 1);
    for (let i = from; i < from + count; i++) {
      const start = partOf(kids[i], 0);
      if (isTable) this.fillSwitch(list, firsts[i]);
      else units.push(start.n, start.other);
      targets.set(start.n, this.label()).set(start.other, this.here());
      if (firsts[i].meets(later)) {
        toLater.push(this.op(Rx.Fork, this.here() + 3, 0) + 2);
        this.pushes++;
      }
      this.term(kids[i], rest);
      this.wipe(kids[i], wiped);
      if (i + 1 < firsts.length || toLater.length > 0) ends.push(this.op(Rx.Jump, 0) + 1);
    }
    units.sort((a, b) => a - b);
    if (!isTable) this.setData(list, units.length);
    for (let i = 0; i < units.length; i++) {
      this.setData(list + 1 + i, units[i]);
      this.setData(list + 1 + units.length + i, targets.get(units[i])!);
    }
    return toLater;
  }

  /** False unless the second unit tells which one can match. */
  private bySecondUnit(t: Term, rest: Rest | null): boolean {
    if (this.isBackward || t.kids.length < FEWEST_TO_SWITCH || this.switches === MOST_SWITCHES || hasStart(t)) return false;
    const seconds: First[] = [];
    for (const kid of t.kids) {
      const second = new E.Prefix(kid, this.isWide ? 0xffff : 255, 2).places.at(1);
      if (second === undefined) return false;
      seconds.push(second.first);
    }
    if (this.exclusive(t.kids, seconds, 0, false) < seconds.length) return false;
    const ends: u32[] = [];
    this.clear(t);
    this.dispatch(t.kids, seconds, 0, seconds.length, newFirst(), rest, ends, Rx.SwitchNext, null);
    for (const operand of ends) this.land(operand);
    return true;
  }

  private alternatives(t: Term, rest: Rest | null): void {
    if (!this.isBackward && t.shortest >= 2 && !hasStart(t)) new E.Sieve(t.kids, this.isWide).write(this, Rx.Sift);
    const kids = t.kids;
    const firsts: First[] = [];
    for (let i = 0; i < kids.length && (i === 0 || !firsts[i - 1].isSure); i++) firsts.push(this.firstWith(kids[i], rest));
    if (firsts.length > 1 && firsts[0].meets(firsts[1]) && this.bySecondUnit(t, rest)) return;
    const later = firsts.map(newFirst);
    for (let i = firsts.length - 2; i >= 0; i--) {
      later[i].addAll(later[i + 1]);
      later[i].addAll(firsts[i + 1]);
    }
    const ends: u32[] = [];
    const wipes = !this.hasBackrefs && kids.length > 3 && t.endGroup - t.firstGroup >= MANY_GROUPS;
    const wiped = wipes ? t : null;
    const [entries, met] = [this.switchInto(t, firsts, wipes), newFirst()];
    for (let i = 0; i < firsts.length; ) {
      const bySets = this.switches < MOST_SWITCHES ? this.exclusive(kids, firsts, i, false) : 0;
      const count = this.isBackward ? 0 : Math.max(bySets, this.exclusive(kids, firsts, i, true));
      const done = count >= FEWEST_TO_SWITCH ? count : 1;
      const isCleared = entries >= 0 || (done === 1 && t.firstGroup === kids[0].firstGroup && t.endGroup === kids[0].endGroup);
      if (i === 0 && !wipes && !isCleared) this.clear(t);
      for (let k = i; entries >= 0 && k < i + done; k++) {
        this.label();
        this.fillSwitch(entries >>> 0, firsts[k].without(met));
        met.addAll(firsts[k]);
      }
      if (done > 1) {
        for (const operand of this.dispatch(kids, firsts, i, count, later[i + count - 1], rest, ends, Rx.Switch, wiped)) this.land(operand);
      } else if (i + 1 === firsts.length) {
        this.term(kids[i], rest);
        this.wipe(kids[i], wiped);
      } else {
        const isOptional = i + 2 === firsts.length && kids[i + 1].kind === Re.Empty && !kids[i].hasGroups() && !wipes;
        this.alternative(kids[i], firsts[i], later[i], rest, isOptional ? null : ends, wiped);
      }
      if (i + done < firsts.length && !wipes) this.clear(termOf(Re.Alt, kids.slice(i, i + done)));
      i += done;
    }
    for (const operand of ends) this.land(operand);
  }

  /** To the first that can match, if it is a long way. Returns the table, or -1. */
  private switchInto(t: Term, firsts: First[], wipes: boolean): int {
    const isLong = firsts.length >= FEWEST_TO_SWITCH && firsts.length <= 64 && !this.isBackward && this.switches < MOST_SWITCHES;
    if (!isLong || [false, true].some(byChars => this.exclusive(t.kids, firsts, 0, byChars) >= FEWEST_TO_SWITCH)) return -1;
    if (!wipes) this.clear(t);
    const table = this.reserve(this.endSlot + 1, this.op(Rx.Switch) + 2);
    this.reference(table);
    this.switches++;
    this.op(Rx.Fail);
    return table;
  }

  /** One that is not the last. `ends` is null if nothing is written for what comes after it. */
  private alternative(t: Term, first: First, later: First, rest: Rest | null, ends: u32[] | null, wiped: Term | null = null): void {
    const start = partOf(t, 0);
    const takes = start.kind === Re.Char && !first.meets(later);
    const targets = takes ? this.op(Rx.IfEither, start.n, start.other, 0, 0) + 3 : this.choice(first, later);
    this.land(targets);
    if (takes) this.afterFirstChar(t, rest);
    else this.term(t, rest);
    this.wipe(t, wiped);
    if (ends !== null) ends.push(this.op(Rx.Jump, 0) + 1);
    this.land(targets + 1);
  }

  // ── repetition ──

  private run(body: Term, set: CharSet, min: u32, max: u32): void {
    if (min === max && min <= 2) {
      for (let i = 0; i < min; i++) this.single(body);
      return;
    }
    this.classOp(this.isOfUnits(set, false) ? Rx.Run : Rx.PointRun, set);
    this.code.push(min, max);
  }

  private star(set: CharSet, min: u32): void {
    if (set.hasAllIn(0, this.limit - 1)) return void this.op(Rx.Rest, min);
    const others = this.placeOfOthers(set);
    const probes = others.probes();
    const isLong = E.frequencyOf(probes) <= RARE;
    if (isLong && others.isExactly(probes)) this.op(Rx.Until);
    else this.classOp(isLong ? Rx.UntilNot : Rx.Star, set);
    this.code.push(min);
    if (isLong) this.code.push(probes[0].operand(), probes[1].operand());
  }

  /** What follows may be told by its second unit. */
  private hurryOn(set: CharSet, rest: Rest): void {
    const [here, next, soon] = [newFirst(), newFirst(), rest.soon()];
    if (hasStart(soon)) return;
    here.addSet(set.complement());
    for (const kind of E.kindsOf(soon, 8)) {
      const second = new E.Prefix(kind, this.isWide ? 0xffff : 255, 2, true).places.at(1)?.first ?? ANYTHING;
      const first = new Rest(kind, 0, null, false).first();
      if (E.frequencyOfFirst(first) <= E.frequencyOfFirst(second)) here.addAll(first);
      else next.addAll(second);
    }
    if ((E.frequencyOfFirst(here) + E.frequencyOfFirst(next)) * 2 > MOSTLY) return;
    this.op(Rx.HurryOn);
    this.code.push(this.twoSets(here, next));
  }

  private lazy(set: CharSet, own: First, rest: Rest | null, distance: u32): void {
    const again = this.label();
    const next = rest?.leading() ?? null;
    const wanted = next === null ? null : setOf(partOf(next, 0));
    if (wanted !== null) {
      const probes = this.placeOfOthers(set.without(wanted)).probes();
      if (E.frequencyOf(probes) <= RARE) this.op(Rx.Hurry, probes[0].operand(), probes[1].operand());
    }
    if (rest !== null && this.isOfUnits(set, false) && E.frequencyOfFirst(rest.first()) > MOSTLY) this.hurryOn(set, rest);
    this.op(Rx.Lazy);
    const bit = this.twoSets(own, firstOf(rest));
    this.bitmap(set);
    this.code.push(bit, this.isOfUnits(set, false) ? 0 : 1, again, distance);
    this.pushes++;
  }

  /** False if there are no instructions for the case. */
  private repeatSingle(t: Term, set: CharSet, rest: Rest | null): boolean {
    const body = t.kids[0];
    const follow = firstOf(rest);
    const own = firstOfSet(set);
    const isApart = t.isFinal || !follow.meets(own);
    const byUnits = this.isOfUnits(set, false);
    const isEndless = t.max === UNLIMITED && (byUnits || this.hasAllPairs(set));
    const startsWord = this.startsAtBoundary && this.distance === 0 && t.min > 0 && !own.meets(WORD_FIRST);
    const canSkip = this.distance >= 0 && (byUnits || t.min === 0) && (startsWord || !this.hasBackrefs);
    if (!t.isGreedy && !isApart && t.min !== t.max) {
      if (!isEndless && !follow.isSure) return false;
      this.run(body, set, t.min, t.min);
      if (!follow.isSure) this.lazy(set, own, rest, canSkip ? this.distance : UNSET);
      return true;
    }
    const endsWord = t.min > 0 && rest?.leading()?.kind === Re.Boundary && !own.meets(WORD_FIRST);
    const isFinal = isApart || follow.isSure || endsWord || t.min === t.max;
    if (isEndless) {
      if (!byUnits) this.run(body, set, t.min, t.min);
      this.star(set, byUnits ? t.min : 0);
      if (canSkip && !follow.isSure) this.op(Rx.SkipTo, this.distance);
    } else if (t.max === 1 && isFinal && byUnits) {
      if (body.kind === Re.Char) this.op(Rx.MaybeEither, body.n, body.other);
      else this.classOp(Rx.MaybeClass, set);
    } else {
      this.run(body, set, t.min, t.max);
    }
    if (isFinal) return true;
    this.op(byUnits ? Rx.BackTo : Rx.PointBackTo);
    this.set(follow);
    this.op(Rx.Retreat);
    this.label();
    this.pushes++;
    return true;
  }

  /** `op` is followed by its variant that backtracking undoes. */
  private change<A extends u32[]>(undoes: boolean, op: Rx, r: u32, ...more: A): u32 {
    const at = this.op(undoes ? op + 1 : op, r);
    for (const operand of more) this.code.push(operand);
    if (undoes) this.op(Rx.Restore, r);
    return at;
  }

  private optional(t: Term, rest: Rest | null): void {
    const body = t.kids[0];
    const mark = this.newRegisters();
    const own = this.firstWith(body, NOTHING);
    const follow = this.isBackward ? ANYTHING : firstOf(rest);
    if (!t.isGreedy) this.clear(t);
    const targets = t.isGreedy ? this.choice(own, follow) : this.choice(follow, own);
    this.land(targets + (t.isGreedy ? 0 : 1));
    this.change(this.loops > 0, Rx.Save, mark);
    this.term(body, new Rest(new Term(Re.Empty), 0, rest, true));
    this.op(Rx.Progressed, mark);
    const end = t.isGreedy && t.hasGroups() ? this.op(Rx.Jump, 0) + 1 : 0;
    this.land(targets + (t.isGreedy ? 1 : 0));
    if (end === 0) return;
    this.clear(t);
    this.land(end);
  }

  /** `(?:a|bc)*` takes all the `a` in a row, if nothing else can begin with it. */
  private inRuns(body: Term, follow: First, isGreedy: boolean): Term {
    const at = body.kind === Re.Alt ? body.kids.findIndex(kid => kid.kind === Re.Set && this.isOfUnits(kid.set, false)) : -1;
    if (at < 0) return body;
    const own = firstOfSet(body.kids[at].set);
    if (own.meets(follow) && !(follow.isSure && isGreedy)) return body;
    if (body.kids.some((kid, i) => i !== at && (kid.shortest === 0 || own.meets(this.firstWith(kid, NOTHING))))) return body;
    const run = termOf(Re.Repeat, [body.kids[at]]), all = termOf(Re.Alt, body.kids.map<Term>((kid, i) => (i === at ? run : kid)));
    [run.min, run.max, run.shortest, run.longest, run.isFinal] = [1, UNLIMITED, 1, UNLIMITED, true];
    [all.shortest, all.longest] = [body.shortest, UNLIMITED];
    all.cover(body);
    return all;
  }

  private loop(t: Term, rest: Rest | null): void {
    const isCounted = t.min > 1 || t.max !== UNLIMITED;
    const body = isCounted || this.isBackward ? t.kids[0] : this.inRuns(t.kids[0], firstOf(rest), t.isGreedy);
    const canBeEmpty = body.shortest === 0;
    const mark = isCounted || canBeEmpty ? this.newRegisters() : 0;
    const counter = mark + 1;
    const own = this.firstWith(body, NOTHING);
    const follow = this.isBackward ? ANYTHING : firstOf(rest);
    const start = partOf(body, 0);
    const takes = start.kind === Re.Char && !isCounted && !t.hasGroups() && !own.meets(follow);
    if (t.min === 0) this.clear(t);
    const initial = isCounted ? this.op(Rx.Set, counter, 0) : canBeEmpty && t.min === 1 ? this.op(Rx.Set, mark, UNSET) : 0;
    if (initial !== 0 && this.loops > 0) this.op(Rx.Jump, this.here() + 2);
    const entry = isCounted || t.min === 0 ? this.op(Rx.Jump, 0) + 1 : 0;
    if (takes && entry === 0) this.single(start);
    const top = this.label();
    const before = this.pushes;
    const again = new Rest(termOf(Re.Repeat, [body]), 0, rest, canBeEmpty || t.min > 1);
    this.loops++;
    if (takes) this.afterFirstChar(body, again);
    else this.term(body, again);
    this.loops--;
    if (canBeEmpty) this.op(Rx.Progressed, mark);
    const bodyPushes = this.pushes > before;
    const least = this.isBackward ? 0 : Math.min(body.shortest + (rest?.shortest() ?? 0), UNLIMITED) >>> 0;
    if (entry !== 0) this.land(entry);
    if (takes) {
      const test = this.op(Rx.IfEither, start.n, start.other, top, 0);
      if (bodyPushes) this.code[test + 3] = this.op(Rx.Round, top, 0);
      return this.land(test + 4);
    }
    const count = isCounted ? this.op(Rx.Count, counter, t.min, t.max, 0, 0) : 0;
    const targets = t.min === t.max ? 0 : t.isGreedy ? this.choice(own, follow) : this.choice(follow, own);
    const undoes = t.hasGroups() && (t.isGreedy ? this.pushes > before : bodyPushes);
    if (targets !== 0) this.land(targets + (t.isGreedy ? 0 : 1));
    if (canBeEmpty) this.change(bodyPushes, Rx.Save, mark);
    const go = this.label();
    const isTangled = bodyPushes && t.max === UNLIMITED && this.later.length > 0;
    if (isTangled) this.code.push(Rx.RequireLater, ...this.later);
    if (isCounted) this.change(bodyPushes, Rx.Increment, counter);
    if (undoes) {
      this.op(Rx.Undo, t.firstGroup * 2, t.endGroup * 2, top, least);
      this.op(Rx.RestoreAll, t.firstGroup * 2, t.endGroup * 2);
    } else if (bodyPushes) {
      this.op(Rx.Round, top, least);
    } else if (mark !== 0) {
      this.op(Rx.Jump, top);
    } else {
      this.code[targets + (t.isGreedy ? 0 : 1)] = top;
    }
    if (isCounted) this.code[count + 4] = canBeEmpty ? this.change(bodyPushes, Rx.Set, mark, UNSET) : go;
    if (isCounted && canBeEmpty) this.op(Rx.Jump, go);
    if (isCounted) this.land(count + 5);
    if (targets !== 0) this.land(targets + (t.isGreedy ? 1 : 0));
    if (initial === 0 || this.loops === 0 || this.pushes === before) return;
    this.code[initial] = Rx.SetUndo;
    this.code[initial + 3] = Rx.Restore;
    this.code[initial + 4] = this.code[initial + 1];
  }

  private repeat(t: Term, rest: Rest | null): void {
    const body = t.kids[0];
    const set = this.isBackward ? null : setOf(body);
    if (set !== null && this.repeatSingle(t, set, rest)) return;
    this.distance = -1;
    if (t.max === 1 && body.shortest === 0) this.optional(t, rest);
    else this.loop(t, rest);
  }

  // ── the others ──

  private save(register: u32): void {
    const before = this.previous();
    if (this.code[before] !== Rx.Save) return void this.op(Rx.Save, register);
    this.code[before] = Rx.SaveTwice;
    this.code.push(register);
  }

  /** The instructions for it leave behind where it has started. */
  private isRun(t: Term): boolean {
    const set = t.kind === Re.Repeat && t.isGreedy && t.max > 2 ? setOf(t.kids[0]) : null;
    return set !== null && this.isOfUnits(set, false);
  }

  private group(t: Term, rest: Rest | null): void {
    const body = t.kids[0];
    const isSpan = !this.isBackward && t.shortest === t.longest;
    const isRun = !this.isBackward && this.isRun(body);
    if (!isSpan && !isRun) this.save(t.n * 2 + (this.isBackward ? 1 : 0));
    this.term(body, rest);
    if (isSpan) this.op(Rx.SaveSpan, t.n * 2, t.shortest);
    else if (isRun) this.op(Rx.SaveRun, t.n * 2, body.min);
    else this.save(t.n * 2 + (this.isBackward ? 0 : 1));
    this.hasEnded[t.n] = true;
  }

  private look(t: Term): void {
    const body = t.kids[0];
    const set = body.kind === Re.Seq ? null : setOf(body);
    if (set !== null && this.isExact(set)) {
      this.op(t.isBehind ? Rx.PeekBack : Rx.Peek);
      return this.set(t.isNegative ? firstOfSet(set).inverted() : firstOfSet(set));
    }
    const { isBackward, pushes, loops } = this;
    const saved = this.newRegisters();
    const start = t.isNegative ? this.op(Rx.NotStart, saved, 0) : this.op(Rx.LookStart, saved);
    this.isBackward = t.isBehind;
    this.loops = 0;
    this.distance = -1;
    this.term(body, null);
    this.isBackward = isBackward;
    this.loops = loops;
    this.pushes = pushes;
    this.op(t.isNegative ? Rx.NotEnd : Rx.LookEnd, saved);
    if (!t.isNegative) return;
    this.land(start + 2);
    this.clear(t);
  }

  private term(t: Term, rest: Rest | null): void {
    stackGuard();
    const { distance, slack } = this;
    switch (t.kind) {
      case Re.Char:
      case Re.Set:
        this.single(t);
        break;
      case Re.Seq:
        this.sequence(t, 0, rest);
        break;
      case Re.Alt:
        this.distance = -1;
        this.alternatives(t, rest);
        break;
      case Re.Group:
        this.group(t, rest);
        break;
      case Re.Repeat:
        this.repeat(t, rest);
        break;
      case Re.Look:
        this.look(t);
        break;
      case Re.Backref: {
        const how = (t.ignoresCase ? How.IgnoreCase : 0) | (this.isBackward ? How.Backward : 0) | (this.isUnicode ? How.Unicode : 0);
        if (this.hasEnded[t.n]) this.op(Rx.Backref, t.n * 2, how);
        break;
      }
      case Re.Boundary:
      case Re.NotBoundary:
        this.startsAtBoundary ||= t.kind === Re.Boundary && distance === 0;
        this.op(Rx.Boundary, t.kind === Re.Boundary ? 1 : 0, t.ignoresCase ? 1 : 0);
        break;
      case Re.Clear:
        this.clear(t);
        break;
      case Re.Empty:
        break;
      default:
        this.op(Rx.Start + (t.kind - Re.Start));
    }
    this.slack = slack + t.longest - t.shortest;
    this.distance = distance >= 0 && this.slack <= (this.hasPairs ? 0 : 1) ? Math.min(distance + t.longest, UNLIMITED) : -1;
  }
}

export function compilePattern(
  pattern: Term,
  isWide: boolean,
  isUnicode: boolean,
  groups: u32,
  hasBackrefs: boolean,
  entry: At,
  isGlobal: boolean,
  expected: u32 = UNLIMITED,
): Fixed<u32> {
  const lowered = new E.Lowering(isWide, isUnicode).lower(pattern);
  return new Compiler(isWide, isUnicode, groups, hasBackrefs, entry, isGlobal, expected).program(lowered);
}
