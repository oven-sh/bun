"use dough";
// What the specializer knows goes by the names of variables, so these have to keep their values.
import { Block, Fn, Ins, Op, Var, successors } from "./ir.ts";
import { Memory } from "./memory.ts";
import { Abs } from "./residual.ts";

function moves(v: Var | null): boolean {
  return v !== null && v.isSetAgain;
}

function otherNames(a: Abs): string {
  const l = a.lore;
  return moves(a.boxed) ? "boxed" : moves(a.whole) ? "whole" : moves(a.position) ? "position" : moves(a.listOf) || moves(l.tailOf) ? "holder" : moves(l.unit) || moves(l.size?.v ?? null) ? "lore" : "";
}

function inValue(a: Abs): string {
  return moves(a.v) ? "value" : moves(a.origin) ? "origin" : otherNames(a);
}

/** What goes by a variable that is set again, or "". Such a variable only stands for itself, in its register. */
export function unsteady(registers: (Abs | null)[], m: Memory): string {
  for (let r = 0; r < registers.length; r++) {
    const a = registers[r], what = a === null ? "" : a.v === a.home && a.origin === a.v && a.register === r ? otherNames(a) : inValue(a);
    if (what !== "") return what + " of a register";
  }
  for (const l of m.loaded) {
    const what = moves(l.origin) ? "object" : moves(l.by) ? "index" : inValue(l.value);
    if (what !== "") return what + " of a load of " + (l.field?.name ?? l.origin.name);
  }
  for (const u of m.unmade) if (u.parts.some(part => part !== null && inValue(part) !== "")) return "a part";
  for (let i = 1; i < m.typed.length; i += 2) if (moves(m.typed[i])) return "a type";
  return m.fetched.some(moves) ? "what was fetched" : m.made.some(moves) ? "what was made" : "";
}

export function knowsLess(given: Abs, kept: Abs): boolean {
  const [x, y] = [kept.lore, given.lore];
  if (x === y) return false;
  return (x.callee ?? y.callee) !== y.callee || (x.code ?? y.code) !== y.code || (x.native ?? y.native) !== y.native || (x.thing ?? y.thing) !== y.thing || (x.serial || y.serial) !== y.serial || (x.number !== y.number && (x.number !== 0 || x.callee !== null));
}

/** About a jump to the head of a loop that has been written: `given` has the value of `kept`, or, without these, there is no way here but by the head. */
export class Claim {
  readonly jump: Ins;
  constructor(
    readonly from: Block,
    readonly given: Var | null,
    readonly kept: Var | null,
    /** False if that has been done before. */
    readonly withdraw: () => boolean,
  ) {
    this.jump = from.last();
  }
}

/** A test has shown that `a` and `b` are the same, where `block` has come to. */
export class Found {
  readonly after: Ins | null;
  constructor(
    readonly block: Block,
    readonly a: Var,
    readonly b: Var,
  ) {
    this.after = block.ins.at(-1) ?? null;
  }
}

/** What has been noted while a copy was written. */
export class Records {
  readonly claims: Claim[] = [];
  readonly found: Found[] = [];
  /** By what has been made or fetched late. */
  readonly standsFor = new Map<Var, Var>();
}

class Spot {
  constructor(
    readonly block: Block,
    readonly index: int,
  ) {}
}

class Examiner {
  /** Where one has been before a block begins. */
  private readonly before = new Map<Block, Gc<Spot[]>>();
  private readonly setAt = new Map<Var, Spot | null>();
  private readonly standIns: Gc<Set<Var>>;
  private readonly found = new Map<Block, Gc<Found[]>>();

  constructor(
    private readonly entry: Block,
    private readonly records: Records,
  ) {
    this.standIns = new Set<Var>(records.standsFor.values());
    for (const f of records.found) this.found.set(f.block, [...(this.found.get(f.block) ?? []), f]);
    const work = [entry];
    const reach = (to: Block, from: Spot): void => {
      if (!this.before.has(to)) work.push(to);
      if (!this.before.has(to)) this.before.set(to, []);
      this.before.get(to)!.push(from);
    };
    this.before.set(entry, []);
    for (let b = work.pop(); b !== undefined; b = work.pop()) {
      const here = b;
      for (let i = 0; i < here.ins.length; i++) {
        const ins = here.ins[i];
        if (ins.throws && ins.handler !== null) reach(ins.handler, new Spot(here, i));
        if (ins.dst !== null) this.setAt.set(ins.dst, this.setAt.has(ins.dst) ? null : new Spot(here, i));
      }
      if (here.ins.length > 0) successors(here.last(), to => reach(to, new Spot(here, here.ins.length)));
    }
  }

  private source(v: Var): Var | null {
    const at = this.standIns.has(v) ? null : (this.setAt.get(v) ?? null), ins = v.recipe ?? at?.block.ins[at.index] ?? null;
    return ins !== null && !v.isSetAgain && (ins.op === Op.Mov || (ins.op === Op.Conv && !ins.wraps)) ? ins.a : null;
  }

  private isSteady(v: Var): boolean {
    return this.standIns.has(v) || (this.setAt.get(v) !== null && !v.isSetAgain);
  }

  private first(v: Var): Var {
    const from = this.records.standsFor.get(v) ?? this.source(v);
    return from === null || !this.isSteady(from) ? v : this.first(from);
  }

  /** Goes back on all ways. `finds` says that a way ends well, or badly, or with null that it goes on. */
  private back(start: Spot, seen: Set<Spot>, ends: Block | null, finds: (ins: Ins | null, at: Spot) => boolean | null): boolean {
    const work = [start];
    next: for (let at = work.pop(); at !== undefined; at = work.pop()) {
      for (let i = at.index - 1; i >= -1 && ends === null; i--) {
        const found = finds(i < 0 ? null : at.block.ins[i], new Spot(at.block, i));
        if (found === false) return false;
        if (found === true) continue next;
      }
      if (at.block === ends) continue;
      if (at.block === this.entry) return false;
      for (const from of this.before.get(at.block)!) if (seen.size < seen.add(from).size) work.push(from);
    }
    return true;
  }

  private isSame(given: Var, kept: Var, at: Spot, seen: Map<string, Gc<Set<Spot>>>): boolean {
    const v = this.first(given), source = this.source(v), name = v.spelled();
    if (name === kept.spelled()) return true;
    if (source !== null) return this.isSame(source, kept, this.setAt.get(v)!, seen);
    if (!seen.has(name)) seen.set(name, new Set<Spot>());
    const shows = (f: Found): boolean => this.first(f.a) === kept && this.first(f.b).spelled() === name;
    return this.back(at, seen.get(name)!, null, (ins, here) => {
      if (this.found.get(here.block)?.some(f => f.after === ins && shows(f)) === true) return true;
      if (ins === null || (ins.dst !== kept && ins.dst !== v)) return null;
      return ins.dst === v && ins.op === Op.Mov && this.isSame(ins.a!, kept, here, seen);
    });
  }

  holds(c: Claim): boolean {
    if (!this.before.has(c.from) || c.from.last() !== c.jump) return true;
    const end = new Spot(c.from, c.from.ins.length);
    return c.given === null ? this.back(end, new Set<Spot>(), c.jump.to, () => null) : this.isSame(c.given, this.first(c.kept!), end, new Map<string, Gc<Set<Spot>>>());
  }
}

/** Withdraws those that the code does not bear out. */
export function areBorneOut(fn: Fn, records: Records): boolean {
  const claims = records.claims;
  const examiner = claims.length === 0 ? null : new Examiner(fn.blocks[0], records);
  const wrong = claims.filter(c => !examiner!.holds(c));
  if (wrong.length > 0 && wrong.filter(c => c.withdraw()).length === 0) throw new Error(`A loop in ${fn.name} is entered with other values than it has kept`);
  return wrong.length === 0;
}
