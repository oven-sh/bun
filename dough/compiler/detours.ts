"use dough";
import { copyOf, countDefinitions } from "./inline.ts";
import { ASIDE, B, Block, Fn, Ins, Op, VK, Var } from "./ir.ts";
import { eachNext, layOut } from "./order.ts";
import { Program } from "./program.ts";
import { eachOperand } from "./template.ts";
import { TK, Type, Types } from "./types.ts";

const SAFE = 2 ** 53 - 1, LARGEST = 300, TIMES = 48;

function isCopy(ins: Ins): boolean {
  return (ins.op === Op.Mov || ins.op === Op.Conv) && !ins.wraps && !ins.checked && ins.name === "";
}

export function forgetWhatCannotSink(p: Program, fn: Fn): void {
  const isIdle = (ins: Ins): boolean => ins.op === Op.Call && ins.fn!.name === "$mustNotBeSunk" && (ins.args[0].num & p.sunk) === 0, passed = new Map<Block, Block>();
  for (const b of fn.blocks.filter(each => each.ins.some(isIdle))) {
    b.ins = b.ins.filter(ins => !isIdle(ins));
    if (b.ins.length === 1 && b.last().op === Op.Jmp) passed.set(b, b.last().to!);
  }
  for (const last of passed.size === 0 ? [] : fn.blocks.map(b => b.ins.at(-1))) if (last?.op === Op.Br) last!.other = passed.get(last!.other!) ?? last!.other;
}

/** What follows an element that is missing is there twice, until nothing looks at it any more. On the other way it is a plain number. */
export class Detours {
  private readonly ts: Types;
  private readonly before = new Map<Block, Gc<Block[]>>();
  private readonly users = new Map<Var, Gc<Block[]>>();
  private readonly setters = new Map<Var, Gc<Ins[]>>();
  private readonly lives = new Map<Var, Gc<Set<Block>>>();
  private readonly refused = new Set<Var>();
  /** It may be called in a loop. */
  private isSmall = false;

  constructor(private readonly p: Program) {
    this.ts = p.types;
  }

  private isNothing(v: Var): boolean {
    return v.kind === VK.Const && (v.type.kind === TK.Undef || (v.type.kind === TK.F64 && v.num !== v.num));
  }

  private mayLack(t: Type): boolean {
    return t.open === null && (t.kind === TK.F64 ? !t.isRaw : t.kind === TK.Union && t.members.length === 2 && t.has(TK.Undef) && t.members.some(m => m.isNumber()));
  }

  private areAlike(a: Type, b: Type): boolean {
    return a === b || (a.kind === TK.Union && b.kind === TK.Union && a.has(TK.Int) && b.has(TK.Int) && this.mayLack(a) && this.mayLack(b));
  }

  /** What `b` gives no value, if that is all it does */
  private missedIn(b: Block): Var | null {
    const set = b.ins.at(-2), first = b.ins[0];
    if (b.ins.length > 3 || set === undefined || b.last().op !== Op.Jmp || !isCopy(set) || !isCopy(first) || !this.isNothing(first.a!)) return null;
    return (set === first || set.a === first.dst) && set.dst!.defs > 1 && this.mayLack(set.dst!.type) ? set.dst : null;
  }

  private survey(fn: Fn): void {
    countDefinitions(fn);
    this.before.clear();
    this.users.clear();
    this.setters.clear();
    this.lives.clear();
    for (const b of fn.blocks) this.before.set(b, []);
    for (const b of fn.blocks) {
      eachNext(b, to => void this.before.get(to)!.push(b));
      for (const ins of b.ins) {
        eachOperand(ins, v => {
          if (!this.users.has(v)) this.users.set(v, []);
          if (this.users.get(v)!.at(-1) !== b) this.users.get(v)!.push(b);
        });
        if (ins.dst === null) continue;
        if (!this.setters.has(ins.dst)) this.setters.set(ins.dst, []);
        this.setters.get(ins.dst)!.push(ins);
      }
    }
  }

  private readsFirst(b: Block, v: Var): boolean {
    let reads = false;
    for (const ins of b.ins) {
      eachOperand(ins, it => void (reads ||= it === v));
      if (reads || ins.dst === v) return reads;
    }
    return false;
  }

  /** The blocks at the start of which it has a value that matters */
  private liveAt(v: Var): Gc<Set<Block>> {
    const known = this.lives.get(v);
    if (known !== undefined) return known;
    const all: Gc<Set<Block>> = new Set<Block>((this.users.get(v)?.slice() ?? []).filter(b => this.readsFirst(b, v)));
    for (const b of all) {
      for (const from of this.before.get(b)!) {
        const first = from.ins.find(ins => ins.dst === v || ins.handler === b);
        if (first === undefined || first.handler === b) all.add(from);
      }
    }
    this.lives.set(v, all);
    return all;
  }

  /** Likewise for the copies of it that `b` makes */
  private liveAfter(b: Block, v: Var): Block[] {
    return b.ins.filter(ins => ins.a === v && isCopy(ins)).flatMap(ins => [...this.liveAt(ins.dst!)]);
  }

  /** The variables that pass it on to each other. Null: nothing is gained. */
  private familyOf(first: Var): Set<Var> | null {
    const all = new Set<Var>([first]);
    for (const v of all) {
      if (v.addressed || v.zeroed || v.kind === VK.Param || v.kind >= VK.Global || all.size > 40) return null;
      for (const ins of this.setters.get(v)!) {
        if (!isCopy(ins)) return null;
        if (v.type.kind === TK.F64 && ins.a!.type === v.type && ins.a!.defs === 1 && ins.a!.def !== null && !isCopy(ins.a!.def!)) continue;
        if (ins.a!.kind !== VK.Const && this.areAlike(ins.a!.type, v.type)) all.add(ins.a!);
        else if (!this.isNothing(ins.a!) && (v.type.kind === TK.F64 ? this.whole(ins.a!) === null : !ins.a!.type.isNumber())) return null;
      }
      for (const b of this.users.get(v)?.slice() ?? []) for (const ins of b.ins) if (ins.a === v && isCopy(ins) && this.areAlike(ins.dst!.type, v.type) && (v.type.kind !== TK.F64 || ins.dst!.defs === 1)) all.add(ins.dst!);
    }
    return all;
  }

  private whole(v: Var): Var | null {
    if (v.kind === VK.Const) return v.type.isNumber() && Number.isSafeInteger(v.num) && !Object.is(v.num, -0) ? this.p.constant(this.ts.range(v.num, v.num), v.num, "") : null;
    return v.type.kind === TK.Int && v.type.open === null && v.type.lo >= -SAFE && v.type.hi <= SAFE ? v : null;
  }

  private variable(fn: Fn, type: Type): Var {
    fn.vars.push(new Var(fn.vars.length, VK.Temp, type));
    return fn.vars[fn.vars.length - 1];
  }

  private copying(like: Ins, to: Var, from: Var): Ins {
    const ins = new Ins(from.type === to.type ? Op.Mov : Op.Conv, like.pos);
    ins.origin = like.origin;
    ins.dst = to;
    ins.a = from;
    return ins;
  }

  private isIn(b: Block, head: Block): boolean {
    return head.order <= b.order && b.order < head.loopEnd;
  }

  /** A loop that has been set aside is left to what is missing as a whole. */
  private waysIn(fn: Fn, family: Set<Var>, misses: Block[]): Block[] {
    const leads = (b: Block): boolean => b.leadsAside && b.last().op === Op.Jmp && b.last().to!.isLoop && [...family].some(v => this.liveAt(v).has(b.last().to!));
    const before = fn.blocks.filter(b => leads(b) && misses.some(m => this.isIn(m, b.last().to!)));
    return [...before, ...misses.filter(m => !before.some(b => this.isIn(m, b.last().to!)))];
  }

  /** The loop in which a value is handed on to the next round */
  private goneRound: Block | null = null;

  /** Null if there is too much */
  private regionOf(fn: Fn, family: Set<Var>, misses: Block[]): Set<Block> | null {
    const region = new Set<Block>(misses.map(m => m.last().to!)), set = new Set<Var>();
    let size = 0;
    this.goneRound = null;
    for (let seen = 0; seen < region.size; ) {
      for (const b of [...region].slice(seen)) {
        const isAround = b.isLoop && misses.some(m => this.isIn(m, b));
        size += b.ins.length;
        if (size > LARGEST || b.ins.some(ins => (ins.throws && ins.handler !== null) || ins.isInHole) || (isAround && this.goneRound !== null)) return null;
        if (isAround) this.goneRound = b;
        if (b.isLoop) for (const inner of fn.blocks.slice(b.order, b.loopEnd)) region.add(inner);
        for (const ins of b.ins) if (ins.dst !== null && ins.dst.defs === 1 && ins.dst.kind === VK.Temp) set.add(ins.dst);
        seen++;
      }
      for (const b of [...region]) eachNext(b, to => void (!region.has(to) && (misses.includes(to) || [...family, ...set].some(v => this.liveAt(v).has(to))) && region.add(to)));
    }
    return size + this.restOfRound(misses).reduce<number>((sum, b) => sum + b.ins.length, 0) > LARGEST ? null : region;
  }

  /** It is there once more, so that the loop is only entered at its head. */
  private restOfRound(misses: Block[]): Block[] {
    const head = this.goneRound, rest = new Set<Block>(), add = (b: Block): void => void (b !== head && this.isIn(b, head!) && rest.add(b));
    for (const m of head === null ? [] : misses) if (this.isIn(m, head!)) add(m.last().to!);
    for (const b of rest) eachNext(b, add);
    return [...rest];
  }

  private split(fn: Fn, family: Set<Var>, misses: Block[], region: Set<Block>): void {
    const names = new Map<Var, Var>(), copies = new Map<Block, Block>(), first = new Map<Block, Block>(), exits = new Set<Block>();
    for (const b of region) eachNext(b, to => void (region.has(to) || exits.add(to)));
    const rename = (v: Var): void => {
      names.set(v, this.variable(fn, v.type));
      names.get(v)!.zeroed = v.zeroed;
    };
    for (const v of family) rename(v);
    const isLocal = (v: Var): boolean => !v.addressed && v.kind <= VK.Local && ![...exits].some(e => this.liveAt(v).has(e)) && ((v.defs === 1 && this.ts.isCopy(v.type)) || !misses.some(m => this.liveAt(v).has(m)));
    for (const b of region) for (const ins of b.ins) if (ins.dst !== null && !names.has(ins.dst) && isLocal(ins.dst)) rename(ins.dst);
    const another = (): Block => {
      fn.blocks.push(new Block(this.p.nextVar++));
      fn.blocks[fn.blocks.length - 1].cold = true;
      return fn.blocks[fn.blocks.length - 1];
    };
    for (const b of this.restOfRound(misses)) first.set(b, another());
    for (const b of region) copies.set(b, another());
    for (const [b, copy] of copies) for (const ins of b.ins) copy.ins.push(copyOf(ins, v => names.get(v) ?? v, t => copies.get(t) ?? t));
    for (const [b, copy] of first) for (const ins of b.ins) copy.ins.push(copyOf(ins, v => names.get(v) ?? v, t => first.get(t) ?? copies.get(t) ?? t));
    for (const m of misses) {
      const taken = [...names].filter(([v]) => this.liveAt(v).has(m)).map(([v, name]) => this.copying(m.last(), name, v));
      m.ins = [...taken, ...m.ins.map(ins => copyOf(ins, v => names.get(v) ?? v, t => first.get(t) ?? copies.get(t) ?? t))];
      m.cold = true;
      m.leadsAside = false;
    }
  }

  private typeFor(v: Var, all: Type): Type {
    const own = this.ts.nonNullish(v.type);
    return v.type.kind !== TK.Union || own.kind !== TK.Int || all.hi < own.lo || all.lo > own.hi ? all : this.ts.range(Math.max(all.lo, own.lo), Math.min(all.hi, own.hi));
  }

  /** Of what is there. Null if that does not bear out what has been known of it. */
  private typeOf(family: Set<Var>): Type | null {
    const given = [...family].flatMap(v => this.setters.get(v)!.slice()).map(ins => ins.a!).filter(v => !family.has(v) && !this.isNothing(v)), all = given.map(v => (this.whole(v) ?? v).type);
    if (all.length === 0) return null;
    const type = all.every(t => t.kind === TK.Int) ? this.ts.range(Math.min(...all.map(t => t.lo)), Math.max(...all.map(t => t.hi))) : all.every(t => t === all[0]) ? all[0] : this.ts.nonNullish([...family][0].type);
    const isBold = (ins: Ins): boolean => ins.op === Op.Conv && family.has(ins.a!) && ins.a!.type.kind === TK.Union && !this.ts.isSubtype(this.typeFor(ins.a!, type), ins.dst!.type) && !this.ts.isSubtype(ins.a!.type, ins.dst!.type);
    return [...family].some(v => this.users.get(v)?.some(b => b.ins.some(isBold)) === true) ? null : type;
  }

  /** The integer that the double `v` has been made of in `b`, before `at` */
  private behind(v: Var, b: Block, at: int): Var | null {
    if (v.kind === VK.Const) return this.whole(v);
    const made = v.defs === 1 && v.def !== null && isCopy(v.def) ? b.ins.indexOf(v.def) : -1, from = made < 0 ? null : this.whole(v.def!.a!);
    return from === null || b.ins.some((ins, i) => i > made && i < at && ins.dst === from) ? null : from;
  }

  private decide(b: Block, test: Ins, holds: boolean): void {
    const end = b.last();
    test.op = Op.Conv;
    test.a = this.p.constant(holds ? this.ts.yes : this.ts.no, holds ? this.ts.yes.lo : this.ts.no.lo, "");
    test.ty = null;
    if (end.op !== Op.Br || end.a !== test.dst || b.ins.at(-2) !== test) return;
    if (!holds) end.to = end.other;
    end.op = Op.Jmp;
    end.a = end.other = null;
  }

  private narrow(fn: Fn, family: Set<Var>, all: Type): void {
    const plain = new Map<Var, Var>(), blocks = new Set<Block>();
    for (const v of family) plain.set(v, this.variable(fn, this.typeFor(v, all)));
    for (const b of fn.blocks) for (const ins of b.ins) if (ins.dst !== null && family.has(ins.dst)) blocks.add(b);
    for (const v of family) for (const b of this.users.get(v)?.slice() ?? []) blocks.add(b);
    for (const b of blocks) {
      const out: Ins[] = [];
      for (const [at, ins] of b.ins.slice().entries()) {
        const a = ins.a === null ? undefined : plain.get(ins.a), type = a?.type ?? all, isTest = ins.op === Op.Bin && ins.sub >= B.Lt && ins.sub <= B.Ne && type.kind === TK.Int;
        const x = isTest ? (a ?? this.behind(ins.a!, b, at)) : null, y = isTest ? (plain.get(ins.b!) ?? this.behind(ins.b!, b, at)) : null;
        if (ins.dst !== null && family.has(ins.dst)) {
          const from = a ?? (ins.a!.kind === VK.Const ? this.p.constant(plain.get(ins.dst)!.type, ins.a!.num, "") : ins.a!);
          out.push(this.copying(ins, plain.get(ins.dst)!, from));
          continue;
        }
        if (x !== null && y !== null && ins.a!.type.kind === TK.F64 && ins.b!.type.kind === TK.F64) {
          ins.a = x;
          ins.b = y;
        } else if (a !== undefined && ins.op === Op.Is && ins.name === "" && (ins.ty!.kind === TK.Undef || this.ts.isSubtype(type, ins.ty!))) {
          this.decide(b, ins, ins.ty!.kind !== TK.Undef);
        } else if (a !== undefined && ins.op === Op.Conv && !ins.wraps && ins.name === "" && this.ts.isSubtype(type, ins.dst!.type)) {
          out.push(this.copying(ins, ins.dst!, a));
          continue;
        } else if (a !== undefined && type.kind === TK.Int && ins.a!.type.kind === TK.F64 && ((ins.op === Op.Un && ins.sub === B.ToInt32) || (ins.op === Op.Conv && !ins.wraps && ins.dst!.type.kind === TK.Int))) {
          ins.a = a;
        }
        const given = new Map<Var, Var>();
        eachOperand(ins, v => void (plain.has(v) && !given.has(v) && given.set(v, this.variable(fn, v.type))));
        for (const [v, wide] of given) out.push(this.copying(ins, wide, plain.get(v)!));
        out.push(given.size === 0 ? ins : copyOf(ins, v => given.get(v) ?? v, t => t));
      }
      b.ins = out;
    }
  }

  /** A test more or less makes a difference. */
  private isTight(fn: Fn, head: Block): boolean {
    const isHeavy = (ins: Ins): boolean => ins.op === Op.New || (ins.op === Op.Call && ins.fn!.module.isLib && ins.dst !== null && ins.dst.type.kind >= TK.Str);
    return !fn.blocks.slice(head.order, head.loopEnd).some(b => !b.cold && b.ins.some(isHeavy));
  }

  private once(fn: Fn): boolean {
    this.survey(fn);
    let until = 0;
    for (const b of fn.blocks.slice()) {
      if (b.isLoop && !b.cold) until = Math.max(until, b.loopEnd);
      const v = this.p.isPlain(b.last().module ?? fn.module) && b.ins[0].pos < ASIDE ? this.missedIn(b) : null;
      if (v === null || this.refused.has(v) || (b.order >= until && !this.isSmall && ![...this.liveAt(v), ...(this.users.get(v) ?? []).flatMap(each => this.liveAfter(each, v))].some(each => each.isLoop && !each.cold))) continue;
      const found = this.familyOf(v), family = found === null || (b.cold && ![...found].some(each => this.users.get(each)?.some(at => !at.cold) === true)) ? null : found, misses = family === null ? [] : fn.blocks.filter(m => this.missedIn(m) !== null && family.has(this.missedIn(m)!));
      const nothings = family === null ? 0 : [...family].flatMap(each => this.setters.get(each)!.slice()).filter(ins => this.isNothing(ins.a!)).length;
      const type = family === null ? null : this.typeOf(family);
      const ways = family === null ? [] : this.waysIn(fn, family, misses), region = family === null || type === null || nothings !== misses.length ? null : this.regionOf(fn, family, ways);
      const all = family === null ? [v] : [...family];
      for (const each of all) this.refused.add(each);
      const isGivenUp = region === null && type !== null && nothings === misses.length && v.type.kind === TK.Union && misses.every(m => m.last().mayTrapInstead) && all.some(each => [...this.liveAt(each)].some(at => at.isLoop && !at.cold && this.isTight(fn, at)));
      if (region === null && !isGivenUp) continue;
      if (region !== null) this.split(fn, family!, ways, region);
      for (const m of isGivenUp ? misses : []) {
        const end = m.last();
        m.ins = [end];
        m.cold = true;
        end.op = Op.Trap;
        end.to = null;
        end.name = "index out of bounds";
      }
      layOut(fn);
      this.survey(fn);
      this.narrow(fn, new Set<Var>(all.filter(each => this.setters.has(each))), type!);
      layOut(fn);
      return true;
    }
    return false;
  }

  run(fn: Fn): void {
    this.isSmall = !fn.isEntry && fn.blocks.reduce<number>((sum, b) => sum + b.ins.length, 0) <= LARGEST;
    if (fn.resumable || fn.cold || fn.isTable || !(this.isSmall || fn.blocks.some(b => b.isLoop)) || !fn.blocks.some(b => b.ins.length <= 3 && b.ins[0].a !== null && this.isNothing(b.ins[0].a!))) return;
    this.refused.clear();
    let times = 0;
    while (times < TIMES && this.once(fn)) times++;
    if (times > 0) for (const b of fn.blocks) b.after = b.isLoop ? (fn.blocks.at(b.loopEnd) ?? null) : null;
  }
}
