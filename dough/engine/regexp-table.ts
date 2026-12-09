"use dough";
// Whether a short text matches, by one look into a table for each unit.
import { fixed, ifNarrow, rarely } from "dough";
import { LINE_ENDS, Lowering, Re, Term, termOf, UNLIMITED, WORD_CHARS } from "./index.ts";

const MOST_NODES = 160;
const MOST_STATES = 32;
const LONGEST_TEXT = 32;
const END = 256;

/** The first two are states too. */
export const enum Verdict {
  No,
  Yes,
  Nothing,
}

const enum Before {
  Other,
  Nothing,
  Word,
  LineEnd,
}

/** A row of 256 for each state. The first has, by state, what holds if the text ends there. */
export const NO_TABLE = fixed<u8>(0, 0);

export function verdictOn(table: Fixed<u8>, s: string): Verdict {
  "use inline";
  if (s.length > LONGEST_TEXT || table.length === 0) return rarely(), Verdict.Nothing;
  return ifNarrow<Verdict>(
    s,
    (units, at) => {
      let state: u8 = 2;
      for (let i = 0; i < s.length && state > 1; i++) state = table[(state << 8) | units.unit(at + i)];
      return table[state] !== 0 ? Verdict.Yes : Verdict.No;
    },
    () => (rarely(), Verdict.Nothing),
  );
}

class TooLarge {}

const takes = (t: Term, c: int): boolean => c < END && (t.kind === Re.Char ? c === t.n || c === t.other : t.set.has(c));

const asksUnit = (t: Term): boolean => t.kind === Re.Char || t.kind === Re.Set;

/** What a look ahead is content with, if the next unit tells. */
function peeksOf(look: Term): Term[] | null {
  const all = look.kids[0].kind === Re.Alt ? look.kids[0].kids.slice() : look.kids.slice();
  return !look.isBehind && all.every(t => t.kind === Re.End || (asksUnit(t) && t.longest === 1)) ? all : null;
}

/** Node 0 is where it has matched. */
class Ways {
  readonly terms: Gc<Term[]> = [new Term(Re.Empty)];
  readonly next: Gc<int[]> = [-1];
  readonly other: Gc<int[]> = [-1];
  mindsWords = false;
  mindsLines = false;

  private node(t: Term, next: int, other: int): int {
    if (this.terms.length === MOST_NODES) throw new TooLarge();
    this.next.push(next);
    this.other.push(other);
    return this.terms.push(t) - 1;
  }

  /** Where `t` begins, after which it goes on at `next`. */
  add(t: Term, next: int, depth: int): int {
    if ((t.kind === Re.Look && peeksOf(t) === null) || t.kind === Re.Backref || depth > 40) throw new TooLarge();
    if (t.kind === Re.Empty || t.kind === Re.Clear) return next;
    let at = t.kind === Re.Alt ? -1 : next;
    if (t.kind === Re.Seq || t.kind === Re.Group || t.kind === Re.Alt) {
      for (const kid of t.kids.toReversed()) at = t.kind === Re.Alt ? this.node(t, this.add(kid, next, depth + 1), at) : this.add(kid, at, depth + 1);
      return at;
    }
    if (t.kind !== Re.Repeat) {
      this.mindsWords ||= t.kind === Re.Boundary || t.kind === Re.NotBoundary;
      this.mindsLines ||= t.kind === Re.LineStart;
      return this.node(t, next, -1);
    }
    if (t.min > MOST_NODES || (t.max !== UNLIMITED && t.max > MOST_NODES)) throw new TooLarge();
    if (t.max === UNLIMITED) {
      at = this.node(t, -1, next);
      this.next[at] = this.add(t.kids[0], at, depth + 1);
    } else for (let k = t.min; k < t.max; k++) at = this.node(t, this.add(t.kids[0], at, depth + 1), next);
    for (let k = 0; k < t.min; k++) at = this.add(t.kids[0], at, depth + 1);
    return at;
  }

  private holds(t: Term, before: Before, c: int): boolean {
    const kind = t.kind;
    if (kind === Re.Look) return peeksOf(t)!.some(it => (it.kind === Re.End ? c === END : takes(it, c))) !== t.isNegative;
    if (kind === Re.Start) return before === Before.Nothing;
    if (kind === Re.End) return c === END;
    if (kind === Re.LineStart) return before === Before.Nothing || before === Before.LineEnd;
    if (kind === Re.LineEnd) return c === END || (c >= 0 && LINE_ENDS.has(c));
    return ((before === Before.Word) !== (c < END && WORD_CHARS.has(c))) === (kind === Re.Boundary);
  }

  /** Those that take a unit, or node 0, to which it gets ahead of `c`. If that is below 0, it is not known yet. */
  reached(from: int[], before: Before, c: int): int[] {
    const [isSeen, left, all] = [new Uint8Array(this.terms.length), from.slice(), [] as int[]];
    while (left.length > 0) {
      const n = left.pop()!;
      if (n < 0 || isSeen[n] !== 0) continue;
      isSeen[n] = 1;
      const kind = this.terms[n].kind, looksAhead = kind === Re.End || kind === Re.Look || kind >= Re.LineEnd;
      if (n === 0 || kind === Re.Char || kind === Re.Set) all.push(n);
      else if (kind === Re.Alt || kind === Re.Repeat) left.push(this.next[n], this.other[n]);
      else if ((c >= 0 || !looksAhead) && this.holds(this.terms[n], before, c)) left.push(this.next[n]);
    }
    return all;
  }

  after(c: int): Before {
    return this.mindsWords && WORD_CHARS.has(c) ? Before.Word : this.mindsLines && LINE_ENDS.has(c) ? Before.LineEnd : Before.Other;
  }

  /** By unit, the first one that nothing tells from it */
  firstAlike(): Uint8Array {
    const [first, known] = [new Uint8Array(END), new Map<string, u8>()];
    const askers = [...new Set(this.terms.flatMap<Term>(t => (t.kind === Re.Look ? peeksOf(t)! : [t])).filter(asksUnit))];
    for (let c = 0; c < END; c++) {
      const mark = askers.map(t => (takes(t, c) ? "1" : "0")).join("") + (WORD_CHARS.has(c) ? "w" : LINE_ENDS.has(c) ? "l" : "");
      if (!known.has(mark)) known.set(mark, c);
      first[c] = known.get(mark)!;
    }
    return first;
  }
}

function build(pattern: Term): Fixed<u8> {
  const ways = new Ways(), start = ways.add(pattern, 0, 0);
  const [sets, befores, numbers, first] = [[[start]] as Gc<int[]>[], [Before.Nothing], new Map<string, u8>(), ways.firstAlike()];
  const table = new Uint8Array(MOST_STATES * END);
  const stateFor = (set: Gc<int[]>, before: Before): u8 => {
    if (ways.reached(set, before, -1).includes(0)) return Verdict.Yes;
    const mark = String(before) + set.join();
    if (!numbers.has(mark)) {
      if (sets.length + 2 === MOST_STATES) throw new TooLarge();
      befores.push(before);
      numbers.set(mark, sets.push(set) + 1);
    }
    return numbers.get(mark)!;
  };
  table[Verdict.Yes] = 1;
  for (let k = 0; k < sets.length; k++) {
    const row = (k + 2) * END;
    table[k + 2] = Number(ways.reached(sets[k], befores[k], END).includes(0));
    for (let c = 0; c < END; c++) {
      if (first[c] !== c) {
        table[row + c] = table[row + first[c]];
        continue;
      }
      const there = ways.reached(sets[k], befores[k], c), moved: Gc<int[]> = [start];
      for (const n of there) if (n !== 0 && takes(ways.terms[n], c) && !moved.includes(ways.next[n])) moved.push(ways.next[n]);
      moved.sort((a, b) => a - b);
      table[row + c] = there.includes(0) ? Verdict.Yes : stateFor(moved, ways.after(c));
    }
  }
  return withoutDead(table, sets.length + 2);
}

function withoutDead(table: Uint8Array, states: int): Fixed<u8> {
  const [size, isLive] = [states * END, table.slice(0, MOST_STATES)];
  for (let isNews = true; isNews; ) {
    isNews = false;
    for (let at = 2 * END; at < size; at++) {
      if (isLive[at >> 8] !== 0 || isLive[table[at]] === 0) continue;
      isLive[at >> 8] = 1;
      isNews = true;
    }
  }
  const made = fixed<u8>(size >>> 0, 0);
  for (let at = 0; at < size; at++) made[at] = at < END || isLive[table[at]] !== 0 ? table[at] : Verdict.No;
  return made;
}

/** Says yes where the first does and the second says `wanted`. */
function both(one: Fixed<u8>, other: Fixed<u8>, wanted: Verdict): Fixed<u8> {
  const [pairs, table] = [[2 * END + 2], new Uint8Array(MOST_STATES * END)];
  table[Verdict.Yes] = 1;
  for (let k = 0; k < pairs.length; k++) {
    const [x, y] = [pairs[k] >> 8, pairs[k] & 255];
    table[k + 2] = Number(one[x] !== 0 && other[y] === wanted);
    for (let c = 0; c < END; c++) {
      const [p, q] = [x < 2 ? x : one[x * END + c], y < 2 ? y : other[y * END + c]];
      if (p === Verdict.No || q === 1 - wanted) continue;
      if (p > 1 || q > 1) if (!pairs.includes(p * END + q) && pairs.push(p * END + q) + 2 > MOST_STATES) throw new TooLarge();
      table[(k + 2) * END + c] = p > 1 || q > 1 ? pairs.indexOf(p * END + q) + 2 : Verdict.Yes;
    }
  }
  return withoutDead(table, pairs.length + 2);
}

/** What is looked for at the start of the text is a question of its own. */
function withLooks(t: Term): Fixed<u8> {
  const at = t.kids.findIndex((kid, i) => i > 0 && (kid.kind !== Re.Look || peeksOf(kid) === null)), look = t.kids.at(at);
  if (t.kind !== Re.Seq || at < 0 || t.kids[0].kind !== Re.Start || look?.kind !== Re.Look || look.isBehind) return build(t);
  const asked = build(termOf(Re.Seq, [t.kids[0], look.kids[0]]));
  return both(withLooks(termOf(Re.Seq, t.kids.filter(kid => kid !== look))), asked, look.isNegative ? Verdict.No : Verdict.Yes);
}

export function tableFor(pattern: Term, isUnicode: boolean): Fixed<u8> {
  try {
    return withLooks(new Lowering(false, isUnicode).lower(pattern));
  } catch (e) {
    if (e instanceof TooLarge) return NO_TABLE;
    throw e;
  }
}
