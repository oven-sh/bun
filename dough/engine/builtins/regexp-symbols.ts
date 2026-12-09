"use dough";
import { EMPTY, ifNarrowOnce, makeRoom, Narrow, offsetOf, simd256, TextBuilder, textWith, unitsOf, withSpansReplaced } from "dough";
import type { Cpu } from "dough";
import * as E from "../index.ts";
import { Flag, JSArray, JSObject, method, NativeIterator, Pattern, realm, RegExpObject, registers } from "../index.ts";
import { MOST_NOTED, MOST_SPANS, noted, Outcome, spans, toLength, toStr, UNSET } from "../index.ts";
import type { JS, Units } from "../index.ts";
import { advance, builtinExec, capture, isKnown, isPristine, matchFirst, matchKnown, namedGroups, regExpExec } from "./regexp-exec.ts";
import { remember, seek, seekInAny, setLastIndex } from "./regexp-exec.ts";

function thisObject(self: JS, name: string): JSObject {
  return self instanceof JSObject ? self : E.throwType("RegExp.prototype.@@" + name + " requires that |this| be an Object");
}

function saysUnicode(flags: string): boolean {
  return flags.includes("u") || flags.includes("v");
}

/** After a global expression has matched, and `matched` is what. */
function stepOverEmpty(re: JSObject, s: string, matched: string, isUnicode: boolean): void {
  if (matched !== "") return;
  const index = toLength(re.getProp("lastIndex"));
  setLastIndex(re, index < s.length ? advance(s, index, isUnicode) : Number(index) + 1);
}

/** Calls `visit` for the match in `registers` and those after it, with where they begin and end in `units`. Gives where the last begins. */
function eachMatch<S extends Units>(pattern: Pattern, s: string, units: S, begin: u32, visit: (start: u32, after: u32) => void): u32 {
  "use inline";
  const end = begin + s.length;
  for (;;) {
    const start = registers[0];
    const from = pattern.next(units, end, begin);
    visit(start, registers[1]);
    if (from > end || !pattern.find(units, from, end, begin)) return start;
  }
}

/** How many places of `spans` a match takes. */
function stepOf(pattern: Pattern): Int<2, 16> {
  "use inline";
  return pattern.groups * 2 <= MOST_NOTED ? Math.min(pattern.groups * 2, MOST_NOTED) : 2;
}

/**
 * Notes the match that `isFound` in `registers` and those after it, or else all. Gives how much of `spans` that takes. Beyond
 * `MOST_SPANS`, another is in `registers`.
 */
function noteMatches<S extends Units>(pattern: Pattern, units: S, begin: u32, end: u32, isFound: boolean): u32 {
  const texts = !isFound && units instanceof Narrow ? pattern.noteIfText(units, begin, end) : UNSET;
  if (texts <= MOST_SPANS) return texts;
  const step = stepOf(pattern);
  let count: u32 = 0;
  for (let isLeft = isFound; count < MOST_SPANS; ) {
    for (let r = 0; r < step; r++) spans[count + r] = registers[r];
    if (isLeft) count += step;
    const from = isLeft ? pattern.next(units, end, begin) : begin;
    if (from > end) return Math.min(count, MOST_SPANS);
    noted.count = count;
    isLeft = pattern.find(units, from, end, begin);
    count = noted.count;
    noted.count = UNSET;
    if (!isLeft) return Math.min(count, MOST_SPANS);
  }
  return MOST_SPANS + 1;
}

/** Calls `visit`, which does not run a script, with how much of `spans` is used. */
function inBatches<S extends Units>(pattern: Pattern, s: string, units: S, begin: u32, isFound: boolean, visit: (count: Int<2, 4096>) => void): void {
  "use inline";
  for (let isLeft = isFound, count: u32 = UNSET; count > MOST_SPANS; isLeft = true) {
    count = noteMatches(pattern, units, begin, begin + s.length, isLeft);
    if (count >= 2) visit(Math.min(count, MOST_SPANS));
  }
}

function looksEverywhere(pattern: Pattern): boolean {
  "use inline";
  return (pattern.flags & (Flag.Global | Flag.Sticky)) === Flag.Global;
}

/** `all` is told how much of `spans` the matches take, or else `otherwise` whether the first one is in `registers`. */
function atOnce<R>(pattern: Pattern, s: string, all: (units: Narrow, begin: u32, count: u32) => R, otherwise: (isFound: boolean) => R): R {
  "use inline";
  return ifNarrowOnce<R>(
    s,
    (units, begin) => {
      const texts = pattern.noteIfText(units, begin, begin + s.length);
      if (texts <= MOST_SPANS) return all(units, begin, texts);
      if (isKnown(pattern) && pattern.text !== 0) return otherwise(false);
      noted.count = 0;
      const outcome = pattern.tryToFind(units, begin, begin + s.length, begin);
      const count = noted.count;
      noted.count = UNSET;
      return outcome === Outcome.Lost ? all(units, begin, count) : otherwise(outcome === Outcome.Matched && count === 0);
    },
    () => otherwise(false),
  );
}

function rememberLast(pattern: Pattern, s: string, count: Int<2, 4096>): void {
  const step = stepOf(pattern);
  remember(pattern, s, spans[count < MOST_SPANS ? count - step : count - 1 - ((count - 1) % step)] - offsetOf(s));
}

function pushMatches(d: Cpu<256>, into: (JS | Empty)[], units: Narrow, count: Int<2, 4096>, step: Int<2, 16>): void {
  for (let i = 0; i < count; i += step) into.push(textWith(d, units, spans[i], spans[i + 1]));
}

function addNoted<S extends Units>(all: JSArray, pattern: Pattern, s: string, units: S, count: Int<2, 4096>): JSArray {
  "use noinline";
  const step = stepOf(pattern);
  const d = simd256();
  rememberLast(pattern, s, count);
  E.checkRoom(all.elems.length + count);
  makeRoom(all.elems, Math.trunc(count / step));
  if (d !== null && units instanceof Narrow) pushMatches(d, all.elems, units, count, step);
  else for (let i = 0; i < count; i += step) all.elems.push(units.text(spans[i], spans[i + 1]));
  return all;
}

function allMatches(pattern: Pattern, s: string, isFound: boolean): JS {
  "use noinline";
  if (!isFound && seekInAny(pattern, s, 0) < 0) return null;
  const units = unitsOf(s);
  const all = E.newArray([]);
  if (units instanceof Narrow) inBatches(pattern, s, units, offsetOf(s), true, count => void addNoted(all, pattern, s, units, count));
  else inBatches(pattern, s, units, offsetOf(s), true, count => void addNoted(all, pattern, s, units, count));
  return all;
}

function allNoted(pattern: Pattern, s: string, units: Narrow, count: u32): JS {
  "use noinline";
  return addNoted(E.newArray([]), pattern, s, units, Math.max(Math.min(count, MOST_SPANS), 2));
}

export function matchPlainly(re: RegExpObject, s: string): JS {
  "use open";
  "use hot";
  const pattern = re.pattern;
  if (looksEverywhere(pattern)) {
    re.slots[0] = 0;
    return atOnce(
      pattern,
      s,
      (units: Narrow, begin: u32, count: u32): JS => (count === 0 ? null : allNoted(pattern, s, units, count)),
      (isFound: boolean): JS => allMatches(pattern, s, isFound),
    );
  }
  if (!pattern.has(Flag.Global)) return builtinExec(re, s);
  return matchFirst(re, s) ? allMatches(pattern, s, true) : null;
}

function match(self: JS, text: JS): JS {
  const re = thisObject(self, "match");
  const s = toStr(text);
  if (re instanceof RegExpObject && isPristine(re)) return matchPlainly(re, s);
  const all: (JS | Empty)[] = [];
  const flags = toStr(re.getProp("flags"));
  if (!flags.includes("g")) return regExpExec(re, s);
  setLastIndex(re, 0);
  for (let result = regExpExec(re, s); result !== null; result = regExpExec(re, s)) {
    const matched = toStr(result.getProp(0));
    E.checkRoom(all.length + 1);
    all.push(matched);
    stepOverEmpty(re, s, matched, saysUnicode(flags));
  }
  return all.length === 0 ? null : E.newArray(all);
}

class RegExpStringIterator extends NativeIterator {
  private isDone = false;

  constructor(
    private readonly re: JSObject,
    private readonly s: string,
    private readonly isGlobal: boolean,
    private readonly isUnicode: boolean,
  ) {
    "use open";
    super(E.Steps.RegExpString);
  }

  private stepSlowly(): JS | Empty {
    "use noinline";
    const result = regExpExec(this.re, this.s);
    this.isDone = result === null || !this.isGlobal;
    if (result === null) return EMPTY;
    if (this.isGlobal) stepOverEmpty(this.re, this.s, toStr(result.getProp(0)), this.isUnicode);
    return result;
  }

  step(): JS | Empty {
    "use open";
    const re = this.re;
    if (this.isDone) return EMPTY;
    if (!this.isGlobal || !(re instanceof RegExpObject) || !isPristine(re) || !re.pattern.has(Flag.Global)) {
      E.noteUnusual();
      return this.stepSlowly();
    }
    const result = builtinExec(re, this.s);
    this.isDone = result === null;
    if (result === null) return EMPTY;
    if (registers[0] === registers[1]) re.slots[0] = advance(this.s, re.slots[0] as i32, this.isUnicode);
    return result;
  }
}

/** `re` is pristine, and makes its like. */
export function matchAllPlainly(re: RegExpObject, s: string): JS {
  "use inline";
  const copy = new RegExpObject(re.shape, 1, re.pattern, realm);
  copy.slots[0] = Math.max(re.slots[0] as i32, 0);
  return new RegExpStringIterator(copy, s, re.pattern.has(Flag.Global), re.pattern.isUnicode());
}

function matchAll(self: JS, text: JS): JS {
  const re = thisObject(self, "matchAll");
  const s = toStr(text);
  if (re instanceof RegExpObject && isPristine(re) && realm.regexpSpecies.areIntact()) return matchAllPlainly(re, s);
  const c = E.speciesConstructor(re, realm.intrinsic("RegExp"));
  const flags = toStr(re.getProp("flags"));
  const matcher = E.construct(c, [re, flags]);
  setLastIndex(matcher, toLength(re.getProp("lastIndex")));
  return new RegExpStringIterator(matcher, s, flags.includes("g"), saysUnicode(flags));
}

// ── replace ──

const enum Piece {
  Text = -1,
  Before = -2,
  After = -3,
}

/** A replacement that has been taken apart, for the matches of a pattern. */
class Template {
  /** A `Piece` or the number of a group. */
  readonly pieces: i32[] = [];
  readonly texts: string[] = [];

  constructor(
    readonly source: string,
    readonly pattern: Pattern,
  ) {
    let done = 0;
    for (let mark = source.indexOf("$"); mark >= 0 && mark + 1 < source.length; mark = source.indexOf("$", Math.max(done, mark + 1))) {
      const before = source.slice(done, mark);
      const end = this.reference(mark, before);
      if (end > 0) done = end;
    }
    this.add(source.slice(done), Piece.Text);
  }

  private add(before: string, piece: i32): void {
    if (before !== "") {
      this.pieces.push(Piece.Text);
      this.texts.push(before);
    }
    if (piece !== Piece.Text) this.pieces.push(piece);
  }

  private digitAt(i: int): int {
    const d = i < this.source.length ? this.source.charCodeAt(i) - 48 : -1;
    return d <= 9 ? d : -1;
  }

  /** Where it ends, or 0 if there is none. */
  private reference(mark: int, before: string): int {
    const c = this.source.charCodeAt(mark + 1);
    if (c === 36 || c === 38 || c === 96 || c === 39) {
      this.add(c === 36 ? before + "$" : before, c === 36 ? Piece.Text : c === 38 ? 0 : c === 96 ? Piece.Before : Piece.After);
      return mark + 2;
    }
    if (c === 60) {
      const end = this.source.indexOf(">", mark) + 1;
      if (this.pattern.names.length === 0 || end === 0) return 0;
      const name = E.keyOfString(this.source.slice(mark + 2, end - 1));
      this.add(before, Piece.Text);
      for (let i = 1; i < this.pattern.groups && name !== ""; i++) if (this.pattern.names[i] === name) this.pieces.push(i);
      return end;
    }
    const first = this.digitAt(mark + 1);
    const second = this.digitAt(mark + 2);
    const hasTwo = first >= 0 && second >= 0 && first * 10 + second < this.pattern.groups;
    const group = hasTwo ? first * 10 + second : first;
    if (group < 1 || group >= this.pattern.groups) return 0;
    this.add(before, group);
    return mark + (hasTwo ? 3 : 2);
  }

  addTo<S extends Units>(out: TextBuilder, units: S, begin: u32, end: u32): void {
    let text = 0;
    for (const piece of this.pieces) {
      if (piece === Piece.Text) out.add(this.texts[text++]);
      else if (piece === Piece.Before) out.addUnits(units, begin, registers[0]);
      else if (piece === Piece.After) out.addUnits(units, registers[1], end);
      else if (registers[piece * 2] !== UNSET) out.addUnits(units, registers[piece * 2], registers[piece * 2 + 1]);
    }
  }
}

let lastTemplate: Template | null = null;

/** Null if it is nothing but text. */
function templateFor(source: string, pattern: Pattern): Template | null {
  if (!source.includes("$")) return null;
  const last = lastTemplate;
  if (last !== null && last.pattern === pattern && last.source === source) return last;
  return (lastTemplate = new Template(source, pattern));
}

/** What is left if that is in one piece. */
function onlyPiece<S extends Units>(units: S, begin: u32, end: u32, count: Int<2, 4096>, step: Int<2, 16>): string | null {
  "use inline";
  const hasFirst = spans[0] === begin;
  const hasLast = spans[(count - step + 1) & 4095] === end;
  if (count === step) return hasFirst ? units.text(spans[1], end) : hasLast ? units.text(begin, spans[0]) : null;
  return count === step * 2 && hasFirst && hasLast ? units.text(spans[1], spans[step]) : null;
}

function addReplaced<S extends Units>(out: TextBuilder, units: S, from: u32, count: Int<2, 4096>, step: Int<2, 16>, by: string): u32 {
  let done = from;
  for (let i = 0; i < count; i += step) {
    out.addUnits(units, done, spans[i]);
    out.add(by);
    done = spans[i + 1];
  }
  return done;
}

function replaceMany<S extends Units>(pattern: Pattern, s: string, units: S, by: string, first: Int<2, 4096>, isAll: boolean): string {
  const begin = offsetOf(s);
  const out = new TextBuilder();
  let done = addReplaced(out, units, begin, first, stepOf(pattern), by);
  if (!isAll) {
    inBatches(pattern, s, units, begin, true, count => {
      rememberLast(pattern, s, count);
      done = addReplaced(out, units, done, count, stepOf(pattern), by);
    });
  }
  out.addUnits(units, done, begin + s.length);
  return out.finish();
}

function replaceNoted<S extends Units>(pattern: Pattern, s: string, units: S, begin: u32, count: u32, by: string): string {
  "use noinline";
  const end = begin + s.length;
  const step = stepOf(pattern);
  const used = Math.max(Math.min(count, MOST_SPANS), 2);
  if (used < MOST_SPANS) remember(pattern, s, spans[used - step] - begin);
  else rememberLast(pattern, s, used);
  const piece = by.length === 0 ? onlyPiece(units, begin, end, used, step) : null;
  if (piece !== null) return piece;
  return (units instanceof Narrow ? withSpansReplaced(units, begin, end, spans, used, step, by) : null) ?? replaceMany(pattern, s, units, by, used, true);
}

function replaceAllByText<S extends Units>(pattern: Pattern, s: string, units: S, by: string): string {
  const begin = offsetOf(s);
  const count = noteMatches(pattern, units, begin, begin + s.length, true);
  return count > MOST_SPANS ? replaceMany(pattern, s, units, by, MOST_SPANS, false) : replaceNoted(pattern, s, units, begin, count, by);
}

function replaceAll<S extends Units>(pattern: Pattern, s: string, units: S, template: Template): string {
  const begin = offsetOf(s);
  const end = begin + s.length;
  const out = new TextBuilder();
  let done = begin;
  const last = eachMatch(pattern, s, units, begin, (start, after) => {
    out.addUnits(units, done, start);
    template.addTo(out, units, begin, end);
    done = after;
  });
  remember(pattern, s, last - begin);
  out.addUnits(units, done, end);
  return out.finish();
}

/** The match is in `registers`. */
function replaceOne<S extends Units>(pattern: Pattern, s: string, units: S, by: string): string {
  const begin = offsetOf(s);
  const end = begin + s.length;
  const start = registers[0];
  const after = registers[1];
  if (by === "" && start === begin) return units.text(after, end);
  if (by === "" && after === end) return units.text(begin, start);
  const template = by.length > 1 ? templateFor(by, pattern) : null;
  const quick = template === null && units instanceof Narrow ? withSpansReplaced(units, begin, end, registers, 2, 2, by) : null;
  if (quick !== null) return quick;
  const out = new TextBuilder();
  out.addUnits(units, begin, start);
  if (template === null) out.add(by);
  else template.addTo(out, units, begin, end);
  out.addUnits(units, after, end);
  return out.finish();
}

function replaceByText<S extends Units>(pattern: Pattern, s: string, units: S, by: string): string {
  "use inline";
  if (!pattern.has(Flag.Global)) return replaceOne(pattern, s, units, by);
  const template = by.length > 1 ? templateFor(by, pattern) : null;
  return template === null ? replaceAllByText(pattern, s, units, by) : replaceAll(pattern, s, units, template);
}

function callFor<S extends Units>(by: JSObject, pattern: Pattern, s: string, units: S, position: u32): JS {
  if (pattern.groups === 1) return E.call3(by, undefined, capture(units, 0), position, s);
  if (pattern.groups === 2 && pattern.names.length === 0) return E.call4(by, undefined, capture(units, 0), capture(units, 1), position, s);
  const values: JS[] = [];
  for (let i = 0; i < pattern.groups; i++) values.push(capture(units, i));
  const groups =
    pattern.names.length === 0
      ? undefined
      : namedGroups(
          pattern,
          values.map<JS | Empty>(v => v),
        );
  values.push(position, s);
  if (groups !== undefined) values.push(groups);
  return E.callWith(by, undefined, values);
}

/** All matches count as found before the first call. */
let looksAhead = false;

function replaceByCalls<S extends Units>(pattern: Pattern, s: string, units: S, by: JSObject): string {
  const begin = offsetOf(s);
  const out = new TextBuilder();
  const isAhead = pattern.has(Flag.Global) && (looksAhead || (s.length >= 4096 && by instanceof E.Closure && pattern.names.length === 0));
  let done = begin;
  looksAhead = false;
  if (isAhead) remember(pattern, s, (registers[0] - begin + E.TO_THE_LAST) >>> 0);
  const replace = (start: u32, after: u32): void => {
    if (!isAhead) remember(pattern, s, start - begin);
    out.addUnits(units, done, start);
    out.add(toStr(callFor(by, pattern, s, units, start - begin)));
    done = after;
  };
  if (pattern.has(Flag.Global)) eachMatch(pattern, s, units, begin, replace);
  else replace(registers[0], registers[1]);
  out.addUnits(units, done, begin + s.length);
  return out.finish();
}

function replaceMatches(pattern: Pattern, s: string, by: JSObject | string): string {
  "use noinline";
  const units = unitsOf(s);
  if (typeof by === "string") return units instanceof Narrow ? replaceByText(pattern, s, units, by) : replaceByText(pattern, s, units, by);
  return units instanceof Narrow ? replaceByCalls(pattern, s, units, by) : replaceByCalls(pattern, s, units, by);
}

function replaceAfterAll(pattern: Pattern, s: string, by: string, isFound: boolean): string {
  "use noinline";
  return isFound || seekInAny(pattern, s, 0) >= 0 ? replaceMatches(pattern, s, by) : s;
}

function replaceFirst(re: RegExpObject, s: string, by: JSObject | string): string {
  "use noinline";
  return matchFirst(re, s) ? replaceMatches(re.pattern, s, by) : s;
}

function isPlainText(by: string): boolean {
  "use noinline";
  "use repeatable";
  return !by.includes("$");
}

export function replacePlainly(re: RegExpObject, s: string, by: JSObject | string): string {
  "use open";
  "use hot";
  const pattern = re.pattern;
  if (looksEverywhere(pattern) && typeof by === "string" && (by.length < 2 || isPlainText(by))) {
    re.slots[0] = 0;
    return atOnce(
      pattern,
      s,
      (units: Narrow, begin: u32, count: u32): string => (count === 0 ? s : replaceNoted(pattern, s, units, begin, count, by)),
      (isFound: boolean): string => replaceAfterAll(pattern, s, by, isFound),
    );
  }
  if (!isKnown(pattern) || pattern.has(Flag.Global)) return matchFirst(re, s) ? replaceMatches(pattern, s, by) : s;
  return matchKnown<string>(re, s, (units: Units): string => replaceMatches(pattern, s, by), s, (): string => replaceFirst(re, s, by));
}

function replacementFor(result: JSObject, s: string, matched: string, position: int, count: int, by: JSObject | string): string {
  const captures: JS[] = [];
  for (let n = 1; n <= count; n++) {
    const value = E.getIndex(result, n);
    captures.push(value === undefined ? value : toStr(value));
    E.checkRoom(n);
  }
  const groups = result.getProp("groups");
  if (typeof by === "string") {
    return E.getSubstitution(matched, s, position, captures, groups === undefined ? groups : E.toObject(groups), by);
  }
  captures.unshift(matched);
  captures.push(position, s);
  if (groups !== undefined) captures.push(groups);
  return toStr(E.callWith(by, undefined, captures));
}

function replaceAhead(re: RegExpObject, s: string, by: JSObject): string {
  if (!matchFirst(re, s)) return s;
  looksAhead = true;
  return replaceMatches(re.pattern, s, by);
}

export function replace(self: JS, text: JS, replacement: JS): JS {
  const re = thisObject(self, "replace");
  const s = toStr(text);
  const by = E.isCallable(replacement) ? replacement : toStr(replacement);
  if (re instanceof RegExpObject && isPristine(re)) return typeof by === "string" ? replacePlainly(re, s, by) : replaceAhead(re, s, by);
  const flags = toStr(re.getProp("flags"));
  const isGlobal = flags.includes("g");
  if (isGlobal) setLastIndex(re, 0);
  const results: JSObject[] = [];
  for (let result = regExpExec(re, s); result !== null; result = regExpExec(re, s)) {
    E.checkRoom(results.length + 1);
    results.push(result);
    if (!isGlobal) break;
    stepOverEmpty(re, s, toStr(result.getProp(0)), saysUnicode(flags));
  }
  const out = new TextBuilder();
  let done = 0;
  for (const result of results) {
    const count = E.lengthOf(result) - 1;
    const matched = toStr(result.getProp(0));
    const position = Math.max(Math.min(E.toInteger(result.getProp("index")), s.length), 0) as int;
    const made = replacementFor(result, s, matched, position, count, by);
    if (position < done) continue;
    out.addPart(s, done, position);
    out.add(made);
    done = position + matched.length;
  }
  if (done < s.length) out.addPart(s, done, s.length);
  return out.finish();
}

// ── search and split ──

export function searchPlainly(pattern: Pattern, s: string): JS {
  "use open";
  "use hot";
  return seek(pattern, s, 0) < 0 ? -1 : realm.regexp.lastStart;
}

function search(self: JS, text: JS): JS {
  const re = thisObject(self, "search");
  const s = toStr(text);
  if (re instanceof RegExpObject && isPristine(re)) return searchPlainly(re.pattern, s);
  const before = re.getProp("lastIndex");
  if (!E.sameValue(before, 0)) setLastIndex(re, 0);
  const result = regExpExec(re, s);
  if (!E.sameValue(re.getProp("lastIndex"), before)) setLastIndex(re, before);
  return result === null ? -1 : result.getProp("index");
}

function textAt<S extends Units>(units: S, from: u32, to: u32): JS {
  "use inline";
  return from === UNSET ? undefined : units.text(from, to);
}

function splitIn<S extends Units>(pattern: Pattern, s: string, units: S, most: u32): JS {
  "use inline";
  const begin = offsetOf(s);
  const end = begin + s.length;
  const parts = E.newArray([]);
  if (most === 0) return parts;
  if (s.length === 0 && pattern.find(units, begin, end, begin)) return parts;
  let done = begin;
  let last = UNSET;
  const cut = (found: Uint32Array, at: int): void => {
    if (found[at] >= end) return;
    last = found[at];
    if (found[at + 1] === done) return;
    E.checkRoom(parts.elems.length + pattern.groups);
    parts.elems.push(units.text(done, found[at]));
    done = found[at + 1];
    for (let i = 1; i < pattern.groups && parts.elems.length < most; i++) parts.elems.push(textAt(units, found[at + i * 2], found[at + i * 2 + 1]));
  };
  const step = stepOf(pattern);
  if (most === 4294967295 && pattern.groups * 2 === step) {
    inBatches(pattern, s, units, begin, false, count => {
      for (let i = 0; i < count; i += step) cut(spans, i);
    });
  } else {
    for (let isLeft = pattern.find(units, begin, end, begin); isLeft && parts.elems.length < most; ) {
      const from = pattern.next(units, end, begin);
      cut(registers, 0);
      isLeft = from < end && pattern.find(units, from, end, begin);
    }
  }
  if (last !== UNSET) remember(pattern, s, last - begin);
  if (parts.elems.length < most) parts.elems.push(done === begin ? s : units.text(done, end));
  return parts;
}

export function splitPlainly(pattern: Pattern, s: string, most: u32): JS {
  "use noinline";
  const units = unitsOf(s);
  return units instanceof Narrow ? splitIn(pattern.searching(), s, units, most) : splitIn(pattern.searching(), s, units, most);
}

function isHarmless(limit: JS): boolean {
  return limit === undefined || typeof limit === "number";
}

export function split(self: JS, text: JS, limit: JS): JS {
  const re = thisObject(self, "split");
  const s = toStr(text);
  if (isHarmless(limit) && re instanceof RegExpObject && isPristine(re) && realm.regexpSpecies.areIntact()) {
    return splitPlainly(re.pattern, s, limit === undefined ? 4294967295 : E.toUint32(limit));
  }
  const c = E.speciesConstructor(re, realm.intrinsic("RegExp"));
  const flags = toStr(re.getProp("flags"));
  const isUnicode = saysUnicode(flags);
  const splitter = E.construct(c, [re, flags.includes("y") ? flags : flags + "y"]);
  const parts: (JS | Empty)[] = [];
  const most = limit === undefined ? 4294967295 : E.toUint32(limit);
  if (most === 0) return E.newArray(parts);
  if (s === "") return E.newArray(regExpExec(splitter, s) !== null ? parts : [s]);
  let done = 0;
  for (let at = 0; at < s.length;) {
    setLastIndex(splitter, at);
    const result = regExpExec(splitter, s);
    const end = result === null ? done : Math.min(toLength(splitter.getProp("lastIndex")), s.length);
    if (result === null || end === done) {
      at = advance(s, at, isUnicode);
      continue;
    }
    E.checkRoom(parts.length + 1);
    parts.push(s.substring(done, at));
    if (parts.length === most) return E.newArray(parts);
    done = end;
    const count = E.lengthOf(result) - 1;
    for (let i = 1; i <= count; i++) {
      parts.push(E.getIndex(result, i));
      if (parts.length === most) return E.newArray(parts);
      E.checkRoom(parts.length + 1);
    }
    at = done;
  }
  parts.push(s.slice(done));
  return E.newArray(parts);
}

export function installRegExpSymbols(proto: JSObject): void {
  method(proto, E.symMatch, 1, (self, args) => match(self, args.at(0)));
  method(proto, E.symMatchAll, 1, (self, args) => matchAll(self, args.at(0)));
  method(proto, E.symReplace, 2, (self, args) => replace(self, args.at(0), args.at(1)));
  method(proto, E.symSearch, 1, (self, args) => search(self, args.at(0)));
  method(proto, E.symSplit, 2, (self, args) => split(self, args.at(0), args.at(1)));
  E.installSteps(E.Steps.RegExpString, E.newProto(realm.iteratorProto), "RegExp String Iterator");
}
