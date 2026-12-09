"use dough";
import { asciiLower, asciiUpper, check, fixed, makeLatin1, makeUtf16, Narrow, offsetOf, requires, TextBuilder, unitsOf, Wide } from "dough";
import { CharSet, CodeMap, eachMoved, findProperty, propertySet, Reader } from "../index.ts";
import type { CodePoint } from "../index.ts";
import { FOLD, LOWER, LOWER_LONG, UPPER, UPPER_LONG } from "./case-data.ts";

/** Above any distance between code points. */
const LONG = 0x200000;
const CAPITAL_SIGMA = 0x3a3;
const HARD = 0x8000;

class Mapping {
  /** How far it is to what the code point becomes, or `LONG` and an index into `texts`. */
  readonly moves = new CodeMap();
  readonly texts: string[] = [];
  /** The same by code unit, modulo 65536, or `HARD`. `rows` tells for each 128 where they are in `steps`, of which the first are 0. */
  readonly rows: Fixed<u8> = fixed<u8>(512, 0);
  readonly steps: Fixed<u16> = fixed<u16>(64 * 128, 0);

  constructor(runs: string, long: string) {
    eachMoved(runs, (c, to) => this.moves.set(c, to - c));
    const r = new Reader(long, 0);
    for (let c = 0; r.more(); ) {
      c += r.next();
      let text = "";
      for (let n = r.next(); n > 0; n--) text += String.fromCodePoint(r.next());
      this.moves.set(c, LONG + this.texts.length);
      this.texts.push(text);
    }
    let used: u8 = 0;
    for (let c = this.moves.find(0, 0x10ffff); c >= 0; c = this.moves.find(c + 1, 0x10ffff)) {
      const move = this.moves.get(c);
      const unit = c > 0xffff ? 0xd7c0 + (c >> 10) : c;
      if (this.rows[unit >> 7] === 0) this.rows[unit >> 7] = ++used;
      this.steps[this.rows[unit >> 7] * 128 + (unit & 127)] = move >= LONG || c > 0xffff || c === CAPITAL_SIGMA ? HARD : move & 0xffff;
    }
  }

  stepFrom(unit: u16): u16 {
    "use inline";
    requires(this.rows.length >= 512 && this.steps.length >= 64 * 128);
    return this.steps[(this.rows[unit >> 7] & 63) * 128 + (unit & 127)];
  }
}

let upper: ForAll<Mapping | null> = null;
let lower: ForAll<Mapping | null> = null;

let ignorable: ForAll<CharSet | null> = null;
let cased: ForAll<CharSet | null> = null;

export function isCasedBeside(s: string, at: int, step: int): boolean {
  const ignored = (ignorable ??= propertySet(findProperty(null, "Case_Ignorable")));
  for (let i = at + step; i >= 0 && i < s.length; i += step) {
    if (step < 0 && i > 0 && s.codePointAt(i - 1)! > 0xffff) i--;
    const c = s.codePointAt(i)!;
    if (!ignored.has(c)) return (cased ??= propertySet(findProperty(null, "Cased"))).has(c);
    if (step > 0 && c > 0xffff) i++;
  }
  return false;
}

/** Null if a unit does not simply become another one. */
function unitByUnit(s: string, units: Wide, m: Mapping): string | null {
  const start = offsetOf(s);
  const end = Math.min(start + s.length, units.length);
  check(m.rows.length >= 512 && m.steps.length >= 64 * 128);
  let same = start;
  while (same < end && m.stepFrom(units.unit(same)) === 0) same++;
  if (same === end) return s;
  let isHard = false;
  const made = makeUtf16(s.length, out => {
    check(start + out.length <= units.length && m.rows.length >= 512 && m.steps.length >= 64 * 128);
    for (let i = 0; i < out.length; i++) {
      const c = units.unit(start + i);
      const step = m.stepFrom(c);
      if (step === HARD) return void (isHard = true);
      out[i] = (c + step) & 0xffff;
    }
  });
  return isHard ? null : made;
}

function byteByByte(s: string, units: Narrow, m: Mapping): string | null {
  const start = offsetOf(s);
  let all = 0;
  const made = makeLatin1(s.length, out => {
    check(start + out.length <= units.length && m.rows.length >= 512 && m.steps.length >= 64 * 128);
    for (let i = 0; i < out.length; i++) {
      const c = units.unit(start + i);
      const to = (c + m.stepFrom(c)) & 0xffff;
      all |= to;
      out[i] = to & 255;
    }
  });
  return all > 255 ? null : made;
}

function mapped(s: string, m: Mapping): string {
  const units = unitsOf(s);
  const quick = units instanceof Wide ? unitByUnit(s, units, m) : byteByByte(s, units, m);
  if (quick !== null) return quick;
  const out = new TextBuilder();
  for (let i = 0; i < s.length; i++) {
    const c = s.codePointAt(i)!;
    const move = m.moves.get(c);
    if (move >= LONG) out.add(m.texts[move - LONG]);
    else if (c === CAPITAL_SIGMA && move !== 0 && isCasedBeside(s, i, -1) && !isCasedBeside(s, i, 1)) out.addCode(0x3c2);
    else out.addCodePoint(c + move);
    if (c > 0xffff) i++;
  }
  return out.finish();
}

function upperMapping(): Mapping {
  return (upper ??= new Mapping(UPPER, UPPER_LONG));
}

function mappedTo(isUpper: boolean, s: string): string {
  "use noinline";
  "use repeatable";
  return mapped(s, isUpper ? upperMapping() : (lower ??= new Mapping(LOWER, LOWER_LONG)));
}

export function toUpperCase(s: string): string {
  "use inline";
  return asciiUpper(s) ?? mappedTo(true, s);
}

export function toLowerCase(s: string): string {
  "use inline";
  return asciiLower(s) ?? mappedTo(false, s);
}

// ── what regular expressions that ignore case take for the same ──

let unicodeCircles: ForAll<CodeMap | null> = null;
let legacyCircles: ForAll<CodeMap | null> = null;

function circlesOf(runs: string, counts: (c: CodePoint, to: CodePoint) => boolean): CodeMap {
  const circles = new CodeMap();
  eachMoved(runs, (c, to) => {
    if (!counts(c, to)) return;
    circles.set(c, to + circles.get(to) - c);
    circles.set(to, c - to);
  });
  return circles;
}

/** How far it is from each code point to the next one of those that are the same. They form a circle. */
export function caseCircles(unicode: boolean): CodeMap {
  if (unicode) return (unicodeCircles ??= circlesOf(FOLD, () => true));
  return (legacyCircles ??= circlesOf(UPPER, (c, to) => c <= 0xffff && to <= 0xffff && (c < 128 || to >= 128)));
}

export function sameIgnoringCase(circles: CodeMap, a: CodePoint, b: CodePoint): boolean {
  if (a === b) return true;
  for (let c = a + circles.get(a); c !== a; c += circles.get(c)) if (c === b) return true;
  return false;
}

/** With all that is the same as a member. */
export function ignoringCase(set: CharSet, unicode: boolean): CharSet {
  const bounds = set.bounds;
  const all = new CharSet(bounds.slice());
  if (!unicode && !set.hasAnyIn(128, 0xffff)) {
    for (let i = 0; i < bounds.length && bounds[i] <= 122; i += 2) {
      const last = bounds[i + 1] - 1;
      if (bounds[i] <= 90 && last >= 65) all.add(Math.max(bounds[i], 65) + 32, Math.min(last, 90) + 32);
      if (last >= 97) all.add(Math.max(bounds[i], 97) - 32, Math.min(last, 122) - 32);
    }
    return all;
  }
  const circles = caseCircles(unicode);
  const others: u32[] = [];
  for (let i = 0; i < bounds.length; i += 2) {
    const last = bounds[i + 1] - 1;
    for (let c = circles.find(bounds[i], last); c >= 0; c = c < last ? circles.find(c + 1, last) : -1) {
      for (let o = c + circles.get(c); o !== c; o += circles.get(o)) if (!set.has(o)) others.push(o);
    }
  }
  const added = new CharSet([]);
  for (const o of others.sort((a, b) => a - b)) added.add(o, o);
  return all.union(added);
}
