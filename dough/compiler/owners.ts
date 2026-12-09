"use dough";
import { instruction } from "./dump.ts";
import { Facts } from "./facts.ts";
import { countDefinitions, isFiller } from "./inline.ts";
import { Block, Diag, Fn, Ins, Op, PK, Place, VK, Var, successors } from "./ir.ts";
import { Bits } from "./moves.ts";
import { Program } from "./program.ts";
import { Memory, isOfValues } from "./reads.ts";
import { TK, Type } from "./types.ts";
import { isCall } from "./vocabulary.ts";

/**
 * `view` may lead to what lies at `path` in `owner`: the keys of fields, `*` for a step into a buffer or a box, and at the end `?` for somewhere further on.
 * Bit `bit` says that it may at present, the next one that what was there is gone.
 */
class Lead {
  /** The types of the arrays on the way. */
  readonly lists: int[] = [];
  readonly keys: int[];
  readonly isBeyond: boolean;
  constructor(
    readonly view: Var,
    readonly owner: Var,
    readonly path: string,
    /** By way of the views that lie where `view` points. */
    readonly isHeld: boolean,
    readonly bit: int,
  ) {
    this.keys = path.split(".").slice(0, -1).filter(key => key !== "*").map<int>(key => Number(key) | 0);
    this.isBeyond = goesOn(path);
  }
}

function isIndirect(place: Place): boolean {
  return place.deref || (place.base.type.kind === TK.Slice && place.projs.length > 0);
}

function goesOn(path: string): boolean {
  return path.includes("*") || path.endsWith("?");
}

/** How many steps lead to the last thing on the way that stays where it is, or -1. */
function lastPut(p: Program, place: Place): int {
  let put = place.projs.length;
  while (put >= 0 && !(place.staysPut(p.types, put) && (put === 0 || !p.types.isCopy(place.projs[put - 1].type)))) put--;
  return put;
}

function pathOf(p: Program, place: Place): string {
  const put = lastPut(p, place);
  let path = put >= 0 ? p.pinKey(put > 0 ? place.projs[put - 1].type : place.base.type.elem!) + "." : place.base.kind === VK.Global ? place.base.index + "." : "";
  for (const s of place.projs.slice(Math.max(put, 0))) path += s.kind === PK.Field ? s.field!.key + "." : s.from.kind === TK.Array || s.from.kind === TK.Box || (s.from.kind === TK.Typed && s.from.room === 0) ? "*." : "";
  return path;
}

function joined(p: Program, path: string, more: string): string {
  const step = more.indexOf("."), part = step > 0 && path.indexOf(".") === path.length - 1 ? p.pinnedIn(parseInt(path) | 0, parseInt(more) | 0) : null;
  if (part !== null) return joined(p, p.pinKey(part.type) + ".", more.slice(step + 1));
  const parts = (path + more).split("*");
  return path.endsWith("?") ? path : parts.length > 4 ? parts.slice(0, 4).join("*") + "?" : path + more;
}

/** In a global, or in an object. All objects of a class count as one. */
function isCommon(p: Program, place: Place): boolean {
  return place.base.kind === VK.Global || (place.deref && place.base.type.kind === TK.Class) || lastPut(p, place) >= 0;
}

/** What lies in a `t`, and where it points. */
function partsOf(t: Type, all: Type[]): void {
  all.push(t);
  for (const part of t.kind === TK.Ref ? [t.elem!] : t.kind === TK.Struct ? t.cls!.fields.map(f => f.type) : t.members.slice()) if (!all.includes(part)) partsOf(part, all);
}

function staysAmong(t: Type, all: Type[]): boolean {
  if (t.kind === TK.Ref || t.kind === TK.Slice) return t.lasts || all.includes(t.kind === TK.Ref ? t.elem! : t);
  return t.kind === TK.Struct ? t.cls!.fields.every(f => staysAmong(f.type, all)) : t.members.every(m => staysAmong(m, all));
}

function originOf(v: Var): Var {
  const def = v.defs === 1 && !v.addressed ? v.def : null;
  return def !== null && (def.op === Op.Mov || (def.op === Op.Conv && !def.wraps)) ? originOf(def.a!) : v;
}

export function isSame(a: Place, b: Place): boolean {
  const isAlike = (x: Var | null, y: Var | null): boolean =>
    x === y || (x !== null && y !== null && (originOf(x) === originOf(y) || (x.kind === VK.Const && y.kind === VK.Const && x.num === y.num)));
  if (a.deref !== b.deref || a.projs.length !== b.projs.length || !isAlike(a.base, b.base)) return false;
  return a.projs.every((s, i) => s.kind === b.projs[i].kind && s.field === b.projs[i].field && isAlike(s.index, b.projs[i].index));
}

/**
 * What moves.ts and effects.ts have found in the source still holds in the end: what has one owner is given away once, what is taken out of a place is
 * replaced, and a view is not used after what it leads to has moved. A mistake of this kind cannot reach memory of another type, but it changes the result.
 */
export class Owners {
  private leads: Lead[][] = [];
  private readonly byOwner = new Map<Var, Gc<Lead[]>>();
  private readonly none: Gc<Lead[]> = [];
  private readonly holdingViews = new Map<Type, boolean>();
  /** Pairs of bits: the first, or nothing if it is -1, leads to the second. */
  private readonly steps = new Map<Ins, Gc<int[]>>();
  private readonly holes: Ins[] = [];
  /** By the id of a variable: the bit that says that it may be empty, or -1. */
  private empty = new Int32Array(0);
  private size = 0;
  private firstHole = 0;
  private isMore = false;
  private readonly entry = new Map<Block, Gc<Bits>>();
  private readonly waiting = new Set<Block>();
  private readonly common: Var;
  private readonly memory: Memory;
  /** Copies keep views of the bytes of objects, and ask `promises` whether these have moved. */
  private isPromised = false;
  /** Fields that nothing but their first value is put into. */
  private readonly onlyMade = new Set<int>();
  private wrong: Ins | null = null;
  private why = "";

  constructor(
    private readonly p: Program,
    private readonly facts: Facts,
    /** What a call changes is only known by types. That may be too much for what effects.ts has let pass. */
    private readonly doubtsCalls: boolean,
  ) {
    this.memory = new Memory(facts);
    this.common = new Var(-1, VK.Global, p.types.never);
  }

  private isOwner(v: Var | null): boolean {
    return v !== null && v.kind < VK.Global && this.empty[v.id] >= 0;
  }

  private leadsOf(v: Var | null): View<Lead[]> {
    return this.leads[v === null || v.kind >= VK.Global ? this.leads.length - 1 : v.id];
  }

  private leadsTo(owner: Var): Gc<Lead[]> {
    return this.byOwner.get(owner) ?? this.none;
  }

  private holdsView(t: Type): boolean {
    if (t.kind < TK.Struct) return false;
    if (!this.holdingViews.has(t)) this.holdingViews.set(t, this.p.types.holdsView(t));
    return this.holdingViews.get(t)!;
  }

  // ── where views can lead ──

  private add(ins: Ins, from: Lead | null, view: Var, owner: Var, path: string, isHeld: boolean): void {
    let lead = this.leads[view.id].find(l => l.owner === owner && l.path === path && l.isHeld === isHeld);
    if (lead === undefined) {
      lead = new Lead(view, owner, path, isHeld, this.size);
      this.size += 2;
      this.leads[view.id].push(lead);
      if (!this.byOwner.has(owner)) this.byOwner.set(owner, []);
      this.leadsTo(owner).push(lead);
    }
    this.steps.get(ins)?.push(from?.bit ?? -1, lead.bit);
    if (!lead.isBeyond || owner !== this.common) return;
    const passed = ins.op !== Op.Borrow ? [] : [...ins.place!.projs.map(step => step.from), view.type.kind === TK.Slice ? ins.place!.type : view.type];
    const lists = [...passed.filter(t => t.kind === TK.Array).map(t => this.facts.idOf(t)), ...(from?.lists.slice() ?? [])];
    for (const id of lists) if (!lead.lists.includes(id)) this.isMore = lead.lists.push(id) > 0;
  }

  private borrow(ins: Ins, place: Place, view: Var): void {
    const isCopy = ins.op === Op.Borrow && this.p.types.isCopy(place.type);
    const opens = ins.op === Op.Borrow && this.p.types.nonNullish(place.type).kind === TK.Box;
    const path = pathOf(this.p, place) + (opens || (view.type.has(TK.Slice) && place.type.room === 0) ? "*." : "");
    const isOwned = !isCopy && !place.projs.some(s => s.from.kind === TK.Fixed || s.from.lasts);
    if (!isCopy && lastPut(this.p, place) >= 0) return this.add(ins, null, view, this.common, joined(this.p, "", path), false);
    if (isOwned && !isIndirect(place) && this.isOwner(place.base)) this.add(ins, null, view, place.base, path, false);
    if (isOwned && isCommon(this.p, place) && !(this.isPromised && place.type.kind === TK.Typed)) this.add(ins, null, view, this.common, joined(this.p, "", path), false);
    for (const l of this.leadsOf(place.base).slice()) {
      if (l.isHeld || !isIndirect(place)) this.add(ins, l, view, l.owner, l.path, !isCopy);
      else if (isOwned) this.add(ins, l, view, l.owner, joined(this.p, l.path, path), false);
    }
  }

  /** The variable that a constructor, or a store through an address, fills in. */
  private filled(ins: Ins): Var | null {
    const isPut = ins.op === Op.Store || ins.op === Op.MoveIn;
    if (isPut && !isIndirect(ins.place!)) return ins.place!.base;
    const def = isPut ? originOf(ins.place!.base).def : ins.fn?.isCtor === true ? originOf(ins.args[0]).def : null;
    return (def?.op === Op.Addr || def?.op === Op.Borrow) && def!.dst!.defs === 1 && def!.place!.isInVariable(def!.place!.projs.length) ? def!.place!.base : null;
  }

  private setsView(ins: Ins): boolean {
    const view = ins.dst ?? this.filled(ins);
    return view !== null && view.kind < VK.Global && this.holdsView(view.type);
  }

  private follow(ins: Ins): void {
    const place = ins.place;
    const view = ins.dst ?? this.filled(ins)!;
    this.steps.set(ins, []);
    if (ins.op === Op.Borrow || ins.op === Op.Addr) return this.borrow(ins, place!, view);
    const isThrough = ins.dst !== null && place !== null && isIndirect(place);
    for (const from of ins.a !== null ? [ins.a] : place !== null ? [place.base] : ins.args.slice(ins.dst === null ? 1 : 0)) {
      const pins = place !== null ? [] : [from.type, ...from.type.members].filter(m => m.isPinned());
      if (this.leadsOf(from).length + pins.length === 0) continue;
      const given: Type[] = [];
      partsOf(from.type, given);
      const isMade = ins.args.length > 0 && from.type.kind !== TK.Slice && !staysAmong(view.type, given);
      for (const m of pins) this.add(ins, null, view, this.common, this.p.pinKey(m.elem!) + (isMade ? ".?" : "."), false);
      for (const l of this.leadsOf(from).slice())
        if (!isThrough || l.isHeld) this.add(ins, l, view, l.owner, joined(this.p, l.path, isMade ? "?" : ""), l.isHeld && !isThrough && !isMade);
      const isPut = pins.length > 0 || this.leadsOf(from).some(l => l.owner === this.common && this.p.isPinKey(parseInt(l.path) | 0));
      if (isMade && isPut) for (const t of given) this.addParts(ins, view, t);
    }
  }

  /** What stays in `t` has a path of its own. */
  private addParts(ins: Ins, view: Var, t: Type): void {
    for (const f of t.cls?.fields.filter(each => each.isPinned) ?? []) {
      this.add(ins, null, view, this.common, this.p.pinKey(f.type) + ".?", false);
      this.addParts(ins, view, f.type);
    }
  }

  // ── what happens to them ──

  private report(ins: Ins, why: string): void {
    this.why ||= why;
    this.wrong ??= ins;
  }

  /** What has been owned by what lies at `path` is somewhere else, or nowhere. */
  private lose(s: Bits, owner: Var, path: string): void {
    if (path.endsWith("?")) return;
    for (const l of this.leadsTo(owner)) {
      if (!l.isBeyond || !s.has(l.bit)) continue;
      const isVague = l.path.endsWith("?") && path.startsWith(l.path.slice(0, -1)) && !goesOn(path.slice(l.path.length - 1));
      if (isVague || (l.path.startsWith(path) && goesOn(l.path.slice(path.length)))) s.add(l.bit + 1);
    }
  }

  private loseThrough(s: Bits, view: Var, more: string): void {
    for (const l of this.leadsOf(view)) if (s.has(l.bit)) this.lose(s, l.owner, l.isHeld ? l.path : joined(this.p, l.path, more));
  }

  private read(s: Bits, v: Var, ins: Ins): void {
    if (this.isOwner(v) && s.has(this.empty[v.id])) this.report(ins, "v" + v.id + " has been given away");
  }

  private give(s: Bits, v: Var | null, ins: Ins, drops: boolean): void {
    if (!this.isOwner(v)) return;
    if (!(drops && v!.zeroed)) this.read(s, v!, ins);
    s.add(this.empty[v!.id]);
    for (const l of this.leadsTo(v!)) if (s.has(l.bit)) s.add(l.bit + 1);
  }

  private use(s: Bits, v: Var | null, ins: Ins, isWhole: boolean): void {
    for (const l of this.leadsOf(v)) if (s.has(l.bit + 1) && (isWhole || !l.isHeld)) this.report(ins, "v" + l.view.id + " leads to what v" + l.owner.id + " has had");
  }

  /** Its address is good again. */
  private fill(s: Bits, v: Var): void {
    s.delete(this.empty[v.id]);
    for (const l of this.leadsTo(v)) if (!l.isBeyond) s.delete(l.bit + 1);
  }

  private resizes(ins: Ins, t: Type, depth: int = 0): boolean {
    const w = this.facts.writesBehind(ins);
    if (t.kind === TK.Ref && w.variables && w.wholes.has(this.facts.idOf(t.elem!))) return true;
    if (t.kind === TK.Array && w.arrays.has(this.facts.idOf(t) * 2)) return true;
    if (t.kind === TK.Struct) return depth < 8 && t.cls!.fields.some(f => (!this.p.types.isCopy(f.type) && w.keys.has(f.key)) || this.resizes(ins, f.type, depth + 1));
    return (t.kind === TK.Ref && this.resizes(ins, t.elem!, depth + 1)) || t.members.some(m => this.resizes(ins, m, depth + 1));
  }

  private loseToCall(s: Bits, ins: Ins): void {
    const w = this.facts.writesBehind(ins);
    for (const l of this.leadsTo(this.common))
      if (l.isBeyond && s.has(l.bit) && !s.has(l.bit + 1) && (l.keys.some(key => w.keys.has(key) && !this.onlyMade.has(key)) || l.lists.some(id => w.arrays.has(id * 2)))) s.add(l.bit + 1);
  }

  private access(s: Bits, ins: Ins, place: Place): void {
    const base = place.base;
    const moves = ins.op === Op.MoveOut || (ins.op === Op.MoveIn && !ins.init);
    if (isIndirect(place)) this.use(s, base, ins, false);
    if (isIndirect(place) && moves) this.loseThrough(s, base, pathOf(this.p, place));
    if (isCommon(this.p, place) && moves) this.lose(s, this.common, pathOf(this.p, place));
    for (let i = 0; i < this.holes.length; i++) {
      const out = this.holes[i];
      if (!s.has(this.firstHole + i) || !isSame(out.place!, place)) continue;
      if (ins.op !== Op.MoveIn || !(ins.init || out.clears)) this.report(ins, "it has been taken out");
      s.delete(this.firstHole + i);
    }
    if (ins.op === Op.MoveOut && !(place.isVar() && this.isOwner(base))) s.add(this.firstHole + this.holes.indexOf(ins));
    if (isIndirect(place) || !this.isOwner(base)) return;
    if (place.isVar() && moves) this.give(s, base, ins, ins.op === Op.MoveIn);
    else if (!place.isVar() || ins.op !== Op.MoveIn) this.read(s, base, ins);
    if (!place.isVar() && moves) this.lose(s, base, pathOf(this.p, place));
    if (place.isVar() && ins.op === Op.MoveIn) this.fill(s, base);
  }

  /** What is left of a variable is dropped with it. */
  private leaveOpen(s: Bits, bit: int, ins: Ins): void {
    const out = this.holes[bit - this.firstHole], place = out.place!;
    const isRenamed = ins.dst !== null && (ins.dst === place.base || ins.dst === originOf(place.base) || place.projs.some(step => step.index === ins.dst));
    const isMissed = !out.clears || place.base.kind === VK.Global || (isIndirect(place) && !this.leadsOf(place.base).some(l => this.isOwner(l.owner)));
    if (isMissed && (isRenamed || ins.throws || ins.op === Op.Ret || ins.op === Op.Suspend)) this.report(ins, "nothing replaces " + instruction(out).trim());
    if (isRenamed) s.delete(bit);
  }

  private define(s: Bits, ins: Ins): void {
    if (this.isOwner(ins.dst)) this.fill(s, ins.dst!);
    const steps = this.steps.get(ins);
    if (steps === undefined && this.leadsOf(ins.dst).length === 0) return;
    const now: int[] = [];
    for (let i = 0; steps !== undefined && i < steps.length; i += 2) {
      if (steps[i] < 0 || s.has(steps[i])) now.push(steps[i + 1]);
      if (steps[i] >= 0 && s.has(steps[i] + 1)) now.push(steps[i + 1] + 1);
    }
    for (const l of this.leadsOf(ins.dst ?? (ins.place?.isVar() === true && steps !== undefined ? ins.place!.base : null))) s.delete(l.bit), s.delete(l.bit + 1);
    for (const bit of now) s.add(bit);
  }

  private step(s: Bits, ins: Ins): void {
    if (isFiller(ins) || ins.op === Op.Assume) return;
    this.give(s, ins.a, ins, ins.op === Op.Drop);
    for (const a of ins.args) this.give(s, a, ins, false);
    for (const a of ins.args) this.use(s, a, ins, true);
    if (ins.op === Op.Ret || ins.op === Op.Suspend) this.use(s, ins.a, ins, true);
    if (ins.place !== null) this.access(s, ins, ins.place);
    const isChange = this.doubtsCalls && isCall(ins) && !(ins.op === Op.Call && (isOfValues(ins.fn!) || this.memory.readsOf(ins.fn!) !== null));
    for (let i = 0; i < ins.args.length; i++) {
      const a = ins.args[i];
      if (this.leadsOf(a).length > 0 && (isChange ? this.resizes(ins, a.type) : ins.op === Op.Prim && ins.cases.at(i) === 2)) this.loseThrough(s, a, "");
      if (a.type.isPinned() && ins.op === Op.Prim && ins.cases.at(i) === 2) this.lose(s, this.common, this.p.pinKey(a.type.elem!) + ".");
    }
    if (isChange) this.loseToCall(s, ins);
    for (let bit = s.next(this.firstHole); bit < this.size; bit = s.next(bit + 1)) this.leaveOpen(s, bit, ins);
    if (ins.throws && ins.handler !== null) this.flow(s, ins.handler);
    this.define(s, ins);
  }

  private flow(s: Bits, to: Block): void {
    const isNew = !this.entry.has(to);
    if (isNew) this.entry.set(to, new Bits(this.size));
    if (this.entry.get(to)!.addAll(s) || isNew) this.waiting.add(to);
  }

  private check(fn: Fn): void {
    this.holes.length = this.size = 0;
    this.byOwner.clear();
    this.empty = new Int32Array(fn.vars.length);
    for (const v of fn.vars) this.empty[v.id] = this.p.types.isCopy(v.type) ? -1 : this.size++ | 0;
    if (this.size === 0 && !fn.vars.some(v => this.holdsView(v.type))) return;
    countDefinitions(fn);
    this.isPromised = this.facts.isAdopted(fn);
    this.leads = fn.vars.map<Lead[]>(() => []);
    this.leads.push([]);
    this.steps.clear();
    for (const v of fn.params) if (v.type.isView()) this.add(fn.blocks[0].last(), null, v, v, v.type.has(TK.Slice) ? "*." : "", false);
    const given = fn.params.flatMap(v => this.leadsOf(v).map(l => l.bit));
    const setters = fn.blocks.flatMap(b => b.ins.filter(ins => this.setsView(ins)));
    for (let known = -1; known < this.size || this.isMore; ) {
      known = this.size;
      this.isMore = false;
      for (const ins of setters) this.follow(ins);
    }
    for (const b of fn.blocks) for (const ins of b.ins) if (ins.op === Op.MoveOut) this.holes.push(ins);
    this.firstHole = this.size;
    this.size += this.holes.length;
    const s = new Bits(this.size);
    for (const v of fn.vars) if (this.isOwner(v) && v.kind !== VK.Param) s.add(this.empty[v.id]);
    for (const bit of given) s.add(bit);
    this.entry.clear();
    this.waiting.clear();
    this.wrong = null;
    this.why = "";
    for (this.flow(s, fn.blocks[0]); fn.blocks.some(b => this.waiting.has(b)); ) {
      for (const b of fn.blocks) {
        if (!this.waiting.delete(b)) continue;
        s.assign(this.entry.get(b)!);
        for (const ins of b.ins) this.step(s, ins);
        successors(b.last(), to => this.flow(s, to));
      }
    }
    const wrong = this.wrong as Ins | null;
    if (wrong === null) return;
    const d = new Diag("verify", "In " + fn.name + ", " + this.why + ": " + instruction(wrong).trim(), wrong.module ?? fn.module, wrong.pos, []);
    d.fn = fn;
    this.p.diags.push(d);
  }

  run(fns: Fn[]): void {
    const puts = this.doubtsCalls ? fns.flatMap(fn => fn.blocks.flatMap(b => b.ins.filter(ins => ins.op === Op.Store || ins.op === Op.MoveIn || ins.op === Op.MoveOut))) : [];
    for (const ins of puts) this.onlyMade.add(ins.place!.projs.at(-1)?.field?.key ?? -1);
    for (const ins of puts) if (!ins.init) this.onlyMade.delete(ins.place!.projs.at(-1)?.field?.key ?? -1);
    for (const fn of fns) if (!fn.isElsewhere) this.check(fn);
  }
}
