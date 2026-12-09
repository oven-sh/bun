"use dough";
import { stackGuard } from "dough";
import { ALWAYS, ANYTHING, At, First, firstAfterStart, frequencyOf, frequencyOfRuns, Nibbles, partOf, Place, Prefix, Re } from "./index.ts";
import { firstInLine, frequencyOfFirst, LINE_ENDS, newFirst } from "./index.ts";
import { kindsOf, Required, Rest, Rx, setOf, Sieve, Term, termOf, UNLIMITED, Writer } from "./index.ts";

/** In cycles for a thousand code units, about. */
const enum Cost {
  Words = 250,
  Set = 1300,
  Places = 1000,
  Nibbles = 500,
  Lines = 2000,
  Kinds = 2000,
  OfTrying = 60,
  OfGoingBack = 40,
}

const MOST_PLACES = 12;
const FEW_PLACES = 3;
const RARE = 8;
const MANY_KINDS = 6;
const MOST_KINDS = 400;
const TRIES_FOR_A_KIND = 40;

function startsLines(t: Term): boolean {
  stackGuard();
  if (t.kind === Re.Alt) return t.kids.every(startsLines);
  return t.kind === Re.LineStart || ((t.kind === Re.Seq || t.kind === Re.Group) && startsLines(t.kids[0]));
}

/** The endless repetition of one character that `t` starts with. What comes after it is added to `after`. */
function leadingRun(t: Term, after: Term[]): Term | null {
  stackGuard();
  if (t.kind === Re.Repeat) return t.max === UNLIMITED && setOf(t.kids[0]) !== null ? t : null;
  if (t.kind === Re.Group) return leadingRun(t.kids[0], after);
  if (t.kind !== Re.Seq) return null;
  const at = t.kids.findIndex(kid => kid.longest > 0);
  const run = at < 0 ? null : leadingRun(t.kids[at], after);
  for (let i = at + 1; i < t.kids.length; i++) after.push(t.kids[i]);
  return run;
}

/** The one of the places but `other` for which a probe finds the least. */
function bestToProbe(places: Place[], other: int): int {
  let best = -1;
  for (let i = 0; i < places.length; i++) {
    if (i !== other && (best < 0 || places[i].probe().frequency < places[best].probe().frequency)) best = i;
  }
  return best;
}

/** The ways to look for where a term can match. */
class Search {
  readonly places: Place[];
  how: Rx;
  /** Of looking, and of trying in vain. */
  cost: number;
  /** How often it finds something. */
  found: number = 0;
  private rarest: int = 0;
  private one: int = 0;
  private other: int = 0;
  private made: Nibbles | null = null;

  constructor(
    private readonly term: Term,
    private readonly first: First,
    private readonly isWide: boolean,
  ) {
    const plain = new Prefix(term, isWide ? 0xffff : 255, MOST_PLACES);
    const thorough = plain.places.length < FEW_PLACES ? new Prefix(term, isWide ? 0xffff : 255, FEW_PLACES, true) : plain;
    this.places = (thorough.isComplete && thorough.places.length > plain.places.length ? thorough : plain).places.slice();
    this.how = first.isOnlyEnd() ? Rx.ScanEnd : first.isEverything(isWide) ? Rx.ScanAny : Rx.ScanSet;
    this.cost = this.how === Rx.ScanEnd ? 0 : ALWAYS * Cost.OfTrying;
    const places = this.places;
    if (places.length === 0 && this.how === Rx.ScanSet) this.consider(Rx.ScanSet, Cost.Set, frequencyOfFirst(first));
    if (places.length === 0) return;
    let all: number = ALWAYS;
    for (const p of places) {
      all = (all * p.frequency) / ALWAYS;
      if (p.frequency < places[this.rarest].frequency) this.rarest = p.offset;
    }
    this.consider(Rx.ScanSet, Cost.Set, places[this.rarest].frequency);
    this.consider(Rx.ScanEither, Cost.Words, frequencyOf(places[this.rarest].probes()));
    if (places.length === 1) return;
    const best = bestToProbe(places, -1);
    const next = bestToProbe(places, best);
    this.one = Math.min(best, next);
    this.other = Math.max(best, next);
    this.consider(Rx.ScanBoth, Cost.Words, (places[best].probe().frequency * places[next].probe().frequency) / ALWAYS);
    this.consider(Rx.ScanPlaces, Cost.Places, all);
    if (this.cost > Cost.Nibbles) this.consider(Rx.ScanPlaces, Cost.Nibbles, this.nibbles()?.frequency ?? ALWAYS);
  }

  /** If they tell enough. */
  private nibbles(): Nibbles | null {
    const made = (this.made ??= this.isWide ? null : new Nibbles(this.term, this.places));
    return made !== null && made.frequency <= RARE ? made : null;
  }

  private consider(how: Rx, looking: number, found: number): void {
    if (looking + found * Cost.OfTrying >= this.cost) return;
    this.how = how;
    this.found = found;
    this.cost = looking + found * Cost.OfTrying;
  }

  /** It finds matches and nothing else. */
  isExact(): boolean {
    if (!isText(this.term)) return false;
    if (this.how === Rx.ScanEither) return this.places.length === 1 && this.places[0].isExactly(this.places[0].probes());
    return this.how === Rx.ScanBoth && this.places.length === 2 && this.places.every(p => p.isExactly([p.probe(), p.probe()]));
  }

  private writePlaces(w: Writer, shortest: u32): void {
    w.op(Rx.ScanPlaces, shortest);
    w.setsInOrder(this.places.map(p => p.first));
    w.code.push(this.places.length);
    const words = this.nibbles()?.words.slice() ?? [];
    const tables = words.length === 0 ? 0 : w.reserve(words.length, 0);
    for (let i = 0; i < words.length; i++) w.setData(tables + i, words[i]);
    w.reference(tables);
    w.code.push(Math.trunc(words.length / 5));
  }

  /** The guess about the frequencies can be wrong. */
  private writeWayOut(w: Writer, scan: u32, shortest: u32, isAlone: boolean): void {
    const operands = w.here();
    w.code.push(scan, 0);
    if (isAlone && this.places.length > 2) {
      w.land(operands);
      w.op(Rx.Missed, scan, w.here() + 5, 0, 0);
      this.writePlaces(w, shortest);
    }
    w.land(operands + 1);
  }

  /** `isAlone`: it is where to go on if there is no match at what it has found. */
  write(w: Writer, least: u32, isAlone: boolean): void {
    const shortest = Math.max(least, this.places.length);
    if (this.how === Rx.ScanEnd) return void w.op(Rx.ScanEnd);
    if (this.how === Rx.ScanPlaces) return this.writePlaces(w, shortest);
    const first = w.here();
    const sifts = isAlone && this.how !== Rx.ScanSet && new Sieve(kindsOf(this.term, 32), this.isWide).write(w, Rx.ScanSift);
    if (sifts) w.code.push(shortest, 0);
    w.op(this.how, shortest);
    this.writeOperands(w, first, shortest, isAlone);
    if (sifts) w.land(first + 6);
  }

  private writeOperands(w: Writer, scan: u32, shortest: u32, isAlone: boolean): void {
    if (this.how === Rx.ScanEither) {
      const [a, b] = this.places[this.rarest].probes();
      w.code.push(this.rarest, a.operand(), b.operand());
      this.writeWayOut(w, scan, shortest, isAlone);
    } else if (this.how === Rx.ScanBoth) {
      w.code.push(this.other, this.other - this.one, this.places[this.one].probe().operand(), this.places[this.other].probe().operand());
      this.writeWayOut(w, scan, shortest, isAlone);
    } else if (this.how === Rx.ScanSet) {
      const set = this.places.length > 0 ? this.places[this.rarest].first : this.first;
      w.set(set);
      w.code.push(this.rarest);
      w.reference(this.isWide || this.found > ALWAYS / 2 ? 0 : writeBytesOf(w, set));
    }
  }
}

function writeBytesOf(w: Writer, set: First): u32 {
  const words: u32[] = [0, 0, 0, 0, 0, 0, 0, 0], tables = w.reserve(8, 0);
  for (let c = 0; c < 256; c++) {
    const i = (c >> 7) * 4 + ((c & 15) >> 2);
    words[i] = (words[i] | (((set.bits[c >> 5] >>> c) & 1) << ((c & 3) * 8 + ((c >> 4) & 7)))) >>> 0;
  }
  for (let i = 0; i < 8; i++) w.setData(tables + i, words[i]);
  return tables;
}

function isText(t: Term): boolean {
  return t.kind === Re.Seq ? t.kids.every(kid => kid.kind === Re.Char) : t.longest === 1 && (t.kind === Re.Char || t.kind === Re.Set);
}

function scanAfterRun(w: Writer, pattern: Term, otherwise: number): boolean {
  const after: Term[] = [];
  const run = leadingRun(pattern, after);
  if (run === null) return false;
  const set = setOf(run.kids[0])!;
  if (!w.isOfUnits(set, false) && !w.hasAllPairs(set)) return false;
  const rest = termOf(Re.Seq, after);
  const first = new Rest(rest, 0, null, false).first();
  if (first.isEverything(w.isWide)) return false;
  const search = new Search(rest, first, w.isWide);
  const runs = frequencyOfRuns(set);
  const cost = search.cost + search.found * Cost.OfGoingBack + Math.min(search.found / runs, 1) * Cost.Set * 2;
  if (cost >= Math.min(otherwise, Cost.Set + runs * Cost.OfTrying)) return false;
  const ahead = w.op(Rx.Ahead, run.min);
  search.write(w, Math.max(pattern.shortest - run.shortest, 0), false);
  w.classOp(Rx.BackOver, set);
  w.code.push(run.min, ahead);
  return true;
}

function scanFromBehind(w: Writer, pattern: Term, otherwise: number): boolean {
  const look = partOf(pattern, 0);
  if (look.kind !== Re.Look || !look.isBehind || look.isNegative) return false;
  const body = look.kids[0];
  if (body.shortest !== body.longest || body.shortest === 0) return false;
  const all = termOf(Re.Seq, [body]);
  for (let i = 1; i < pattern.kids.length && look !== pattern; i++) all.add(pattern.kids[i]);
  const search = new Search(all, ANYTHING, w.isWide);
  if (search.cost * 2 > otherwise) return false;
  const behind = w.op(Rx.Behind, body.shortest);
  search.write(w, Math.min(pattern.shortest + body.shortest, UNLIMITED), false);
  w.op(Rx.Beyond, body.shortest, behind);
  return true;
}

/** For what begins a line, or with something rare */
function scanForLines(w: Writer, pattern: Term, first: First, otherwise: number): boolean {
  const set = firstInLine(pattern);
  if (set.equals(first) || set.hasEnd() || pattern.shortest === 0) return false;
  set.addSet(LINE_ENDS);
  const cost = Cost.Lines + frequencyOfFirst(set) * Cost.OfTrying;
  if (cost * 2 > otherwise) return false;
  scanFor(w, pattern, cost, () => {
    const again = w.label();
    w.op(Rx.AtLine, 0);
    writeScanFor(w, set, pattern.shortest);
    w.land(again + 1);
    w.op(Rx.Try, w.here() + 3, again);
  });
  return true;
}

/** Each kind of match has something rare near its beginning, but not all in the same place. */
function scanByKinds(w: Writer, pattern: Term, hasStart: boolean, otherwise: number): boolean {
  const set = newFirst();
  let most = 0;
  for (const kind of otherwise > Cost.Set * 8 ? kindsOf(pattern, 8) : []) {
    if (hasStart && firstAfterStart(kind).isNothing()) continue;
    const it = new Prefix(kind, w.isWide ? 0xffff : 255, FEW_PLACES, true), often = it.places.map<int>(p => frequencyOfFirst(p.first));
    if (often.length === 0) return false;
    const at = often.reduce<int>((best, it, i) => (it < often[best] ? i : best), 0);
    set.addAll(it.places[at].first);
    most = Math.max(most, at);
  }
  if (most === 0 || (Cost.Set + frequencyOfFirst(set) * (most + 1) * Cost.OfTrying) * 3 > otherwise * 2) return false;
  const ahead = w.op(Rx.Ahead, 0);
  writeScanFor(w, set, 1);
  w.op(Rx.BackBy, most, ahead);
  return true;
}

/** What `t` is a choice of, as far as its first three units go */
function addKinds(t: Term, to: Term[]): void {
  stackGuard();
  if (t.kind === Re.Group) return addKinds(t.kids[0], to);
  if (t.kind === Re.Alt) return t.kids.forEach(kid => addKinds(kid, to));
  const at = t.kind === Re.Seq && to.length < MOST_KINDS ? t.kids.findIndex(kid => kid.longest > 0 && kid.kind !== Re.Char) : -1;
  const ways: Term[] = [];
  if (at >= 0 && at < FEW_PLACES) addKinds(t.kids[at], ways);
  if (ways.length < 2 || to.length + ways.length > MOST_KINDS) return void to.push(t);
  for (const way of ways) to.push(termOf(Re.Seq, [...t.kids.slice(0, at), way, ...t.kids.slice(at + 1)]));
}

function frequencyOfAll(sets: First[]): number {
  return sets.reduce<number>((all, set) => (all * Math.min(frequencyOfFirst(set), ALWAYS)) / ALWAYS, ALWAYS);
}

class Kind {
  readonly sets: First[];
  /** Those that begin alike come together, and those that are not choosy come last. */
  readonly order: number;

  constructor(term: Term, isWide: boolean) {
    const found = new Prefix(term, isWide ? 0xffff : 255, FEW_PLACES, true), places = found.isComplete ? found.places : [];
    this.sets = [0, 1, 2].map<First>(i => places.at(i)?.first ?? ANYTHING);
    const wide = this.sets.reduce<number>((all, set) => all * 2 + (set.count() > 4 ? 1 : 0), 0);
    this.order = this.sets.reduce<number>((all, set) => all * 512 + set.lowest(), wide);
  }
}

function scanForKinds(w: Writer, pattern: Term, terms: Term[], hasStart: boolean, otherwise: number): boolean {
  const kinds = terms.filter(it => !hasStart || !firstAfterStart(it).isNothing()).map(it => new Kind(it, w.isWide));
  kinds.sort((a, b) => a.order - b.order);
  const choosy = kinds.filter(it => it.order < 1 << 27).length, apart = Math.min(kinds.length - choosy, Math.max(12, 32 - choosy));
  const groups: First[][] = [];
  for (let i = 0; i < kinds.length; i++) {
    const amongOthers = Math.trunc(((i - choosy) * apart) / Math.max(kinds.length - choosy, 1));
    const at = i < choosy ? Math.trunc((i * (32 - apart)) / choosy) : 32 - apart + amongOthers;
    while (groups.length <= at) groups.push([newFirst(), newFirst(), newFirst()]);
    for (let place = 0; place < FEW_PLACES; place++) groups[at][place].addAll(kinds[i].sets[place]);
  }
  const cost = Cost.Kinds + groups.reduce<number>((sum, sets) => sum + frequencyOfAll(sets), 0) * Cost.OfTrying;
  if (cost * 2 > otherwise) return false;
  scanFor(w, pattern, cost, () => {
    w.op(Rx.ScanKinds, pattern.shortest);
    for (let place = 0; place < FEW_PLACES; place++) w.setsApart(groups.map(sets => sets[place]));
  });
  return true;
}

/** It takes a while to find out what they begin with, if there are many. */
function scanForMany(w: Writer, pattern: Term, hasStart: boolean, search: Search): boolean {
  const terms: Term[] = [];
  if (search.cost > Cost.Kinds * 3 && pattern.shortest > 0) addKinds(pattern, terms);
  if (terms.length < MANY_KINDS) return false;
  const patience = terms.length * TRIES_FOR_A_KIND;
  const isWorthIt = (w.expected * search.cost) / (ALWAYS * Cost.OfTrying) > patience;
  w.code[At.Patience] = isWorthIt ? UNLIMITED : patience;
  if (isWorthIt) return scanForKinds(w, pattern, terms, hasStart, search.cost);
  scanFor(w, pattern, search.cost, () => {
    const again = w.op(Rx.Tire);
    search.write(w, pattern.shortest, true);
    w.op(Rx.Try, w.here() + 3, again);
  });
  return true;
}

function writeScanFor(w: Writer, set: First, shortest: u32): void {
  w.op(Rx.ScanSet, shortest);
  w.set(set);
  w.code.push(0);
  w.reference(w.isWide ? 0 : writeBytesOf(w, set));
}

function scanFor(w: Writer, pattern: Term, cost: number, write: () => void): void {
  const required = cost > Cost.Set ? new Required(pattern, w.isWide ? 0xffff : 255) : null;
  if (required === null || required.frequency > RARE * 3) return write();
  if ((Cost.Words + required.frequency * Cost.OfTrying) * 3 > cost) return write();
  const r = w.newRegisters();
  w.op(Rx.Set, r, 0);
  const again = w.label();
  w.op(Rx.Require, r, required.least, required.most);
  w.code.push(...required.operands, again + 8);
  const scan = w.label();
  write();
  w.op(Rx.Require, r, required.least, required.most);
  w.code.push(...required.operands, scan);
  w.op(Rx.Try, w.here() + 3, again);
}

/** For a pattern that matches at the start of the subject only. */
export function writeCheck(w: Writer, pattern: Term): void {
  if (pattern.longest < UNLIMITED) return;
  const required = new Required(pattern, w.isWide ? 0xffff : 255);
  if (required.most < UNLIMITED || required.frequency > RARE) return;
  w.op(Rx.RequireNear, required.least);
  w.code.push(...required.operands);
}

function withoutAnchored(t: Term): Term {
  if (t.kind !== Re.Alt) return t;
  const kids = t.kids.filter(kid => !firstAfterStart(kid).isNothing());
  return kids.length === 1 ? kids[0] : t;
}

/** `first` is for the matches that do not begin at the start of the subject. If there is `^`, no others are looked for. */
export function writeScan(w: Writer, whole: Term, first: First, hasStart: boolean): void {
  const pattern = hasStart ? withoutAnchored(whole) : whole;
  const canBeInPair = w.hasPairs && first.hasWide() && new Prefix(pattern, 0xffff, 1).places.at(0)?.hasTrails !== false;
  if (startsLines(pattern)) {
    scanFor(w, pattern, Cost.Lines, () => void w.op(Rx.ScanLine, pattern.shortest));
  } else {
    const search = new Search(pattern, first, w.isWide);
    const isAround = scanAfterRun(w, pattern, search.cost) || (!hasStart && scanFromBehind(w, pattern, search.cost));
    const usually = (): void => search.write(w, pattern.shortest, true);
    const isByParts = isAround || scanForLines(w, pattern, first, search.cost) || scanByKinds(w, pattern, hasStart, search.cost);
    if (!isByParts && !scanForMany(w, pattern, hasStart, search)) scanFor(w, pattern, search.cost, usually);
    const isOfUnits = pattern.kind !== Re.Set || w.isOfUnits(setOf(pattern)!, false);
    if (search.isExact() && isOfUnits && !hasStart && !canBeInPair) w.code[At.Whole] = pattern.shortest;
  }
  w.land(At.Found + 1);
  if (canBeInPair) w.op(Rx.NotInPair);
}
