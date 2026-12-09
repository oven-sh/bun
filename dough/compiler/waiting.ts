"use dough";
// Checks what the specializer has done with objects that are not made yet, and what it takes for granted where ways meet. It knows nothing of how that was decided.
import { Block, Fn, Ins, Op, Var, VK, successors } from "./ir.ts";
import { Loaded, Mark, Memory, Unmade } from "./memory.ts";
import { Abs } from "./residual.ts";
import { knowsLess } from "./steady.ts";
import { eachOperand } from "./template.ts";

export const enum How {
  Changes,
  /** The same is said in another way. */
  Restates,
  /** To an earlier state, from which all is done again */
  GoesBack,
}

/** Behind the instruction `after`, an object is taken to be like `old`, and is like `now` from there on. Without `old` it begins, without `now` it is made. */
export class Turn {
  constructor(
    readonly after: Ins | null,
    readonly old: Unmade | null,
    readonly now: Unmade | null,
    readonly how: How,
  ) {}

  isAbout(v: Var): boolean {
    return this.now?.v === v || this.old?.v === v;
  }

  /** The variable that stands for something else from here on */
  sets(): Var | null {
    return this.old === this.now ? (this.old === null ? this.after!.dst : null) : this.now !== null && this.now.v !== this.old?.v && this.how !== How.GoesBack ? this.now.v : null;
  }
}

function isPlainlySame(x: Abs, y: Abs): boolean {
  return x.v === y.v || (x.isConst() && x.v.spelled() === y.v.spelled()) || (x.v.type === y.v.type && x.v.type.isSingleton());
}

export function isSameValue(x: Abs, y: Abs): boolean {
  return x.origin === y.origin || isPlainlySame(x, y);
}

/** Whether `v` says what `a` does not, and what holds if it has held before. `read`: what `a` has for each load of `v`. */
export function recallsLess(a: Memory, v: Memory, read: (Abs | null)[]): boolean {
  const lacks = (now: Abs | null, kept: Abs | null): boolean => kept !== null && (now === null || knowsLess(now, kept));
  const lacksPair = (pairs: Var[], find: (x: Var) => Var | null): boolean => pairs.some((x, i) => (i & 1) === 0 && find(x) !== pairs[i + 1]);
  if (lacksPair(v.made, x => a.madeFor(x)) || lacksPair(v.typed, x => a.typedFor(x)) || lacksPair(v.fetched, x => a.fetchedFor(x))) return true;
  return v.loaded.some((l, i) => lacks(read[i], l.value) || (l.isStable && !isSameValue(read[i]!, l.value))) || v.unmade.some(u => u.parts.some((part, i) => lacks(a.unmadeAs(u.v)?.parts[i] ?? null, part)));
}

/** What the memory `v` after a jump says and must not, as `a` before it does not, or "". */
export function excess(a: Memory, v: Memory, read: (Abs | null)[], homes: Var[]): string {
  if ((a.clear & v.clear) !== v.clear || (v.isInnermost && !a.isInnermost) || (v.isUntouched && !a.isUntouched) || (v.position !== -1 && v.position !== a.position)) return "the state of the frame";
  const isWithin = (now: Mark | null, m: Mark): boolean => now !== null && now.low >= m.low && now.high <= m.high && (m.isDoubtful || !now.isDoubtful);
  if (!v.marks.every(m => isWithin(a.markOf(m.origin), m))) return "a mark";
  return v.loaded.every((l, i) => l.isStable || (read[i] !== null && (isSameValue(read[i]!, l.value) || homes.includes(l.value.v)))) ? "" : "a load";
}

/** The same about the names that objects have been given, which nothing else may have had */
export function misnomer(had: (Abs | null)[], before: Memory, given: (Abs | null)[], after: Memory, kept: (Abs | null)[], isOuter: (v: Var) => boolean): string {
  const taken = new Set<Var | null>([...before.unmade.map(u => u.v), ...before.made, ...before.typed, ...before.fetched, ...before.loaded.flatMap<Var | null>(l => [l.origin, l.by])]);
  for (const a of [...had, ...before.unmade.flatMap(u => u.parts.slice()), ...before.loaded.map<Abs | null>(l => l.value)]) if (a !== null) taken.add(a.v).add(a.origin).add(a.lore.tailOf);
  const names = new Map<Var, Var>();
  for (const u of after.unmade.filter(each => each.v !== each.was!.v)) {
    const [old, now] = [before.markOf(u.was!.v), after.markOf(u.v)];
    if (taken.size === taken.add(u.v).size || isOuter(u.v) || isOuter(u.was!.v)) return "a name that is taken";
    if (old?.low !== now?.low || old?.high !== now?.high) return "the mark of another object";
    if (kept.some((x, r) => x?.v === u.v && knowsLess(given[r]!, x))) return "what was known of another object";
    names.set(u.was!.v, u.v);
  }
  const isRenamed = (old: Abs | null, now: Abs | null): boolean => (old === null || now === null ? old === now : old.lore.tailOf !== null ? now.lore.tailOf === (names.get(old.lore.tailOf) ?? old.lore.tailOf) : now.v === (names.get(old.v) ?? old.v) && !knowsLess(old, now));
  const areAll = had.every((x, r) => isRenamed(x, given[r])) && after.unmade.every((u, i) => u.was === before.unmade[i] && u.parts.every((x, k) => isRenamed(u.was!.parts[k], x)));
  return areAll && after.unmade.length === before.unmade.length ? "" : "a name that has stayed";
}

/** The same about objects, at the jump */
export function misfit(given: (Abs | null)[], a: Memory, kept: (Abs | null)[], v: Memory): string {
  const waits = (x: Var | null): boolean => x !== null && v.unmadeAs(x) !== null;
  if (kept.some((x, r) => x !== null && x.v !== given[r]!.v && (waits(x.v) || waits(given[r]!.v)))) return "another object in a register";
  if (a.unmade.some(u => !waits(u.v))) return "an object that is lost";
  const isInWhatItHolds = (l: Loaded): boolean => l.index >= 0 && l.field !== null && l.field === l.origin.type.cls?.fields.at(l.field.index) && v.unmadeAs(l.origin)!.parts[l.field.index]?.lore.tailOf === null;
  if (v.loaded.some(l => (waits(l.origin) && !isInWhatItHolds(l)) || waits(l.by) || waits(l.value.v))) return "a load of what is not there";
  return a.made.every((name, i) => (i & 1) === 1 || v.madeFor(name) === a.made[i + 1]) ? "" : "an object that was made elsewhere";
}

/** Whether `code` puts the `values` into the `homes`, as if all at once */
export function areMoved(code: Ins[], homes: Var[], values: Abs[], standsFor: Map<Var, Var>): boolean {
  const is = (x: Var, a: Abs): boolean => {
    if (x === a.v || x === a.boxed || (x.kind === VK.Const && a.isConst() && Object.is(x.num, a.v.num) && x.type.isNumber() && a.v.type.isNumber())) return true;
    const from = standsFor.get(x) ?? code.find(c => c.dst === x && c.op === Op.Conv && !c.wraps)?.a ?? null;
    return from !== null && is(from, a);
  };
  const written = new Set<Var>();
  let isRight = true;
  for (const c of code) {
    eachOperand(c, x => void (isRight &&= !written.has(x)));
    const i = c.dst === null ? -1 : homes.indexOf(c.dst);
    if (i < 0) continue;
    isRight &&= c.op === Op.Mov && is(c.a!, values[i]);
    written.add(c.dst!);
  }
  return isRight && homes.every((home, i) => written.has(home) || values[i].home === home);
}

class Doubt {
  constructor(
    readonly from: Block,
    readonly jump: Ins,
    readonly why: string,
  ) {}
}

/** A way into a block, after so many turns of the block that it comes from */
class Way {
  constructor(
    readonly from: Block,
    readonly turns: int,
  ) {}
}

function eachVariable(u: Unmade, visit: (v: Var) => void): void {
  for (const a of [...u.parts, u.size]) {
    if (a !== null) visit(a.origin);
    for (let v = a?.v ?? null; v !== null; v = v.recipe?.a ?? null) visit(v);
  }
}

export class Trail {
  private readonly turns = new Map<Block, Gc<Turn[]>>();
  private readonly doubts: Doubt[] = [];
  private readonly ways = new Map<Block, Gc<Way[]>>();
  /** With one for each instruction that sets a variable which stands for a part */
  private readonly all = new Map<Block, Gc<Turn[]>>();

  turnsIn(b: Block): Gc<Turn[]> {
    let some = this.turns.get(b);
    if (some === undefined) this.turns.set(b, (some = []));
    return some;
  }

  note(b: Block, old: Unmade | null, now: Unmade | null, how: How): void {
    const some = this.turnsIn(b);
    if (old !== now || some.findLast(t => t.isAbout(now!.v))?.now !== now) some.push(new Turn(b.ins.at(-1) ?? null, old, now, how));
  }

  /** The code that follows in `b` counts on these. */
  expect(b: Block, m: Memory): void {
    for (const u of m.unmade) this.note(b, u, u, How.Restates);
  }

  /** Nothing on the ways to `b` has a name for these, so it is all the same whether they have been made there. */
  beginWith(b: Block, objects: Unmade[]): void {
    for (const u of objects) this.turnsIn(b).unshift(new Turn(null, null, u, How.GoesBack));
  }

  /** About the jump with which `b` ends */
  doubt(b: Block, why: string): void {
    if (why !== "") this.doubts.push(new Doubt(b, b.last(), why));
  }

  /** False if a turn has lost its place, or an object begins twice. */
  private layOut(entry: Block, standsFor: Map<Var, Var>): boolean {
    const work = [entry], parts = new Set<Var>(), begun = new Set<Var>();
    let isWell = true;
    for (const some of this.turns.values()) for (const t of some) if (t.now !== null && t.now !== t.old) eachVariable(t.now, v => void parts.add(v));
    const reach = (to: Block, way: Way): void => {
      if (!this.ways.has(to)) this.ways.set(to, []), work.push(to);
      this.ways.get(to)!.push(way);
    };
    this.ways.set(entry, []);
    for (let b = work.pop(); b !== undefined; b = work.pop()) {
      const here = b, noted: Gc<Turn[]> = this.turns.get(here) ?? [], all: Gc<Turn[]> = [];
      let n = 0;
      for (; n < noted.length && noted[n].after === null; n++) all.push(noted[n]);
      for (const ins of here.ins) {
        if (ins.throws && ins.handler !== null) reach(ins.handler, new Way(here, all.length));
        if (ins.dst !== null && parts.has(ins.dst) && !(ins.op === Op.Mov && standsFor.get(ins.a!) === ins.dst)) all.push(new Turn(ins, null, null, How.Changes));
        for (; n < noted.length && noted[n].after === ins; n++) all.push(noted[n]);
      }
      isWell &&= n === noted.length && noted.every(t => t.old !== null || t.how === How.GoesBack || begun.size < begun.add(t.now!.v).size);
      this.all.set(here, all);
      if (here.ins.length > 0) successors(here.last(), to => reach(to, new Way(here, all.length)));
    }
    return isWell;
  }

  /** Goes back on all ways, each up to the first turn of which `finds` says that the way ends well or badly. */
  private back(start: Way, seen: Set<Way>, finds: (t: Turn, from: Way) => boolean | null): boolean {
    const work = [start];
    next: for (let at = work.pop(); at !== undefined; at = work.pop()) {
      const turns = this.all.get(at.from)!;
      for (let i = at.turns - 1; i >= 0; i--) {
        const found = finds(turns[i], at);
        if (found === false) return false;
        if (found === true) continue next;
      }
      if (at.from.id === 0) return false;
      for (const way of this.ways.get(at.from)!) if (seen.size < seen.add(way).size) work.push(way);
    }
    return true;
  }

  /** What `u` says of `a` has been so on all ways here, and it stands for the same as then. */
  private wasKnown(u: Unmade, a: Abs, at: Way): boolean {
    return this.back(at, new Set<Way>(), t => (t.sets() === a.v || t.sets() === a.origin ? false : t.now === u || t.old === u ? true : null));
  }

  private bearsOut(is: Unmade | null, u: Unmade, at: Way): boolean {
    if (is === u) return true;
    if (is?.v !== u.v || is!.v.type !== u.v.type || is!.stage !== u.stage || is!.final !== u.final || (u.isCall() && is!.made.fn !== u.made.fn) || is!.size?.v.num !== u.size?.v.num || is!.parts.length !== u.parts.length) return false;
    return u.parts.every((y, i) => {
      const x = is!.parts[i];
      return x === null || y === null ? x === y : isSameValue(x, y) && x.lore.tailOf === y.lore.tailOf && ((isPlainlySame(x, y) && !knowsLess(x, y)) || this.wasKnown(u, y, at));
    });
  }

  /** All objects get their new names at once, each with a turn of its own. */
  private upsets(t: Turn, u: Unmade): boolean {
    const set = t.old === null ? t.sets() : null;
    let does = false;
    if (set !== null) eachVariable(u, v => void (does ||= v === set));
    return does;
  }

  /** What is wrong with the copy, or "". */
  mistakeIn(fn: Fn, standsFor: Map<Var, Var>): string {
    if (this.turns.size + this.doubts.length === 0) return "";
    if (!this.layOut(fn.blocks[0], standsFor)) return "the trail";
    const now = new Map<Unmade, Gc<Set<Way>>>(), once = new Map<Unmade, Gc<Set<Way>>>();
    const isSo = (u: Unmade, at: Way): boolean => {
      if (!now.has(u)) now.set(u, new Set<Way>());
      return this.back(at, now.get(u)!, (t, from) => (!t.isAbout(u.v) ? (this.upsets(t, u) ? false : null) : this.bearsOut(t.now, u, from) ? true : t.how === How.Restates ? null : false));
    };
    const wasSo = (u: Unmade, at: Way): boolean => {
      if (!once.has(u)) once.set(u, new Set<Way>());
      return this.back(at, once.get(u)!, t => (t.now === u && t.how !== How.GoesBack ? true : this.upsets(t, u) ? false : null));
    };
    for (const [b, turns] of this.all) {
      const wrong = turns.find((t, i) => (t.how === How.GoesBack ? !wasSo(t.now!, new Way(b, i)) : t.old !== null && !isSo(t.old, new Way(b, i))));
      if (wrong !== undefined) return "a " + (wrong.old ?? wrong.now)!.v.type.toString() + " is not what it is taken for in block " + b.id;
    }
    return this.doubts.find(d => this.ways.has(d.from) && d.from.last() === d.jump)?.why ?? "";
  }
}
