"use dough";
import { stackGuard } from "dough";
import { caseCircles, charTerm, CharSet, NO_CHARS, Re, setTerm, Term, termOf, UNLIMITED, WORD_CHARS } from "./index.ts";

const MOST_COPIED = 48;
const MOST_MOVED = 1 << 21;

function plus(a: u32, b: u32): u32 {
  return Math.min(a + b, UNLIMITED);
}

function times(a: u32, b: u32): u32 {
  return a > 0 && b > Math.trunc(UNLIMITED / a) ? UNLIMITED : a * b;
}

/** How many turns it has taken cannot be seen. */
function isPlainLoop(t: Term): boolean {
  return t.kind === Re.Repeat && t.max === UNLIMITED && t.isGreedy && !t.hasGroups();
}

/** Wherever it is tried */
function mayAlwaysBeEmpty(t: Term): boolean {
  stackGuard();
  if (t.kind === Re.Seq) return t.kids.every(mayAlwaysBeEmpty);
  if (t.kind === Re.Alt) return t.kids.some(mayAlwaysBeEmpty);
  return t.kind === Re.Empty || (t.kind === Re.Repeat && t.min === 0);
}

export function neverMatches(t: Term): boolean {
  return t.kind === Re.Set && t.set.isEmpty();
}

function cleared(groups: Term): Term {
  const t = new Term(groups.hasGroups() ? Re.Clear : Re.Empty);
  t.cover(groups);
  return t;
}

/** The characters, if it matches one of them and does nothing else. */
export function setOf(t: Term): CharSet | null {
  if (t.kind !== Re.Char) return t.kind === Re.Set || (t.kind === Re.Seq && !t.set.isEmpty()) ? t.set : null;
  const set = CharSet.range(Math.min(t.n, t.other), Math.min(t.n, t.other));
  if (t.other !== t.n) set.add(Math.max(t.n, t.other), Math.max(t.n, t.other));
  return set;
}

function sizeOf(t: Term, enough: int): int {
  let size = 1;
  for (let i = 0; i < t.kids.length && size <= enough; i++) size += sizeOf(t.kids[i], enough - size);
  return size;
}

function partCount(t: Term): int {
  return t.kind === Re.Seq ? t.kids.length : 1;
}

export function partOf(t: Term, i: int): Term {
  return t.kind === Re.Seq ? t.kids[i] : t;
}

function isAssertion(t: Term): boolean {
  return t.kind >= Re.Start && t.kind <= Re.NotBoundary;
}

function isSameStep(a: Term, b: Term): boolean {
  if (a.kind !== b.kind) return false;
  return a.kind === Re.Char ? a.n === b.n && a.other === b.other : isAssertion(a) && a.ignoresCase === b.ignoresCase;
}

/**
 * Simplifies a tree for subjects of one width, and uses it up. Afterwards a `Char` is about one code unit, with `n` not above `other`, no
 * `Seq` is in a `Seq`, and the lengths are known.
 */
const isSingle = (t: Term): boolean => t.kind === Re.Char || t.kind === Re.Set;

function unitIn(group: Term): CharSet | null {
  const body = group.kids[0].kind === Re.Repeat ? group.kids[0].kids[0] : group.kids[0];
  return isSingle(body) ? setOf(body) : null;
}

function beginsWord(t: Term): boolean {
  stackGuard();
  if (isSingle(t)) return setOf(t)!.without(WORD_CHARS).isEmpty();
  if (t.kind === Re.Alt) return t.kids.every(beginsWord);
  const first = t.kind === Re.Repeat && t.min === 0 ? undefined : t.kids.find(kid => kid.longest > 0);
  return t.kind !== Re.Look && first !== undefined && beginsWord(first);
}

export class Lowering {
  private readonly limit: u32;
  private isBackward = false;
  private moved: int = 0;

  constructor(
    isWide: boolean,
    readonly isUnicode: boolean,
  ) {
    this.limit = !isWide ? 256 : isUnicode ? 0x110000 : 0x10000;
  }

  private isUnit(c: u32): boolean {
    return this.limit <= 0x10000 || c < 0xd800 || (c > 0xdfff && c <= 0xffff);
  }

  private unit(a: u32, b: u32): Term {
    const t = charTerm(a, false);
    t.other = b;
    t.shortest = 1;
    t.longest = 1;
    return t;
  }

  private wholeSet(set: CharSet): Term {
    const t = setTerm(set);
    t.shortest = !set.isEmpty() && set.bounds[0] > 0xffff ? 2 : 1;
    t.longest = set.hasAnyIn(0x10000, 0x10ffff) ? 2 : 1;
    return t;
  }

  private set(all: CharSet): Term {
    const set = all.below(this.limit);
    if (set.isEmpty()) return this.wholeSet(set);
    const isSmall = set.bounds.length <= 4 && set.size() <= 2;
    const first = set.bounds[0];
    const last = set.bounds[set.bounds.length - 1] - 1;
    if (isSmall && this.isUnit(first) && this.isUnit(last)) return this.unit(first, last);
    if (first <= 0xffff || first >> 10 !== last >> 10 || (!isSmall && this.isBackward)) return this.wholeSet(set);
    const lead = 0xd7c0 + (first >> 10);
    const shift = (first & ~1023) - 0xdc00;
    const trail = isSmall ? this.unit(first - shift, last - shift) : this.wholeSet(new CharSet(set.bounds.map((b): u32 => b - shift)));
    const pair = this.sequence([this.unit(lead, lead), trail]);
    pair.set = set;
    return pair;
  }

  private char(t: Term): Term {
    const c = t.n;
    if (c < 128 && (!t.ignoresCase || this.limit <= 0x10000 || ((c | 32) !== 107 && (c | 32) !== 115))) {
      const isLetter = (c | 32) >= 97 && (c | 32) <= 122;
      return t.ignoresCase && isLetter ? this.unit(c & 95, c | 32) : this.unit(c, c);
    }
    const set = CharSet.range(c, c);
    if (!t.ignoresCase) return this.set(set);
    const circles = caseCircles(this.isUnicode);
    for (let o = c + circles.get(c); o !== c; o += circles.get(o)) set.add(o, o);
    return this.set(set);
  }

  /** Of what is lowered. */
  /** `(?!a)[ab]` is `b`, and `(?!\1)[ab]` has to look only if the group can be that. Else null. */
  private looked(look: Term | undefined, t: Term): Term | null {
    if (look?.kind !== Re.Look || look.isBehind || !isSingle(t)) return null;
    if (t.kind === Re.Char && !this.isUnit(t.n)) return null;
    const [body, own] = [look.kids[0], setOf(t)!];
    if (isSingle(body)) return this.set(look.isNegative ? own.without(setOf(body)!) : own.intersection(setOf(body)!));
    if (!look.isNegative || body.kind !== Re.Backref || body.shortest * body.longest !== 1 || own.without(body.set).isEmpty()) return null;
    const doubtful = this.set(own.intersection(body.set)), asked = termOf(Re.Seq, [look, doubtful]);
    if (neverMatches(doubtful)) return t;
    asked.shortest = asked.longest = 1;
    return this.choice([this.set(own.without(body.set)), asked], asked);
  }

  /** The same, but that it ends outside of a word. Null if that takes a test. */
  private endingOutside(t: Term): Term | null {
    stackGuard();
    if (t.kind === Re.Start || t.kind === Re.LineStart) return t;
    const own = t.kind === Re.Repeat && t.min > 0 ? setOf(t.kids[0]) : null;
    if (own !== null) return own.intersection(WORD_CHARS).isEmpty() ? t : null;
    if (isSingle(t)) {
      const rest = this.set(setOf(t)!.without(WORD_CHARS));
      return neverMatches(rest) ? null : rest;
    }
    if (t.kind !== Re.Seq && t.kind !== Re.Alt && t.kind !== Re.Group) return null;
    const mayBeLeft = (kid: Term): boolean => kid.kind === Re.Repeat && setOf(kid.kids[0])?.intersection(WORD_CHARS).isEmpty() === true;
    const last = t.kind === Re.Seq ? t.kids.findLastIndex(kid => kid.min > 0 || !mayBeLeft(kid)) : 0, all = new Term(t.kind);
    for (const [i, kid] of t.kids.entries()) {
      const it = t.kind === Re.Alt || i === last ? this.endingOutside(kid) : kid;
      if (it === null || last < 0) return null;
      all.add(it);
    }
    all.cover(t);
    [all.n, all.shortest, all.longest] = [t.n, t.shortest, t.longest];
    return all;
  }

  private append(all: Term, kid: Term): void {
    const merged = this.isBackward ? null : this.looked(all.kids.at(-1), kid);
    if (merged === null) return all.add(kid);
    all.kids.pop();
    this.append(all, merged);
  }

  /** What is before a boundary ahead of a word tells whether it is one. */
  private dropBoundaries(kids: Term[]): void {
    for (let i = kids.length - 2; i > 0 && !this.isBackward; i--) {
      const next = kids[i].kind === Re.Boundary && !kids[i].ignoresCase ? kids.find((kid, k) => k > i && kid.longest > 0) : undefined;
      const before = next !== undefined && beginsWord(next) ? this.endingOutside(kids[i - 1]) : null;
      if (before !== null) kids.splice(i - 1, 2, before);
    }
  }

  private sequence(parts: Term[]): Term {
    const all = new Term(Re.Seq);
    for (const part of parts) {
      if (neverMatches(part)) return part;
      if (part.kind === Re.Seq) for (const kid of part.kids) this.append(all, kid);
      else if (part.kind !== Re.Empty) this.append(all, part);
      if (all.kids.length > 0 && neverMatches(all.kids[all.kids.length - 1])) return all.kids[all.kids.length - 1];
      all.shortest = plus(all.shortest, part.shortest);
      all.longest = plus(all.longest, part.longest);
    }
    if (parts.length === 1) return parts[0];
    this.dropBoundaries(all.kids);
    return all.kids.length === 1 ? all.kids[0] : all.kids.length === 0 ? new Term(Re.Empty) : all;
  }

  private withoutStart(t: Term, count: int): Term {
    this.moved += t.kids.length;
    return t.kind === Re.Seq ? this.sequence(t.kids.slice(count)) : new Term(Re.Empty);
  }

  /** `abc|abd` is `ab(?:c|d)`. */
  private sharingStart(branches: Term[]): Term {
    stackGuard();
    const first = branches[0];
    if (branches.length === 1) return first;
    let shared = 1;
    while (branches.every(b => shared < partCount(b) && isSameStep(partOf(b, shared), partOf(first, shared)))) shared++;
    const parts: Term[] = [];
    for (let i = 0; i < shared; i++) parts.push(partOf(first, i));
    const rests = branches.map(b => this.withoutStart(b, shared));
    parts.push(this.choice(rests, termOf(Re.Alt, rests)));
    return this.sequence(parts);
  }

  /** The order of alternatives that start with different characters does not matter. Neighbours share an assertion. */
  private factored(branches: Term[]): Term[] {
    const out: Term[] = [];
    const groups: Term[][] = [];
    const groupOf = new Map<u32, int>();
    const flush = (): void => {
      for (const group of groups) out.push(this.sharingStart(group));
      groups.length = 0;
      groupOf.clear();
    };
    for (const b of branches) {
      const start = partOf(b, 0);
      const before = groups.length === 1 ? partOf(groups[0][0], 0) : null;
      if (before !== null && isSameStep(before, start)) {
        groups[0].push(b);
        continue;
      }
      if (start.kind !== Re.Char || (before !== null && isAssertion(before))) flush();
      if (start.kind !== Re.Char) {
        if (isAssertion(start)) groups.push([b]);
        else out.push(b);
        continue;
      }
      const known = groupOf.get(start.n) ?? groupOf.get(start.other);
      if (known !== undefined && isSameStep(partOf(groups[known][0], 0), start)) {
        groups[known].push(b);
        continue;
      }
      if (known !== undefined) flush();
      groupOf.set(start.n, groups.length);
      groupOf.set(start.other, groups.length);
      groups.push([b]);
    }
    flush();
    return out;
  }

  private merged(branches: Term[]): Term[] {
    const out: Term[] = [];
    for (let i = 0; i < branches.length; i++) {
      const first = setOf(branches[i]);
      if (first === null || i + 1 === branches.length || setOf(branches[i + 1]) === null) {
        out.push(branches[i]);
        continue;
      }
      const all = new CharSet(first.bounds.slice());
      for (let next = setOf(branches[i + 1]); next !== null; next = ++i + 1 < branches.length ? setOf(branches[i + 1]) : null) {
        for (let j = 0; j < next.bounds.length; j += 2) all.add(next.bounds[j], next.bounds[j + 1] - 1);
      }
      out.push(this.set(all));
    }
    return out;
  }

  /** Among what is lowered. `whole` says which groups there are. */
  private choice(alternatives: Term[], whole: Term): Term {
    const possible: Term[] = [];
    for (const a of alternatives) {
      if (a.kind === Re.Alt) for (const kid of a.kids) possible.push(kid);
      else if (!neverMatches(a)) possible.push(a);
    }
    if (possible.length === 0) return this.wholeSet(NO_CHARS);
    const merged = this.merged(possible);
    const isLeft = this.isBackward || merged.length === 1 || this.moved > MOST_MOVED;
    const branches = isLeft ? merged.slice() : this.merged(this.factored(merged));
    const only = branches[0];
    if (branches.length === 1) {
      const isSame = only.firstGroup === whole.firstGroup && only.endGroup === whole.endGroup;
      if (isSame) return only;
      return this.sequence(this.isBackward ? [only, cleared(whole)] : [cleared(whole), only]);
    }
    const all = termOf(Re.Alt, branches);
    all.cover(whole);
    all.shortest = UNLIMITED;
    for (const b of branches) {
      all.shortest = Math.min(all.shortest, b.shortest);
      all.longest = Math.max(all.longest, b.longest);
    }
    return all;
  }

  private repeat(t: Term): Term {
    let body = this.lower(t.kids[0]);
    if (t.max === 0 || (t.min === 0 && (body.longest === 0 || neverMatches(body)))) return cleared(t);
    if (neverMatches(body) || body.longest === 0 || (t.min === 1 && t.max === 1)) return body;
    if (body.kind === Re.Seq && !body.set.isEmpty() && t.max > MOST_COPIED / 3) body = this.wholeSet(body.set);
    if (t.max === 1 && body.shortest > 0 && body.kind !== Re.Char && body.kind !== Re.Set) {
      const none = new Term(Re.Empty);
      return this.choice(t.isGreedy ? [body, none] : [none, body], t);
    }
    if (isPlainLoop(t) && mayAlwaysBeEmpty(body)) t.min = 0;
    if (isPlainLoop(t) && isPlainLoop(body) && body.min === 0) return body;
    t.kids[0] = body;
    t.shortest = times(body.shortest, t.min);
    t.longest = times(body.longest, t.max);
    const copies = t.max === UNLIMITED ? t.min : t.max;
    if (copies < 2 || copies > MOST_COPIED || t.hasGroups() || body.shortest === 0) return t;
    if (isSingle(body) ? body.kind === Re.Set || t.min !== t.max : sizeOf(body, MOST_COPIED) * copies > MOST_COPIED) return t;
    return this.writtenOut(t, body);
  }

  private writtenOut(t: Term, body: Term): Term {
    const none = new Term(Re.Empty);
    let more = none;
    if (t.max === UNLIMITED) {
      more = t;
      more.shortest = body.shortest;
    }
    for (let i = t.min; i < t.max && more !== t; i++) {
      const again = this.sequence(this.isBackward ? [more, body] : [body, more]);
      more = termOf(Re.Alt, t.isGreedy ? [again, none] : [none, again]);
      more.longest = again.longest;
    }
    const parts: Term[] = [];
    for (let i = more === t ? 1 : 0; i < t.min; i++) parts.push(body);
    t.min = 1;
    if (this.isBackward) parts.unshift(more);
    else parts.push(more);
    return this.sequence(parts);
  }

  private look(t: Term): Term {
    const wasBackward = this.isBackward;
    this.isBackward = t.isBehind;
    const body = this.lower(t.kids[0]);
    this.isBackward = wasBackward;
    if (neverMatches(body)) return t.isNegative ? cleared(t) : body;
    if (body.kind === Re.Empty) return t.isNegative ? this.wholeSet(NO_CHARS) : body;
    t.kids[0] = body;
    const isApart = t.isNegative && !t.isBehind && body.kind === Re.Alt && body.kids.every(kid => isSingle(kid) || kid.kind === Re.Backref);
    if (!isApart) return t;
    const each = [...body.kids.filter(kid => !isSingle(kid)), ...body.kids.filter(isSingle)].map<Term>(kid => termOf(Re.Look, [kid]));
    for (const it of each) it.isNegative = true;
    return termOf(Re.Seq, each);
  }

  /** By number, the groups that have matched units out of one set on the way here */
  private readonly units = new Map<u32, Term>();

  private lowerAll(kids: Term[]): Term[] {
    const all: Term[] = [];
    for (const kid of kids) {
      const it = this.lower(kid);
      if (it.kind === Re.Group && !this.isBackward && unitIn(it)?.hasAnyIn(0xd800, 0xdfff) === false) this.units.set(it.n, it);
      all.push(it);
    }
    for (const it of all) if (it.kind === Re.Group) this.units.delete(it.n);
    return all;
  }

  lower(t: Term): Term {
    stackGuard();
    switch (t.kind) {
      case Re.Char:
        return this.char(t);
      case Re.Set:
        return this.set(t.set);
      case Re.Seq:
        return this.sequence(this.lowerAll(t.kids));
      case Re.Alt:
        return this.choice(
          t.kids.map(kid => this.lower(kid)),
          t,
        );
      case Re.Repeat:
        return this.repeat(t);
      case Re.Look:
        return this.look(t);
      case Re.Group: {
        const body = this.lower(t.kids[0]);
        if (neverMatches(body)) return body;
        t.kids[0] = body;
        t.shortest = body.shortest;
        t.longest = body.longest;
        return t;
      }
      case Re.Backref: {
        const unit = t.ignoresCase || this.isBackward ? undefined : this.units.get(t.n);
        t.set = unit === undefined ? NO_CHARS : unitIn(unit)!;
        t.shortest = unit?.shortest ?? 0;
        t.longest = unit?.longest ?? UNLIMITED;
        return t;
      }
      default:
        return t;
    }
  }
}
