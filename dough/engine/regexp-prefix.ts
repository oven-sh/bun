"use dough";
import { stackGuard } from "dough";
import { ANYTHING, CharSet, First, lowestBit, newFirst, Re, Rx, Term, termOf, UNLIMITED, UNSET, Writer } from "./index.ts";

export const MOST_UNITS = 40;
const UNKNOWN = -1;
const IMPOSSIBLE = -2;
/** Frequencies are in a thousand code units of text. */
export const ALWAYS = 1000;
/** The alphabets are below. */
const SYMBOLS = 0x2000;

function guess(c: u8): int {
  if (c > 126) return 1;
  if (c <= 32) return c === 32 ? 150 : c === 10 ? 18 : c === 9 || c === 13 ? 4 : 0;
  const rank = "zqjxkvbywgpfmucdlhrsnioate".indexOf(String.fromCharCode(c | 32));
  if (rank >= 0 && c > 64) return c > 96 ? 1 + rank * 3 : 1 + (rank >> 2);
  return c >= 48 && c <= 57 ? 5 : ".,\"'()=;:/-_<>".includes(String.fromCharCode(c)) ? 7 : 2;
}

/** Of all the units below one. */
const sums: PerThread<Uint16Array> = new Uint16Array(257);

export function guessFrequencies(): void {
  if (sums[256] === 0) for (let c = 0; c < 256; c++) sums[c + 1] = sums[c] + guess(c);
}

function below(c: u32): int {
  "use inline";
  return c <= 256 ? sums[c] : sums[256] + (Math.min(c, SYMBOLS) - 256) * 20 + Math.max(c - SYMBOLS, 0) * 2;
}

function frequency(first: u32, last: u32): int {
  "use inline";
  return below(last + 1) - below(first);
}

export function frequencyOfFirst(first: First): int {
  let sum = first.hasWide() ? 20 : 0;
  for (let c = 0; c < 256; c++) if (first.has(c)) sum += frequency(c, c);
  return sum;
}

/** How often a run of members starts. */
export function frequencyOfRuns(set: CharSet): number {
  let inside = 0;
  let outside: int = sums[128];
  for (let i = 0; i < set.bounds.length && (inside < ALWAYS || set.bounds[i] < 128); i += 2) {
    inside += frequency(set.bounds[i], set.bounds[i + 1] - 1);
    if (set.bounds[i] < 128) outside -= frequency(set.bounds[i], Math.min(set.bounds[i + 1] - 1, 127));
  }
  return Math.max((Math.min(inside, outside) * 2) / 3, 1);
}

/** The code units that have `value` in the bits of `mask`. */
export class Probe implements Value {
  readonly mask: u16;
  readonly size: int;
  readonly frequency: int;

  constructor(
    readonly value: u16,
    free: u16,
    top: u16,
  ) {
    let size = 1;
    for (let rest: i32 = free; rest !== 0; rest &= rest - 1) size *= 2;
    let sum = size > 64 ? ALWAYS : frequency(value, value);
    for (let part: i32 = free; part !== 0 && sum < ALWAYS; part = (part - 1) & free) sum += frequency(value | part, value | part);
    this.mask = ~free & top;
    this.size = size;
    this.frequency = Math.min(sum, ALWAYS);
  }

  operand(): u32 {
    return this.mask + this.value * 65536;
  }
}

/** For those of the units that have `wanted` in `bit`. */
function probeFor(units: u32[], bit: i32, wanted: i32, top: u16): Probe {
  let all: i32 = top;
  let any: i32 = 0;
  for (const c of units) {
    if ((c & bit) !== wanted) continue;
    all &= c;
    any |= c;
  }
  return new Probe(all & top, any & ~all & top, top);
}

export const isAnchored = (tree: Term): boolean => tree.kind === Re.Seq && tree.kids[0].kind === Re.Start;

/** What the code unit at some distance from the beginning of a match can be. */
export class Place {
  readonly first = newFirst();
  private readonly units: u32[] = [];
  private hasMany = false;
  hasTrails = false;
  private one: Probe | null = null;
  private two: [Probe, Probe] | null = null;
  frequency: int = 0;

  constructor(
    readonly offset: u32,
    /** The greatest code unit. */
    private readonly top: u16,
  ) {}

  private list(first: u32, last: u32): void {
    this.hasMany ||= this.units.length + last - first >= MOST_UNITS;
    if (this.hasMany) this.frequency = Math.min(this.frequency + frequency(first, last), ALWAYS);
    for (let c = first; c <= last && !this.hasMany; c++) {
      if (this.units.includes(c)) continue;
      this.units.push(c);
      this.frequency = Math.min(this.frequency + frequency(c, c), ALWAYS);
    }
  }

  add(unit: u32): void {
    this.first.addUnit(unit);
    this.hasTrails ||= unit >> 10 === 0xdc00 >> 10;
    this.list(unit, unit);
  }

  addSet(set: CharSet): void {
    this.first.addSet(set);
    this.hasTrails ||= set.hasAnyIn(0xdc00, 0xdfff);
    const bounds = set.bounds;
    for (let i = 0; i < bounds.length && this.frequency < ALWAYS; i += 2) {
      const last = bounds[i + 1] - 1;
      if (bounds[i] <= 0xffff) this.list(bounds[i], Math.min(last, 0xffff));
      if (last > 0xffff) this.list(0xd7c0 + (Math.max(bounds[i], 0x10000) >> 10), 0xd7c0 + (last >> 10));
    }
  }

  addAnything(): void {
    this.first.addEverything();
    this.hasTrails = true;
    this.frequency = ALWAYS;
  }

  private isListed(): boolean {
    return !this.hasMany && this.units.length > 0 && this.frequency < ALWAYS;
  }

  /** It finds all the units, and perhaps others. */
  probe(): Probe {
    return (this.one ??= this.isListed() ? probeFor(this.units, 0, 0, this.top) : new Probe(0, this.top, this.top));
  }

  private bestTwo(): [Probe, Probe] {
    const whole = this.probe();
    let best: [Probe, Probe] = [whole, whole];
    if (!this.isListed() || whole.size === this.units.length) return best;
    let least = whole.frequency * 65536 + whole.size;
    for (let bit = 1; bit <= this.top; bit *= 2) {
      if ((whole.mask & bit) !== 0) continue;
      const a = probeFor(this.units, bit, bit, this.top);
      const b = probeFor(this.units, bit, 0, this.top);
      const cost = (a.frequency + b.frequency) * 65536 + a.size + b.size;
      if (cost >= least) continue;
      least = cost;
      best = [a, b];
    }
    return best;
  }

  /** Two that do so together. */
  probes(): [Probe, Probe] {
    return (this.two ??= this.bestTwo());
  }

  /** They find no other units. */
  isExactly(probes: [Probe, Probe]): boolean {
    const [a, b] = probes;
    return this.isListed() && (a.operand() === b.operand() ? a.size : a.size + b.size) === this.units.length;
  }
}

export function frequencyOf(probes: [Probe, Probe]): int {
  const [a, b] = probes;
  return a.operand() === b.operand() ? a.frequency : Math.min(a.frequency + b.frequency, ALWAYS);
}

/** How matches begin that are not at the start of the subject. */
/** The same as `t` and then `rest`, as far as units go, and further taken apart. Null if that does not tell more. */
function waysOf(t: Term, rest: Term[]): Term | null {
  if (rest.length === 0) return null;
  if (t.kind === Re.Group) return termOf(Re.Seq, [t.kids[0], ...rest]);
  if (t.kind === Re.Seq) return termOf(Re.Seq, [...t.kids, ...rest]);
  if (t.kind === Re.Alt) return termOf(Re.Alt, t.kids.map<Term>(kid => termOf(Re.Seq, [kid, ...rest])));
  if (t.kind !== Re.Repeat || t.min > 1 || t.kids[0].shortest === 0) return null;
  const more = termOf(Re.Repeat, t.kids.slice());
  [more.max, more.longest] = [UNLIMITED, UNLIMITED];
  const taken = termOf(Re.Seq, t.max === 1 ? [t.kids[0], ...rest] : [t.kids[0], more, ...rest]);
  return t.min === 1 ? taken : termOf(Re.Alt, [taken, termOf(Re.Seq, rest.slice())]);
}

export class Prefix {
  readonly places: Place[] = [];
  private budget: int = 2000;

  constructor(
    pattern: Term,
    private readonly top: u16,
    /** How many places there are at most. */
    private known: int,
    /** It follows each of the ways that differ in length. */
    private readonly isThorough = false,
  ) {
    const end = this.collect(pattern, 0);
    if (end >= 0) this.stop(end);
    this.places.length = Math.min(this.places.length, this.known);
  }

  get isComplete(): boolean {
    return this.budget >= 0;
  }

  private stop(at: int): int {
    this.known = Math.min(this.known, at);
    return UNKNOWN;
  }

  private place(at: int): Place {
    while (this.places.length <= at) this.places.push(new Place(this.places.length, this.top));
    return this.places[at];
  }

  /** Where it ends. */
  private collect(t: Term, at: int): int {
    stackGuard();
    if (at >= this.known || --this.budget < 0) return this.stop(at);
    switch (t.kind) {
      case Re.Char:
        this.place(at).add(t.n);
        if (t.other !== t.n) this.place(at).add(t.other);
        return at + 1;
      case Re.Set:
        this.place(at).addSet(t.set);
        return t.longest === 1 ? at + 1 : this.stop(at + 1);
      case Re.Seq: {
        let end = at;
        for (let i = 0; i < t.kids.length && end >= 0; i++) {
          const kid = t.kids[i];
          const ways = this.isThorough && kid.shortest !== kid.longest ? waysOf(kid, t.kids.slice(i + 1)) : null;
          if (ways !== null) return this.collect(ways, end);
          const isAll = i + 1 === t.kids.length && kid.kind === Re.Look && !kid.isBehind && !kid.isNegative;
          end = this.collect(isAll ? kid.kids[0] : kid, end);
          if (isAll && end >= 0) end = this.stop(end);
        }
        return end;
      }
      case Re.Alt: {
        let end = IMPOSSIBLE;
        for (const kid of t.kids) {
          const here = this.collect(kid, at);
          if (end === IMPOSSIBLE || here === end) end = here;
          else if (here !== IMPOSSIBLE) end = this.stop(Math.min(here < 0 ? end : here, end < 0 ? here : end));
        }
        return end;
      }
      case Re.Group:
        return this.collect(t.kids[0], at);
      case Re.Repeat: {
        let end = at;
        for (let i = 0; i < t.min && i < 16 && end >= 0; i++) end = this.collect(t.kids[0], end);
        return end < 0 || (t.min === t.max && t.min < 16) ? end : this.stop(end);
      }
      case Re.Backref:
        return this.stop(at);
      case Re.Start:
        return at === 0 ? IMPOSSIBLE : at;
      default:
        return at;
    }
  }
}

const MOST_KINDS = 8;
const MOST_NIBBLES = 6;

/** It matches what one of them matches. */
export function kindsOf(t: Term, most: int): Term[] {
  stackGuard();
  if (t.kind === Re.Group) return kindsOf(t.kids[0], most);
  if (t.kind === Re.Alt) {
    const kinds = t.kids.slice(0, most).map(() => new Term(Re.Alt));
    for (let i = 0; i < t.kids.length; i++) kinds[i % most].kids.push(t.kids[i]);
    return kinds;
  }
  const at = t.kind === Re.Seq ? t.kids.findIndex(kid => kid.longest > 0 && kid.kind !== Re.Char) : -1;
  return at < 0 ? [t] : kindsOf(t.kids[at], most).map(kind => termOf(Re.Seq, [...t.kids.slice(0, at), kind, ...t.kids.slice(at + 1)]));
}

/** The values that the units have in their lower four bits, or in their upper four. */
function nibblesOf(first: First, shift: int, isWide: boolean = false): i32 {
  let found: i32 = 0;
  for (let i = 0; i < 8; i++) {
    const word = (first.bits[i] | (isWide ? first.bits[i + 8] : 0)) >>> 0;
    if (shift !== 4) found |= (word | (word >>> 16)) & 0xffff;
    else found |= (((word & 0xffff) !== 0 ? 1 : 0) | (word > 0xffff ? 2 : 0)) << (i * 2);
  }
  return found;
}

function frequencyOfNibbles(nibbles: i32, shift: int): int {
  let sum = 0;
  for (let c = 0; c < 128; c += 16) {
    if (shift === 4) sum += ((nibbles >> (c >> 4)) & 1) * frequency(c, c + 15);
    else for (let rest = nibbles; rest !== 0; rest &= rest - 1) sum += frequency(c + lowestBit(rest), c + lowestBit(rest));
  }
  return Math.min(Math.max(sum, 1), ALWAYS);
}

/** What `findByNibbles` needs to look for the first places, with a bit for each kind of match. */
export class Nibbles {
  readonly words: u32[] = [];
  readonly count: int;
  frequency: number = 0;

  constructor(pattern: Term, places: Place[]) {
    this.count = Math.min(places.length, MOST_NIBBLES);
    const kinds = kindsOf(pattern, MOST_KINDS).map(kind => new Prefix(kind, 255, this.count));
    const found = kinds.map<number>(() => ALWAYS);
    for (let at = 0; at < this.count; at++) {
      const firsts = kinds.map(kind => kind.places.at(at)?.first ?? ANYTHING);
      const sumFor = (shift: int): int => firsts.reduce((sum: int, f) => sum + frequencyOfNibbles(nibblesOf(f, shift), shift), 0);
      const shift = sumFor(4) < sumFor(0) ? 4 : firsts.some(f => nibblesOf(f, 4) > 255) ? 8 : 0;
      const table = this.words.push(shift, 0, 0, 0, 0) - 4;
      for (let kind = 0; kind < firsts.length; kind++) {
        const nibbles = nibblesOf(firsts[kind], shift);
        found[kind] *= frequencyOfNibbles(nibbles, shift) / ALWAYS;
        for (let rest = nibbles; rest !== 0; rest &= rest - 1) {
          const i = table + (lowestBit(rest) >> 2);
          this.words[i] = (this.words[i] | (1 << ((lowestBit(rest) & 3) * 8 + kind))) >>> 0;
        }
      }
    }
    for (const n of found) this.frequency += n;
  }
}

const MOST_SIFTED = 64;
const SIFTED_PLACES = 6;

function countOf(nibbles: i32): int {
  let count = 0;
  for (let rest = nibbles; rest !== 0; rest &= rest - 1) count++;
  return count;
}

/** Four bits of the unit at some distance, and what each alternative can have there. */
class Sign {
  readonly nibbles: i32[];
  /** Of what any of them can have. */
  readonly shares: number[];
  sum: number = 0;

  constructor(
    firsts: First[],
    readonly operand: u32,
    isWide: boolean,
  ) {
    this.nibbles = firsts.map(f => nibblesOf(f, operand & 7, isWide));
    const all = Math.max(countOf(this.nibbles.reduce((any: i32, n) => any | n, 0)), 1);
    this.shares = this.nibbles.map(n => countOf(n) / all);
    for (const share of this.shares) this.sum += share;
  }
}

/** What `Rx.Sift` needs. Nothing if that would let much through of a text that is made of the same units as the alternatives. */
export class Sieve {
  private readonly operands: u32[] = [];
  private readonly words: u32[] = [];

  constructor(kids: Term[], isWide: boolean) {
    if (kids.length < 4 || kids.length > MOST_SIFTED) return;
    const places = kids.map(kid => new Prefix(kid, isWide ? 0xffff : 255, SIFTED_PLACES).places.slice());
    const signs: Sign[] = [];
    for (let at = 0, end = Math.min(...places.map(p => p.length)); at < end; at++) {
      const [low, high] = [0, 4].map(shift => new Sign(places.map(p => p[at].first), at * 8 + shift, isWide));
      signs.push(high.sum < low.sum ? high : low);
    }
    const best = signs.sort((a, b) => a.sum - b.sum).slice(0, 3).filter(s => s.sum * 2 <= kids.length);
    let passes: number = 0;
    for (let i = 0; i < kids.length; i++) {
      let share: number = 1;
      for (const s of best) share *= s.shares[i];
      passes += share;
    }
    if (best.length < 2 || passes > 0.2) return;
    for (const s of best.sort((a, b) => b.operand - a.operand)) {
      this.operands.push(s.operand);
      for (let n = 0; n < 16; n++) this.words.push(s.nibbles.reduce((bits: i32, has, i) => bits | (((has >> n) & 1) << i), 0) >>> 0);
    }
  }

  /** False if there is nothing to write. */
  write(w: Writer, op: Rx): boolean {
    if (this.operands.length === 0) return false;
    const tables = w.reserve(48, 0);
    for (let i = 0; i < this.words.length; i++) w.setData(tables + i, this.words[i]);
    w.op(op);
    w.reference(tables);
    w.code.push(this.operands[0], this.operands[1], this.operands.at(2) ?? UNSET);
    return true;
  }
}

/** The rarest unit, or two in a row, that all matches have. */
export class Required {
  frequency: number = ALWAYS;
  /** How far from the beginning of the match the last one is. */
  least: u32 = 0;
  most: u32 = 0;
  /** How far back the first one is, and the probes. */
  operands: u32[] = [];
  private budget: int = 200;
  private before: Probe | null = null;

  constructor(
    pattern: Term,
    private readonly top: u16,
  ) {
    this.visit(pattern, 0, 0);
  }

  private consider(first: Probe, last: Probe, back: u32, least: u32, most: u32): void {
    const frequency = back === 0 ? last.frequency : (first.frequency * last.frequency) / ALWAYS;
    if (frequency >= this.frequency) return;
    this.frequency = frequency;
    this.least = least;
    this.most = most;
    this.operands = [back, first.operand(), last.operand()];
  }

  private visit(t: Term, least: u32, most: u32): void {
    stackGuard();
    if (--this.budget < 0) return;
    if (t.kind === Re.Char) {
      const probe = new Probe(t.n & t.other & this.top, (t.n ^ t.other) & this.top, this.top);
      const before = this.before;
      this.consider(probe, probe, 0, least, most);
      if (before !== null) this.consider(before, probe, 1, least, most);
      this.before = probe;
    } else if (t.kind === Re.Seq) {
      let from = least;
      let to = most;
      for (const kid of t.kids) {
        this.visit(kid, from, to);
        from = Math.min(from + kid.shortest, UNLIMITED);
        to = Math.min(to + kid.longest, UNLIMITED);
      }
    } else if (t.kind === Re.Group) {
      this.visit(t.kids[0], least, most);
    } else if (t.kind === Re.Look && !t.isBehind && !t.isNegative) {
      const before = this.before;
      this.visit(t.kids[0], least, most);
      this.before = before;
    } else if (t.longest > 0) {
      if (t.kind === Re.Repeat && t.min > 0) this.visit(t.kids[0], least, most);
      this.before = null;
    }
  }
}
