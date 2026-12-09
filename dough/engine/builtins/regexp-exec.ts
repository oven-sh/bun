"use dough";
import { astray, EMPTY, fixed, ifNarrowOnce, ifWideOnce, isConstant, isInside, isInt32, isSpecialized, makeRoom, Narrow, offsetOf, simd256 } from "dough";
import { partIfFew, textBetween, textWith, unitsOf } from "dough";
import type { Cpu } from "dough";
import * as E from "../index.ts";
import { Flag, JSArray, JSObject, Outcome, P, Pattern, realm, RegExpObject, registers, Seen, UNSET } from "../index.ts";
import type { JS, Units } from "../index.ts";

/** Of the last match. */
export function capture<S extends Units>(units: S, group: Int<0, 32767>): string | undefined {
  "use inline";
  const start = registers[group * 2];
  return start === UNSET ? undefined : units.text(start, registers[group * 2 + 1]);
}

export function remember(pattern: Pattern, s: string, start: u32): void {
  const state = realm.regexp;
  state.lastPattern = pattern;
  state.lastSubject = s;
  state.lastStart = start;
  state.input = null;
}

function shapeOfGroups(pattern: Pattern): E.Shape {
  let shape = E.rootShape(null);
  for (const name of pattern.names) {
    if (name !== "" && shape.find(name) < 0) shape = shape.with(name, P.All);
    pattern.slots.push(name === "" ? 0 : shape.find(name));
  }
  return (pattern.groupsShape = shape);
}

/** `values` has something for each group. */
export function namedGroups(pattern: Pattern, values: (JS | Empty)[]): JSObject | undefined {
  return pattern.names.length === 0 ? undefined : groupsObject(pattern, values);
}

function groupsObject(pattern: Pattern, values: (JS | Empty)[]): JSObject {
  const shape = pattern.groupsShape ?? shapeOfGroups(pattern);
  const groups = new E.PlainObject(shape, shape.count);
  for (let i = 1; i < pattern.groups; i++) {
    const value = values[i] as JS;
    if (value !== undefined && pattern.names[i] !== "") groups.slots[pattern.slots[i]] = value;
  }
  return groups;
}

function indicesArray(pattern: Pattern, begin: u32): JSArray {
  const pairs: (JS | Empty)[] = [];
  for (let r = 0; r < pattern.groups * 2; r += 2) {
    pairs.push(registers[r] === UNSET ? undefined : E.newPair(registers[r] - begin, registers[r + 1] - begin));
  }
  const groups = namedGroups(pattern, pairs);
  const indices = new JSArray(realm.regexp.indicesShape, pairs);
  indices.slots = fixed<JS>(1, groups);
  return indices;
}

/** What `registers` had for the groups. */
class Found {
  readonly places: Tail<Fixed<u32>>;
  constructor(
    readonly pattern: Pattern,
    readonly units: Units,
    room: u32,
  ) {
    "use inline";
    this.places = fixed<u32>(room, 0);
  }
}

function found(pattern: Pattern, units: Units, room: Int<4, 24>, used: Int<2, 24>): Found {
  "use inline";
  const made = new Found(pattern, units, room);
  for (let r = 0; r < used; r++) made.places[r] = registers[r];
  return made;
}

export class MatchArray extends JSArray {
  private reads: u8 = 0;
  readonly inline: Tail<Fixed<JS>>;
  constructor(
    room: u32,
    elems: Own<(JS | Empty)[]>,
    s: string,
    private found: Found | null,
  ) {
    "use inline";
    super(realm.regexp.matchShape, elems);
    this.inline = fixed<JS>(room, undefined);
    this.slots = this.inline;
    this.inline[0] = realm.regexp.lastStart | 0;
    this.inline[1] = s;
    if (found !== null) this.standForMatch(found.pattern.groups);
  }

  /** And has yet to make it. */
  hasGroup(i: int): boolean {
    "use inline";
    return this.standsForMatch() && isInside(i, this.sparseLength);
  }

  group(i: int): JS {
    "use inline";
    const { places, units } = this.found!;
    const start = places[i * 2];
    return start === UNSET ? undefined : textBetween(units, start, places[i * 2 + 1]);
  }

  /** With no call, if that can be had */
  groupIfFew(i: int): string | null {
    "use inline";
    const { places, units } = this.found!, reads = this.reads + 1;
    const it = units instanceof Narrow && reads < this.sparseLength ? partIfFew(units, places[i * 2], places[i * 2 + 1]) : null;
    if (it !== null) this.reads = reads & 255;
    return it;
  }

  /** It makes them all if they are asked for again and again. */
  groupOnceMore(i: int): JS {
    "use inline";
    const it = this.group(i);
    this.reads = (this.reads + 1) & 255;
    if (this.reads === this.sparseLength) this.found!.pattern.isReadThrough = true;
    if (this.reads > 2 * this.sparseLength) this.isSimple();
    return it;
  }

  protected groups(): (JS | Empty)[] {
    const all: (JS | Empty)[] = [];
    makeRoom(all, this.sparseLength);
    for (let i = 0; i < this.sparseLength; i++) all.push(this.group(i));
    this.found!.pattern.isNeeded = true;
    this.found = null;
    return all;
  }
}

function narrowCaptures(d: Cpu<256>, units: Narrow, count: Int<0, 32768>): (JS | Empty)[] {
  const all = new Array<JS | Empty>(count).fill(undefined);
  for (let i = 0; i < count; i++) if (registers[i * 2] !== UNSET) all[i] = textWith(d, units, registers[i * 2], registers[i * 2 + 1]);
  return all;
}

function captureHere<S extends Units>(units: S, group: Int<0, 3>): string | undefined {
  "use inline";
  return (units instanceof Narrow ? partIfFew(units, registers[group * 2], registers[group * 2 + 1]) : null) ?? capture(units, group);
}

function fewCaptures<S extends Units>(units: S, count: int): (JS | Empty)[] {
  "use inline";
  const whole = captureHere(units, 0);
  if (count === 1) return [whole];
  const first = captureHere(units, 1);
  if (count === 2) return [whole, first];
  const second = captureHere(units, 2);
  return count === 3 ? [whole, first, second] : [whole, first, second, captureHere(units, 3)];
}

function captures<S extends Units>(units: S, count: Int<0, 32768>): (JS | Empty)[] {
  "use inline";
  if (count <= 4) return fewCaptures(units, count);
  const d = simd256();
  if (d !== null && units instanceof Narrow) return narrowCaptures(d, units, count);
  const whole = units.text(registers[0], registers[1]);
  const all: (JS | Empty)[] = [];
  makeRoom(all, count);
  all.push(whole);
  for (let i = 1; i < count; i++) all.push(capture(units, i));
  return all;
}

function matchArray<S extends Units>(pattern: Pattern, s: string, units: S): JSArray {
  "use inline";
  const result = new MatchArray(3, captures(units, pattern.groups), s, null);
  if (pattern.names.length > 0) result.inline[2] = groupsObject(pattern, result.elems);
  if (pattern.has(Flag.HasIndices)) result.append("indices", indicesArray(pattern, offsetOf(s)), P.All);
  return result;
}

export function setLastIndex(re: JSObject, index: JS): void {
  "use inline";
  if (re.shape === realm.regexp.shape) re.setSlot(0, index);
  else re.setProp("lastIndex", index);
}

function seekIn<S extends Units>(pattern: Pattern, s: string, index: u32, units: S): i32 {
  "use inline";
  const begin = offsetOf(s);
  const end = begin + s.length;
  const from = begin + index;
  if (!pattern.find(units, E.isInPair(units, begin, end, from) && pattern.isUnicode() ? from - 1 : from, end, begin)) return -1;
  remember(pattern, s, (registers[0] - begin) >>> 0);
  return (registers[1] - begin) | 0;
}

export function seekInAny(pattern: Pattern, s: string, index: u32): i32 {
  "use noinline";
  const units = unitsOf(s);
  return units instanceof Narrow ? seekIn(pattern, s, index, units) : seekIn(pattern, s, index, units);
}

/** `use` is told what has come of looking from `index` on. */
function tryOn<R>(pattern: Pattern, s: string, index: u32, use: (outcome: Outcome, units: Units, begin: u32) => R, otherwise: () => R): R {
  "use inline";
  const wide = (): R =>
    (pattern.seen & Seen.Wide) === 0
      ? otherwise()
      : ifWideOnce<R>(s, (units, at) => use(pattern.tryToFindWide(units, at + index, at + s.length, at), units, at), otherwise);
  if ((pattern.seen & Seen.Narrow) === 0) return wide();
  return ifNarrowOnce<R>(s, (units, at) => use(pattern.tryToFind(units, at + index, at + s.length, at), units, at), wide);
}

/** Where the first match from `index` on ends, or -1. `registers` has places in `unitsOf(s)`. */
export function seek(pattern: Pattern, s: string, index: u32): i32 {
  "use inline";
  const use = (outcome: Outcome, units: Units, begin: u32): i32 => {
    if (outcome === Outcome.Lost) return -1;
    if (outcome === Outcome.NeedsRoom) return seekInAny(pattern, s, index);
    remember(pattern, s, (registers[0] - begin) >>> 0);
    return (registers[1] - begin) & 0x7fffffff;
  };
  return tryOn(pattern, s, index, use, (): i32 => seekInAny(pattern, s, index));
}

/** Likewise, from where it has been left. `re` is plain. */
export function seekFromLast(re: RegExpObject, s: string): i32 {
  "use inline";
  const pattern = re.pattern, follows = pattern.has(Flag.Global | Flag.Sticky), index = follows ? Math.max(re.slots[0] as i32, 0) : 0;
  const after = index > s.length ? -1 : seek(pattern, s, index);
  if (follows) re.slots[0] = Math.max(after, 0) | 0;
  return after;
}

/** The pattern is neither global nor sticky. */
export function isFoundIn(pattern: Pattern, s: string): boolean {
  "use inline";
  const slowly = (): boolean => seekInAny(pattern, s, 0) >= 0;
  return ifNarrowOnce<boolean>(
    s,
    (units, at) => {
      const outcome = pattern.tryToFind(units, at, at + s.length, at);
      if (outcome === Outcome.Matched) remember(pattern, s, (registers[0] - at) >>> 0);
      return outcome === Outcome.NeedsRoom ? slowly() : outcome === Outcome.Matched;
    },
    slowly,
  );
}

function fullMatchArray(pattern: Pattern, s: string): JSArray {
  "use noinline";
  const units = unitsOf(s);
  return units instanceof Narrow ? matchArray(pattern, s, units) : matchArray(pattern, s, units);
}

/** After `seek`. */
export function anyMatchArray(pattern: Pattern, s: string, isForCopy: boolean): JSArray {
  "use noinline";
  const room = pattern.isNeeded || (pattern.isReadThrough && !isForCopy) ? 0 : pattern.room;
  if (room === 0) return fullMatchArray(pattern, s);
  const units = unitsOf(s), used = (pattern.groups * 2) as Int<2, 24>;
  const it = room === 4 ? found(pattern, units, 4, used) : room === 8 ? found(pattern, units, 8, used) : found(pattern, units, 24, used);
  return new MatchArray(3, [], s, it);
}

/** `lastIndex` is an integer in the first slot. */
function isFoundAt(pattern: Pattern, s: string, index: u32): boolean {
  const units = unitsOf(s), begin = offsetOf(s), end = begin + s.length, at = begin + index;
  try {
    return units instanceof Narrow ? pattern.findHere(units, at, end, begin) : pattern.findHere(units, at, end, begin);
  } catch {
    return false;
  }
}

/** What has been found there before */
export function matchAgain(pattern: Pattern, s: string, index: u32, end: u32): JSArray {
  const it = isFoundAt(pattern, s, index) ? fullMatchArray(pattern, s) : new MatchArray(3, [s.slice(index, end)], s, null);
  it.slots[0] = index | 0;
  return it;
}

function isPlain(re: RegExpObject): boolean {
  "use inline";
  return re.shape === realm.regexp.shape && isInt32(re.slots[0]);
}

/** `follows` is 0 if `lastIndex` does not say where to begin. */
function matchPlainly(re: RegExpObject, s: string, follows: u8): boolean {
  "use inline";
  const pattern = re.pattern;
  const most = follows * 0x7fffffff;
  const index = Math.min(Math.max(re.slots[0] as i32, 0), most);
  const after = index > s.length ? -1 : seek(pattern, s, index);
  if (pattern.has(Flag.Global | Flag.Sticky)) re.slots[0] = Math.min(Math.max(after, 0), most) | 0;
  return after >= 0;
}

function matchHere(re: RegExpObject, s: string): boolean {
  "use noinline";
  return matchPlainly(re, s, re.pattern.has(Flag.Global) ? 0 : 1);
}

function matchSlowly(re: RegExpObject, s: string): boolean {
  "use noinline";
  const last = E.toLength(re.slots[0]);
  const pattern = re.pattern;
  if (!pattern.has(Flag.Global | Flag.Sticky)) return seekInAny(pattern, s, 0) >= 0;
  const after = last > s.length ? -1 : seekInAny(pattern, s, last);
  setLastIndex(re, Math.max(after, 0));
  return after >= 0;
}

/** `RegExpBuiltinExec`, but for the array. */
export function builtinMatch(re: RegExpObject, s: string): boolean {
  "use inline";
  if (!isPlain(re)) return matchSlowly(re, s);
  const follows = re.pattern.flags & (Flag.Global | Flag.Sticky);
  return !isSpecialized() && follows === 0 ? seek(re.pattern, s, 0) >= 0 : matchPlainly(re, s, follows);
}

/** For what looks for all the matches of a global expression. `re` is pristine. */
export function matchFirst(re: RegExpObject, s: string): boolean {
  "use inline";
  const pattern = re.pattern;
  if (pattern.has(Flag.Sticky)) return matchHere(re, s);
  if (pattern.has(Flag.Global)) re.slots[0] = 0;
  return seek(pattern, s, 0) >= 0;
}

export function isKnown(pattern: Pattern): boolean {
  "use inline";
  return isSpecialized() && isConstant(pattern.room);
}

/** For a copy that knows the pattern. `slowly` starts over. */
export function matchKnown<R>(re: RegExpObject, s: string, won: (units: Units) => R, lost: R, slowly: () => R): R {
  "use inline";
  const pattern = re.pattern;
  const follows = pattern.has(Flag.Global | Flag.Sticky);
  const giveUp = (): R | Empty => {
    astray();
    return EMPTY;
  };
  const use = (outcome: Outcome, units: Units, begin: u32): R | Empty => {
    if (outcome === Outcome.NeedsRoom) return giveUp();
    if (follows) re.slots[0] = outcome === Outcome.Lost ? 0 : (registers[1] - begin) & 0x7fffffff;
    if (outcome === Outcome.Lost) return lost;
    remember(pattern, s, (registers[0] - begin) >>> 0);
    return won(units);
  };
  const index = follows && isPlain(re) ? (re.slots[0] as i32) >>> 0 : 0;
  const result = isPlain(re) && index <= s.length ? tryOn<R | Empty>(pattern, s, index, use, giveUp) : giveUp();
  return result === EMPTY ? slowly() : (result as R);
}

function execAny(re: RegExpObject, s: string): JSArray | null {
  "use noinline";
  return builtinMatch(re, s) ? anyMatchArray(re.pattern, s, true) : null;
}

function testAny(re: RegExpObject, s: string): boolean {
  "use noinline";
  return builtinMatch(re, s);
}

export function builtinExec(re: RegExpObject, s: string): JSArray | null {
  "use open";
  "use hot";
  const pattern = re.pattern;
  if (!isKnown(pattern)) return builtinMatch(re, s) ? anyMatchArray(pattern, s, isSpecialized()) : null;
  const won = (units: Units): JSArray | null =>
    pattern.room === 0 || (pattern.seen & Seen.Needed) !== 0
      ? anyMatchArray(pattern, s, true)
      : new MatchArray(3, [], s, found(pattern, units, pattern.room as Int<4, 24>, (pattern.groups * 2) as Int<2, 24>));
  return matchKnown<JSArray | null>(re, s, won, null, (): JSArray | null => execAny(re, s));
}

export function builtinTest(re: RegExpObject, s: string): boolean {
  "use open";
  "use hot";
  if (!isKnown(re.pattern)) return builtinMatch(re, s);
  return matchKnown<boolean>(re, s, (units: Units): boolean => true, false, (): boolean => testAny(re, s));
}

export function thisRegExp(self: JS): RegExpObject {
  if (!(self instanceof RegExpObject)) E.throwType("Builtin RegExp exec can only be called on a RegExp object");
  return self;
}

/** `RegExpExec` */
export function regExpExec(re: JSObject, s: string): JSObject | null {
  const exec = re.getProp("exec");
  if (exec === realm.regexp.exec || !E.isCallable(exec)) return builtinExec(thisRegExp(re), s);
  const result = E.call1(exec, re, s);
  if (!(result instanceof JSObject) && result !== null) E.throwType("The result of RegExp exec must be null or an object");
  return result;
}

/** Nobody can tell whether the methods and the flags are asked for, and whether `lastIndex` is converted. */
export function isPristine(re: RegExpObject): boolean {
  "use inline";
  return isPlain(re) && realm.regexpMethods.areIntact();
}

/** `AdvanceStringIndex` */
export function advance(s: string, index: int, isUnicode: boolean): int {
  "use repeatable";
  return isUnicode && index + 1 < s.length && s.codePointAt(index)! > 0xffff ? index + 2 : index + 1;
}
