"use dough";
import { Block, Diag, Fn, Ins, Op, Place, VK, Var, successors } from "./ir.ts";
import { Program } from "./program.ts";
import { Field, TK, Type } from "./types.ts";

export class Bits implements Value {
  readonly words: Uint32Array;
  constructor(size: int) {
    this.words = new Uint32Array((size + 31) >> 5);
  }

  has(i: int): boolean {
    return (this.words[i >> 5] & (1 << (i & 31))) !== 0;
  }

  add(i: int): void {
    this.words[i >> 5] |= 1 << (i & 31);
  }

  delete(i: int): void {
    this.words[i >> 5] &= ~(1 << (i & 31));
  }

  assign(other: Bits): void {
    this.words.set(other.words);
  }

  /** True if that added something. */
  addAll(other: Bits): boolean {
    let changed = false;
    for (let i = 0; i < this.words.length; i++) {
      const both = (this.words[i] | other.words[i]) >>> 0;
      if (both !== this.words[i]) {
        this.words[i] = both;
        changed = true;
      }
    }
    return changed;
  }

  /** The first member from `i` on, or a number past the end. */
  next(i: int): int {
    let w = i >> 5;
    if (w >= this.words.length) return w * 32 + 32;
    let rest = this.words[w] & (-1 << (i & 31));
    while (rest === 0) {
      if (++w === this.words.length) return w * 32;
      rest = this.words[w] | 0;
    }
    return w * 32 + 31 - Math.clz32(rest & -rest);
  }

  intersects(other: Bits): boolean {
    for (let i = 0; i < this.words.length; i++) if ((this.words[i] & other.words[i]) !== 0) return true;
    return false;
  }
}

/** The bits that say that a variable may hold a resource: one, or one for each field that can if the variable can be taken apart. */
class Holdings {
  constructor(
    readonly first: int,
    readonly count: int,
    readonly fields: Field[],
  ) {}
}

/** For the variable number `i`: bit `2i` if it may hold a value, bit `2i + 1` if it may hold none. The holdings come after these. */
class Moves {
  readonly tracked: Var[] = [];
  readonly holdings: Holdings[] = [];
  readonly entry = new Map<Block, Gc<Bits>>();
  readonly work: Block[] = [];
  /** They can get a resource through a view. */
  readonly lent = new Set<Var>();
  size = 0;
  /** The states have settled. */
  final = false;

  constructor(
    readonly p: Program,
    readonly fn: Fn,
  ) {}

  private report(code: string, message: string, pos: i32): void {
    if (!this.final) return;
    const d = new Diag(code, message, this.fn.module, pos, []);
    d.fn = this.fn;
    this.p.diags.push(d);
  }

  private nameOf(v: Var): string {
    return v.name === "" ? "this value" : "'" + v.name + "'";
  }

  private holds(s: Bits, v: Var): boolean {
    if (v.slot < 0) return false;
    const h = this.holdings[v.slot];
    return h.count > 0 && s.next(h.first) < h.first + h.count;
  }

  private hold(s: Bits, v: Var, yes: boolean): void {
    const h = this.holdings[v.slot];
    for (let i = h.first; i < h.first + h.count; i++) {
      if (yes) s.add(i);
      else s.delete(i);
    }
  }

  /** The bit for a field of a variable that can be taken apart, or -1. */
  private partAt(place: Place): int {
    if (place.deref || place.base.slot < 0 || place.projs.length !== 1) return -1;
    const h = this.holdings[place.base.slot];
    const i = h.fields.findIndex(f => f === place.projs[0].field);
    return i < 0 ? -1 : h.first + i;
  }

  private set(s: Bits, v: Var, full: boolean, holds: boolean): void {
    s.add(v.slot * 2 + (full ? 0 : 1));
    s.delete(v.slot * 2 + (full ? 1 : 0));
    this.hold(s, v, holds);
  }

  private read(s: Bits, v: Var | null, pos: i32): void {
    if (v === null || v.slot < 0 || !s.has(v.slot * 2 + 1)) return;
    if (this.p.types.isCopy(v.type)) this.report("unassigned", this.nameOf(v) + " may not have a value yet", pos);
    else this.report("use-after-move", this.nameOf(v) + " was given away", pos);
    if (this.final) this.p.blame(v.type);
  }

  private operand(s: Bits, v: Var | null, ins: Ins): void {
    if (v === null || v.slot < 0) return;
    this.read(s, v, ins.pos);
    if (this.p.types.isCopy(v.type)) return;
    if (v.using && !ins.init) {
      return this.report("use-after-move", this.nameOf(v) + " is disposed of at the end of its scope, so it cannot be given away", ins.pos);
    }
    this.set(s, v, false, false);
  }

  private mayLose(s: Bits, v: Var, why: string, pos: i32): void {
    if (this.final && this.holds(s, v)) this.report("leak", this.nameOf(v) + " is not released " + why, pos);
  }

  private flow(s: Bits, to: Block): void {
    if (this.final) return;
    const old = this.entry.get(to);
    if (old === undefined) {
      const copy = new Bits(this.size);
      copy.assign(s);
      this.entry.set(to, copy);
      this.work.push(to);
    } else if (old.addAll(s)) {
      this.work.push(to);
    }
  }

  private flowWithout(s: Bits, vacant: Place | null, to: Block): void {
    if (vacant === null || vacant.base.slot < 0 || this.lent.has(vacant.base)) return this.flow(s, to);
    const there = new Bits(this.size);
    there.assign(s);
    if (vacant.isVar()) this.hold(there, vacant.base, false);
    else if (this.partAt(vacant) >= 0) there.delete(this.partAt(vacant));
    this.flow(there, to);
  }

  private drop(s: Bits, ins: Ins): void {
    const v = ins.a!;
    if (this.final) {
      this.mayLose(s, v, "when it goes out of scope", ins.pos);
      if (!s.has(v.slot * 2) || !this.p.types.needsDrop(v.type)) ins.op = Op.Nop;
      else if (s.has(v.slot * 2 + 1)) v.zeroed = true;
      ins.a = v;
      ins.init = true;
    }
    this.set(s, v, false, false);
  }

  /** Whether what `ins` puts somewhere may be a resource. */
  private yields(s: Bits, ins: Ins): boolean {
    if (ins.op === Op.Zero) return ins.dst!.type.cls?.isResource === true;
    const into = ins.dst ?? ins.place?.base;
    if (into !== undefined && this.lent.has(into)) return true;
    if (ins.op === Op.Mov || ins.op === Op.Conv || ins.op === Op.MoveIn) return this.holds(s, ins.a!);
    if (ins.op !== Op.MoveOut) return true;
    const part = this.partAt(ins.place!);
    return part >= 0 ? s.has(part) : !ins.place!.isVar() || ins.place!.base.slot < 0 || this.holds(s, ins.place!.base);
  }

  private moveInto(s: Bits, place: Place, holds: boolean, ins: Ins): void {
    const part = this.partAt(place);
    const replaces = part >= 0 ? s.has(part) : !ins.init && !ins.findsVacant && this.p.types.isLinear(place.type);
    if (replaces) this.report("leak", "What this replaces is not released", ins.pos);
    if (part >= 0 && holds) s.add(part);
  }

  private step(s: Bits, ins: Ins): void {
    if (ins.op === Op.Drop || (ins.op === Op.Nop && ins.init)) return this.drop(s, ins);
    const holds = this.yields(s, ins);
    this.operand(s, ins.a, ins);
    this.operand(s, ins.b, ins);
    for (const a of ins.args) this.operand(s, a, ins);
    const place = ins.place;
    if (place !== null) {
      for (const proj of place.projs) this.read(s, proj.index, ins.pos);
      const base = place.base;
      if (ins.op === Op.MoveIn && place.isVar() && base.slot >= 0) {
        this.mayLose(s, base, "before it is assigned", ins.pos);
        if (this.final && (!s.has(base.slot * 2) || (s.has(base.slot * 2 + 1) && !this.p.types.needsDrop(base.type)))) ins.init = true;
        else if (this.final && s.has(base.slot * 2 + 1)) base.zeroed = true;
        this.set(s, base, true, holds);
      } else if (ins.op !== Op.FactDef) {
        this.read(s, base, ins.pos);
        if (ins.op === Op.MoveIn) this.moveInto(s, place, holds, ins);
        else if (ins.op === Op.MoveOut && place.isVar()) this.operand(s, base, ins);
        else if (ins.op === Op.MoveOut && this.partAt(place) >= 0) s.delete(this.partAt(place));
      }
    }
    if (ins.throws && ins.handler !== null) this.flow(s, ins.handler);
    if ((ins.throws && ins.handler === null) || ins.op === Op.Ret) {
      for (const v of this.tracked) this.mayLose(s, v, ins.op === Op.Ret ? "on this path" : "if this throws. Declare it with 'using'", ins.pos);
    }
    const dst = ins.dst;
    if (dst !== null && dst.slot >= 0) {
      this.mayLose(s, dst, "before it is assigned", ins.pos);
      this.set(s, dst, true, holds);
    }
  }

  private block(b: Block, s: Bits): void {
    s.assign(this.entry.get(b)!);
    for (const ins of b.ins) this.step(s, ins);
    const end = b.last();
    if (end.vacantAtTo === null && end.vacantAtOther === null) return successors(end, to => this.flow(s, to));
    this.flowWithout(s, end.vacantAtTo, end.to!);
    this.flowWithout(s, end.vacantAtOther, end.other!);
  }

  /** A resource is taken apart by its own methods. */
  private holdingsOf(v: Var): Holdings {
    const ts = this.p.types;
    if (!ts.isLinear(v.type)) return new Holdings(0, 0, []);
    const isWhole = v.type.kind !== TK.Struct || (v.type.cls!.isResource && !(v.kind === VK.Param && v.name === "this"));
    const fields = isWhole ? [] : v.type.cls!.fields.filter(f => ts.isLinear(f.type));
    return new Holdings(this.size, isWhole ? 1 : fields.length, fields);
  }

  private hasRoom(t: Type): boolean {
    if (t.kind === TK.Union) return t.members.some(m => this.hasRoom(m));
    if (!this.p.types.isLinear(t) || t.cls?.isResource === true) return false;
    return t.kind !== TK.Struct || t.cls!.fields.some(f => (f.readonly ? this.hasRoom(f.type) : this.p.types.isLinear(f.type)));
  }

  private lends(ins: Ins): boolean {
    if (ins.op !== Op.Borrow && ins.op !== Op.Addr) return false;
    const place = ins.place!;
    if (place.deref || place.base.slot < 0 || this.holdings[place.base.slot].count === 0) return false;
    return ins.op === Op.Addr || this.hasRoom(place.type) || (place.isVar() && this.holdings[place.base.slot].fields.some(f => !f.readonly || this.hasRoom(f.type)));
  }

  run(): void {
    for (const v of this.fn.vars) {
      v.slot = -1;
      if (v.kind !== VK.Local && this.p.types.isCopy(v.type)) continue;
      v.slot = this.tracked.length;
      this.tracked.push(v);
    }
    if (this.tracked.length === 0) return;
    this.size = this.tracked.length * 2;
    for (const v of this.tracked) {
      const h = this.holdingsOf(v);
      this.holdings.push(h);
      this.size += h.count;
    }
    if (this.size > this.tracked.length * 2) for (const b of this.fn.blocks) for (const ins of b.ins) if (this.lends(ins)) this.lent.add(ins.place!.base);
    const s = new Bits(this.size);
    for (const v of this.tracked) this.set(s, v, v.kind === VK.Param, v.kind === VK.Param);
    this.flow(s, this.fn.blocks[0]);
    while (this.work.length > 0) this.block(this.work.pop()!, s);
    this.final = true;
    for (const b of this.fn.blocks) if (b.reachable) this.block(b, s);
  }
}

/** Checks that nothing is used after it was given away, and decides which drops happen. */
export function checkMoves(p: Program, fn: Fn): void {
  if (fn.blocks.length > 0) new Moves(p, fn).run();
}
