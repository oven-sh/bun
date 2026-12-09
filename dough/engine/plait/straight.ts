"use dough";
// Matching without the matcher. Each stitch says how far it has got, or less than 0.
import { isInParts, Narrow, offsetOf, unitsOf } from "dough";
import * as E from "../index.ts";
import { K } from "./cases.ts";
import type { Elements } from "./elements.ts";
import { g, Heap, Rep, STAYS } from "./graph.ts";
import { Why } from "./notes.ts";

const MOST_STITCHES = 12;
const MOST_WITH_TESTS = 28;
const MOST_FIRST = 40;
const NEAR = 24;

function stitchesFor(parts: E.Stretch[]): int {
  let count = 0;
  for (const [i, it] of parts.entries()) {
    if (it.mark >= 0) continue;
    if (!it.isUnit() || i === 0 || !parts[i - 1].isUnit()) count++;
    for (const way of it.ways) count += stitchesFor(way) + 1;
  }
  return count;
}

export const fitsInPlace = (it: E.Straight): boolean => stitchesFor(it.parts) <= MOST_STITCHES;

function step(by: Elements, op: K, units: i32, at: i32, x: int, y: int = 0, z: int = 0): i32 {
  const n = by.add(op, Rep.Int, 0, units, at);
  [g.unit[8 * n + 5], g.unit[8 * n + 6], g.unit[8 * n + 7]] = [x, y, z];
  return n;
}

function past(by: Elements, parts: E.Stretch[], units: i32, from: i32, run: K): i32 {
  let at = from;
  for (let i = 0; i < parts.length; i++) {
    const [it, before] = [parts[i], at];
    if (it.isUnit()) {
      let text = String.fromCharCode(it.set.bounds[0]);
      while (text.length < 16 && parts.at(i + 1)?.isUnit() === true) text += String.fromCharCode(parts[++i].set.bounds[0]);
      const op = text.length < 4 ? K.PastHalves : text.length < 8 ? K.PastWords : K.PastEights;
      at = text.length === 1 ? step(by, K.PastUnit, units, at, text.charCodeAt(0)) : step(by, op, units, at, by.sew(text), text.length);
    } else if (it.ways.length > 0) {
      const ends = it.ways.map<i32>(way => past(by, way, units, before, run));
      at = ends.reduce<i32>((most, n) => (most === 0 ? n : by.add(K.Max, Rep.Int, 0, most, n)), 0);
    } else if (it.isAhead) {
      const isEnd = it.set.isEmpty() && it.orEnd;
      at = isEnd ? step(by, K.PastAll, units, at, 0) : step(by, K.Before, units, at, by.sew(it.table()), it.orEnd ? 1 : 0);
    } else if (it.min === it.max && it.max <= 8) {
      for (let left = it.max; left > 0; left -= 2) at = step(by, left === 1 ? K.PastOne : K.PastTwo, units, at, by.sew(it.table()));
    } else at = step(by, it.max > 255 ? run : K.PastSome, units, at, by.sew(it.table()), it.min, it.max & 255);
  }
  return at;
}

export function testInPlace(by: Elements, pattern: E.Pattern, it: E.Straight, text: i32): i32 {
  const units = by.compute(K.FewUnits, Rep.Value, text, 0, Heap.Nothing, Why.Bounds);
  let at = it.begins !== E.Begins.BeforeEnd ? by.constant(0) : by.add(K.SubWrap, Rep.Int, 0, by.lengthOfText(text), by.constant(it.length));
  if (it.begins === E.Begins.Anywhere) at = step(by, K.PastRun, units, at, by.sew(it.tableOfOthers()));
  at = past(by, it.parts, units, at, K.PastRun);
  if (it.endsAtEnd) at = step(by, K.PastAll, units, at, 0);
  g.unit[8 * by.add(K.NotePattern, Rep.None, at) + 5] = by.sew(pattern);
  const found = by.add(K.NoteSubject, Rep.Bool, 0, text, at);
  g.unit[8 * found + 5] = it.begins === E.Begins.AtStart ? 0 : 1;
  return by.range(found, 0, 1);
}

const areInTurn = (it: E.Stretch): boolean =>
  it.ways.length > 0 && (it.areInOrder || it.ways.findIndex(E.canBeEmpty) === it.ways.findLastIndex(E.canBeEmpty));
const needTests = (parts: E.Stretch[]): boolean => parts.some(it => it.mark >= 0 || !it.escapes.isEmpty() || it.ways.some(needTests));
const canBeFollowed = (parts: E.Stretch[]): boolean =>
  parts.every(it => (areInTurn(it) ? it.ways.every(canBeFollowed) : !it.ways.some(needTests)));

/** To go by that text, it is seldom where it could begin next. */
function isFar(pattern: E.Pattern, it: E.Straight, units: Narrow, from: u32, begin: u32): boolean {
  const first = E.firstIn(it.parts);
  let [tried, missed] = [0, 0];
  for (let at = from; tried < 6 && at < units.length; tried++) {
    const [began, most] = [at, Math.min(at + 4 * NEAR, units.length)];
    while (at < most && !first.has(units.unit(at))) at++;
    const end = at === most ? at : pattern.findHere(units, at, Math.min(at + 8 * NEAR, units.length), begin) ? E.registers[1] : -1;
    if (end < 0 || at - began >= NEAR) missed++;
    at = Math.max(end, at + 1) >>> 0;
  }
  return missed * 2 >= tried && missed > 0;
}

export const enum Wants {
  Whether,
  End,
  Groups,
}

export class Matching {
  /** The ways on which nothing has been found */
  lost: i32 = 0;
  won: i32 = 0;
  /** In the text, by register. The matcher knows the others, unless it has not been asked. */
  readonly found: i32[] = [];
  arePlaced = false;
  private units: i32 = 0;
  /** In the units. The first two are not kept, but how far a way has got. */
  private places: Gc<Int32Array> = new Int32Array(2);
  /** What is done in place: all, a look at the unit where it has to begin, or for where it could. See `Outline`. */
  private all: E.Straight | null = null;
  private first = "";
  private others = "";
  private isWhole = false;

  /** `seenAt`: from where it may be going to look. -1: from the start, whatever the flags say */
  constructor(private readonly by: Elements, private readonly text: i32, readonly pattern: E.Pattern | null, seenAt: int, wanted: Wants) {
    const [like, outline] = [g.sample[text], by.has(Why.Bounds) ? null : (pattern?.outline() ?? null)];
    if (pattern === null || outline === null || typeof like !== "string" || isInParts(like)) return;
    const [seen, skipped, isSticky] = [unitsOf(like), offsetOf(like), pattern.has(E.Flag.Sticky)];
    if (!(seen instanceof Narrow) || skipped + like.length !== seen.length) return;
    const [isFromStart, from] = [seenAt < 0, skipped + (seenAt > 0 && seenAt < like.length ? seenAt : 0)];
    const stays = isSticky || (outline.isAnchored && isFromStart);
    const it = wanted === Wants.Groups ? outline.marked : ((stays && wanted === Wants.Whether ? outline.enough : null) ?? outline.exact);
    const fits = it !== null && stitchesFor(it.parts) <= MOST_WITH_TESTS && canBeFollowed(it.parts);
    const isSought = fits && it!.begins === E.Begins.Anywhere;
    if (isSought ? !E.mayBeAtEnd(it!.parts) && !isFar(pattern, it!, seen, from, skipped) : fits && (isSticky || isFromStart)) this.all = it;
    else if (stays) this.first = outline.first;
    else if (seen.length - from <= NEAR && outline.first.split("\u0001").length <= MOST_FIRST) this.others = outline.others;
    if (wanted === Wants.Groups) this.places = new Int32Array(2 * Math.min(pattern.groups, 8));
    this.isWhole = g.isConstant(text) && skipped === 0;
  }

  get isInPlace(): boolean {
    return this.all !== null;
  }

  /** It never has to ask the matcher. */
  get staysInPlace(): boolean {
    return this.all !== null && this.all.begins !== E.Begins.Anywhere;
  }

  get pays(): boolean {
    return this.all !== null || this.first !== "" || this.others !== "";
  }

  unless(test: K, a: i32, b: i32 = 0): void {
    const by = this.by;
    by.asks(test, a, b);
    const from = by.branch();
    by.follow(from, 0);
    this.lost = by.give(by.nothing, this.lost);
    by.follow(from, 1);
    by.learn(K.JLt + ((test - K.JLt) ^ 1), a, b);
  }

  private waysAt(at: i32, table: string): i32 {
    return this.by.range(step(this.by, K.WaysAt, this.units, at, this.by.sew(table)), 0, 255);
  }

  private further(at: i32, by: int): i32 {
    return by === 0 ? at : this.by.add(K.AddWrap, Rep.Int, 0, at, this.by.constant(by));
  }

  private endOfRun(it: E.Stretch, at: i32): i32 {
    const stops = it.table().split("\u0000"), [one, other] = [stops[0].length, stops[0].length + 1 + (stops.at(1)?.length ?? 0)];
    if (it.isRun() && stops.length === 1) return this.by.compute(K.Max, Rep.Int, at, this.by.compute(K.CountOfUnits, Rep.Int, this.units));
    if (it.isRun() && stops.length <= 3) return step(this.by, K.UntilEither, this.units, at, one, stops.length === 3 ? other : one, NEAR);
    const op = it.isRun() ? K.EndOfRun : it.max > 255 ? K.EndOfEscaped : K.EndOfSome;
    return step(this.by, op, this.units, at, this.by.sew(it.table()), it.max & 255);
  }

  /** Where a part ends that has a width is known ahead of whether it is there, which is asked for several at once. */
  private along(parts: E.Stretch[], from: i32): i32 {
    const [by, zero] = [this.by, this.by.constant(0)];
    let [base, width, at, doubt, isFirst] = [from, 0, from, 0, true];
    const settle = (): void => {
      if (doubt !== 0) this.unless(K.JLt, doubt, zero);
      doubt = 0;
    };
    for (let [i, to] = [0, 1]; i < parts.length; i = to++) {
      const it = parts[i];
      if (it.mark >= 0) {
        this.places[it.mark] = at;
        continue;
      }
      while (it.isUnit() && to < parts.length && to < i + 16 && parts[to].isUnit()) to++;
      const hasWidth = it.ways.length === 0 && it.min === it.max && it.max <= 8;
      if (!hasWidth) settle();
      for (let left = hasWidth ? it.max : 0; left > 0; left -= 2) {
        const table = to > i + 1 || it.isUnit() || it.isAhead ? 0 : by.sew(it.table());
        const op = left === 1 ? K.PastOne : K.PastTwo;
        const end = table === 0 ? past(by, parts.slice(i, to), this.units, at, K.PastAnyRun) : step(by, op, this.units, at, table);
        doubt = doubt === 0 ? end : by.add(K.Or, Rep.Int, 0, doubt, end);
        if (isFirst) settle();
        isFirst = false;
        width += it.isAhead ? 0 : table === 0 ? to - i : Math.min(left, 2);
        at = this.further(base, width);
      }
      if (hasWidth) continue;
      const isRun = it.ways.length === 0 && it.min <= 1;
      if (areInTurn(it)) base = this.among(it, at);
      else if (isRun) base = this.endOfRun(it, at);
      else base = past(by, parts.slice(i, to), this.units, at, K.PastAnyRun);
      if (it.min > 0 && !areInTurn(it)) this.unless(isRun ? K.JEq : K.JLt, base, isRun ? at : zero);
      [at, width, isFirst] = [base, 0, isFirst && it.min === 0];
    }
    settle();
    return at;
  }

  private among(it: E.Stretch, from: i32): i32 {
    const [by, empty] = [this.by, it.ways.findIndex(E.canBeEmpty)];
    const order = it.ways.map<int>((_, k) => k).filter(k => (it.areInOrder && empty >= 0 ? k < empty : k !== empty));
    const which = order.length < 3 ? 0 : this.waysAt(from, it.table());
    if (empty >= 0) order.push(empty);
    if (which !== 0 && it.ways.length <= 8 && !it.ways.some(E.mayBeAtEnd)) this.unless(K.JNought, which);
    const [before, lost] = [this.places.slice(), this.lost];
    let ends = 0;
    for (const [k, place] of order.entries()) {
      const way = it.ways[place], isAsked = which !== 0 && place < 8 && !E.mayBeAtEnd(way);
      const isOne = way.length === 1 && way[0].max === 1 && way[0].ways.length === 0 && !way[0].isAhead;
      this.lost = k === order.length - 1 ? lost : 0;
      this.places.set(before);
      if (isAsked) this.unless(K.JNotAnd, which, by.constant(1 << place));
      this.places[0] = isAsked && isOne ? this.further(from, 1) : this.along(way, from);
      ends = by.go(this.places, ends);
      if (k < order.length - 1) by.take(this.lost);
    }
    by.arrive(ends, this.places, -1);
    return this.places[0];
  }

  private lastStart(): i32 {
    const n = this.by.range(this.by.add(K.LastStart, Rep.Int), 0, E.MAX_STRING_LENGTH);
    g.heap[n] = STAYS;
    return n;
  }

  private isFoundAt(end: i32): i32 {
    this.unless(K.JLt, this.by.range(end, -1, E.MAX_STRING_LENGTH), this.by.constant(0));
    return end;
  }

  private byMatcher(begin: i32): i32 {
    const end = this.by.mayThrow(this.by.add(K.SeekFrom, Rep.Int, 0, this.text, begin));
    g.unit[8 * end + 5] = this.by.sew(this.pattern);
    return this.isFoundAt(end);
  }

  /** By whatever pattern it has, which sees to `lastIndex` */
  findBy(re: i32): void {
    const end = this.isFoundAt(this.by.mayThrow(this.by.add(K.Seek, Rep.Int, 0, re, this.text)));
    this.found.push(this.lastStart(), end);
  }

  find(begin: i32): void {
    const { by, text, all } = this;
    if (!this.pays) return this.findFar(begin);
    this.units = by.compute(K.UnitsToEnd, Rep.Value, text, 0, Heap.Nothing, Why.Bounds);
    const count = by.range(by.compute(K.CountOfUnits, Rep.Int, this.units), 0, E.MAX_STRING_LENGTH), zero = by.constant(0);
    const offset = this.isWhole ? zero : by.range(by.compute(K.SubWrap, Rep.Int, count, by.lengthOfText(text)), 0, E.MAX_STRING_LENGTH);
    const less = (at: i32, by: i32): i32 => (by === zero ? at : this.by.compute(K.SubWrap, Rep.Int, at, by));
    let from = offset === zero ? begin : begin === zero ? offset : by.compute(K.AddWrap, Rep.Int, offset, begin);
    if (this.first !== "") return this.unless(K.JNought, this.waysAt(from, this.first)), this.findFar(begin);
    if (all === null) {
      from = step(by, K.EndIfNear, this.units, from, by.sew(this.others), NEAR);
      return this.unless(K.JGe, from, count), this.findFar(less(from, offset));
    }
    const parts = all.parts, none = by.constant(-1), isFromEnd = all.begins === E.Begins.BeforeLastRun;
    const last = isFromEnd ? parts.findLastIndex(it => it.mark < 0) : parts.length;
    if (all.begins === E.Begins.Anywhere) {
      from = step(by, K.EndOfSome, this.units, from, by.sew(all.tableOfOthers()), NEAR);
      this.unless(K.JGe, from, count);
    } else if (isFromEnd || all.begins === E.Begins.BeforeEnd) {
      const back = isFromEnd ? step(by, K.BackOverRun, this.units, offset, by.sew(parts[last].table())) : count;
      if (isFromEnd && parts[last].min > 0) this.unless(K.JGe, back, count);
      from = less(back, by.constant(all.length));
      if (all.length > 0) this.unless(K.JLt, from, offset);
    } else if (begin !== zero && E.canBeEmpty(parts)) this.unless(K.JGt, begin, by.lengthOfText(text));
    const [lost, start] = [this.lost, all.begins === E.Begins.AtStart || all.begins === E.Begins.AsTold ? begin : less(from, offset)];
    if (all.begins === E.Begins.Anywhere) this.lost = 0;
    this.places.fill(none);
    const reached = this.along(parts.slice(0, last), from), end = isFromEnd ? count : reached;
    for (const it of parts.slice(last + 1)) this.places[it.mark] = count;
    if (all.endsAtEnd && !isFromEnd) this.unless(K.JNe, end, count);
    g.unit[8 * by.add(K.NoteMatch, Rep.None, text, start) + 5] = by.sew(this.pattern);
    this.arePlaced = true;
    this.found.push(start, all.endsAtEnd || all.begins === E.Begins.BeforeEnd ? by.lengthOfText(text) : less(end, offset));
    for (const at of this.places.subarray(2)) this.found.push(at === none ? at : less(at, offset));
    if (all.begins === E.Begins.Anywhere) this.orFurtherOn(start, lost);
  }

  /** What is not where it could begin first is left to the matcher. */
  private orFurtherOn(start: i32, lost: i32): void {
    const { by, places, found } = this;
    places.set(found);
    const near = by.go(places, 0);
    by.take(this.lost);
    this.lost = lost;
    places[1] = this.byMatcher(start);
    places[0] = this.lastStart();
    for (let r = 2; r < places.length; r++) g.heap[(places[r] = step(by, K.Place, places[0], 0, r))] = STAYS;
    by.arrive(by.go(places, near), places, -1);
    for (let r = 0; r < places.length; r++) found[r] = places[r];
  }

  private findFar(begin: i32): void {
    const end = this.byMatcher(begin);
    this.found.push(this.pattern!.has(E.Flag.Sticky) && !this.pattern!.isUnicode() ? begin : this.lastStart(), end);
  }
}
