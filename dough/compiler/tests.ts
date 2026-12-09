"use dough";
// This comes after the proof, so it is trusted.
import { isCheap } from "./choices.ts";
import { countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, Op, VK, Var } from "./ir.ts";
import { eachNext } from "./order.ts";
import { Program } from "./program.ts";
import { leastSum, mostSum } from "./exprs.ts";
import { TK, Type } from "./types.ts";

const LONGEST = 8;

/** It may be done for nothing: it cannot overflow, and nobody else sets its result. */
function isHarmless(ins: Ins): boolean {
  if (ins.op === Op.Nop) return true;
  const isLogic = ins.a?.type.kind === TK.Bool && (ins.op === Op.Un || (ins.op === Op.Bin && ins.sub >= B.And && ins.sub <= B.Xor));
  return ins.dst?.defs === 1 && !ins.dst!.addressed && !ins.dst!.zeroed && (isLogic || (isCheap(ins) && (ins.op !== Op.Bin || ins.sub > B.Sub)));
}

function sets(ins: Ins, v: Var): boolean {
  return ins.dst === v || ins.place?.base === v;
}

/** `v` is at least, or at most, `limit`. */
class Half implements Value {
  constructor(
    readonly v: Var,
    readonly isLeast: boolean,
    readonly limit: number,
  ) {}
}

/** Two tests in a row become one. Bun's C compiler leaves them as they are. */
export class Tests {
  constructor(private readonly p: Program) {}

  /** What has the same value as `v` at the end of `all`. */
  private rootOf(v: Var, all: Ins[]): Var | null {
    const def = all.findLast(ins => sets(ins, v));
    if (v.addressed || (v.type.kind !== TK.Int && v.type.kind !== TK.U64) || v.type.open !== null) return null;
    if (def?.dst !== v || !(def.op === Op.Mov || (def.op === Op.Conv && !def.wraps && def.a!.type.kind === v.type.kind)) || all.slice(all.indexOf(def)).some(ins => sets(ins, def.a!))) return v;
    return this.rootOf(def.a!, all) ?? v;
  }

  private halfOf(test: Var, holds: boolean, all: Ins[]): Half | null {
    const def = test.defs === 1 ? test.def : null, at = def === null ? -1 : all.indexOf(def);
    if (at < 0 || all.slice(at).some(ins => def!.a === null || sets(ins, def!.a))) return null;
    if (def!.op === Op.Mov || (def!.op === Op.Un && def!.sub === B.Not)) return this.halfOf(def!.a!, holds === (def!.op === Op.Mov), all);
    if (def!.op !== Op.Bin || def!.sub < B.Lt || def!.sub > B.Ge || def!.b!.kind !== VK.Const || def!.b!.type.kind !== TK.Int) return null;
    const v = this.rootOf(def!.a!, all), isLeast = (def!.sub === B.Gt || def!.sub === B.Ge) === holds, isStrict = (def!.sub === B.Lt || def!.sub === B.Gt) === holds;
    return v === null || v.kind === VK.Const ? null : new Half(v, isLeast, def!.b!.num + (!isStrict ? 0 : isLeast ? 1 : -1));
  }

  private made(fn: Fn, op: Op, sub: B, type: Type, a: Var, b: Var | null, like: Ins): Ins {
    const ins = new Ins(op, like.pos);
    fn.vars.push((ins.dst = new Var(fn.vars.length, VK.Temp, type)));
    ins.dst.defs = 1;
    ins.dst.def = ins;
    ins.sub = sub;
    ins.a = a;
    ins.b = b;
    ins.module = like.module;
    return ins;
  }

  /** What finds out whether both hold, if they are the ends of a range. */
  private between(fn: Fn, x: Half | null, y: Half | null, like: Ins): Ins[] {
    if (x === null || y === null || x.v !== y.v || x.isLeast === y.isLeast) return [];
    const least = x.isLeast ? x.limit : y.limit, count = (x.isLeast ? y.limit : x.limit) - least + 1, t = x.v.type, ts = this.p.types;
    if (count < 1 || count > 0x80000000 || Math.abs(least) > 0x7fffffff) return [];
    const number = (n: number): Var => this.p.constant(ts.range(n, n), n, "");
    const from = this.made(fn, Op.Bin, B.Sub, ts.range(leastSum(t.lo, -least), mostSum(t.hi, -least)), x.v, number(least), like);
    return least === 0 ? [this.made(fn, Op.Bin, B.Inside, ts.bool, x.v, number(count), like)] : [from, this.made(fn, Op.Bin, B.Inside, ts.bool, from.dst!, number(count), like)];
  }

  private turned(fn: Fn, test: Var, holds: boolean, to: Ins[], like: Ins): Var {
    if (holds) return test;
    to.push(this.made(fn, Op.Un, B.Not, this.p.types.bool, test, null, like));
    return to[to.length - 1].dst!;
  }

  /** `first` goes to `second` or elsewhere, and so may `second`. */
  private merge(fn: Fn, first: Block, second: Block, ways: Map<Block, int>): boolean {
    const one = first.last(), two = second.last(), isOn = one.to === second, elsewhere = isOn ? one.other! : one.to!;
    if (two.op !== Op.Br || ways.get(second) !== 1 || second.isLoop || second.cold || second === elsewhere || (two.to === elsewhere) === (two.other === elsewhere)) return false;
    const work = second.ins.slice(0, -1), holds = two.other === elsewhere, on = holds ? two.to! : two.other!, all = [...first.ins, ...work];
    if (work.length > LONGEST || !work.every(isHarmless)) return false;
    const more = this.between(fn, this.halfOf(one.a!, isOn, all), this.halfOf(two.a!, holds, all), two);
    if (more.length === 0) {
      const join = elsewhere.last().op === Op.Jmp && elsewhere.ins.slice(0, -1).every(ins => ins.op === Op.Nop) ? elsewhere.last().to : elsewhere;
      const isChoice = ways.get(on) === 1 && !on.cold && !on.isLoop && on.last().op === Op.Jmp && (on.last().to === elsewhere || on.last().to === join) && on.ins.slice(0, -1).every(ins => ins.op === Op.Nop || isCheap(ins));
      if (!isChoice) return false;
      const a = this.turned(fn, one.a!, isOn, more, two), b = this.turned(fn, two.a!, holds, more, two);
      more.push(this.made(fn, Op.Bin, B.And, this.p.types.bool, a, b, two));
    }
    first.ins = [...first.ins.slice(0, -1), ...work, ...more, one];
    one.a = more[more.length - 1].dst;
    one.chance = one.chance < 0 || two.chance < 0 ? -1 : (isOn ? one.chance : 1 - one.chance) * (holds ? two.chance : 1 - two.chance);
    one.to = on;
    one.other = elsewhere;
    ways.set(elsewhere, ways.get(elsewhere)! - 1);
    second.ins = [new Ins(Op.Trap, fn.pos)];
    second.last().impossible = true;
    second.reachable = false;
    return true;
  }

  /** Where `first` has seen that a word is not 0, nobody has to ask again to count its zeros. */
  private noteBits(first: Block, ways: Map<Block, int>): void {
    const end = first.last();
    let test = end.a!.defs === 1 ? end.a!.def : null, next = end.other!;
    if (test?.op === Op.Un && test!.sub === B.Not && test!.a!.defs === 1) [test, next] = [test!.a!.def, end.to!];
    const at = test === null ? -1 : first.ins.indexOf(test), word = test?.a;
    if (at < 0 || test!.op !== Op.Bin || test!.sub !== B.Eq || word!.type.kind !== TK.U64 || test!.b!.kind !== VK.Const || test!.b!.str !== "0" || ways.get(next) !== 1 || end.to === end.other) return;
    for (const [n, ins] of next.ins.entries()) {
      if (ins.op !== Op.Prim || (ins.name !== "ctz64" && ins.name !== "clz64")) continue;
      const all = [...first.ins, ...next.ins.slice(0, n)], root = this.rootOf(word!, all);
      ins.hasBits = root !== null && root === this.rootOf(ins.args[0], all) && !all.slice(at).some(other => sets(other, word!));
    }
  }

  private textOf(v: Var): string | null {
    if (v.kind === VK.Const) return v.type.kind === TK.Str && v.type.lit ? v.type.str : null;
    const def = v.defs === 1 && !v.addressed ? v.def : null;
    return def?.op === Op.Mov || def?.op === Op.Conv ? this.textOf(def!.a!) : def?.name === "tail" ? this.textOf(def!.args[0]) : null;
  }

  /** What is asked about a literal is answered here. */
  private answer(ins: Ins): void {
    const place = ins.op === Op.Load && ins.isProven() && ins.place!.deref && ins.place!.projs.length === 1 ? ins.place : null, isClass = ins.op === Op.Is && ins.name === "" && ins.ty!.kind === TK.Class;
    const text = place !== null ? this.textOf(place.base) : isClass ? this.textOf(ins.a!) : null, ts = this.p.types, step = place?.projs[0];
    if (text === null) return;
    const at = step?.index?.kind === VK.Const ? step!.index!.num : -1, number = step?.field?.name === "length" ? text.length : at >= 0 && at < text.length ? text.charCodeAt(at | 0) : -1;
    if (isClass) {
      const holds = ts.isSubtype(this.p.classOf(this.p.lib([...text].some(c => c > "\xff") ? "Str16" : "Str8"), []), ins.ty!);
      ins.a = this.p.constant(holds ? ts.yes : ts.no, holds ? 1 : 0, "");
    } else if (number >= 0) {
      ins.a = this.p.constant(ts.range(number, number), number, "");
    } else {
      return;
    }
    ins.op = Op.Mov;
    ins.place = ins.ty = null;
  }

  private bothIn(fn: Fn, b: Block): void {
    for (const ins of b.ins.filter(each => each.op === Op.Bin && (each.sub === B.And || each.sub === B.Or) && each.a!.type.kind === TK.Bool)) {
      const at = b.ins.indexOf(ins), before = b.ins.slice(0, at), isBoth = ins.sub === B.And;
      const more = this.between(fn, this.halfOf(ins.a!, isBoth, before), this.halfOf(ins.b!, isBoth, before), ins);
      if (more.length === 0) continue;
      b.ins = [...before, ...more, ...b.ins.slice(at)];
      ins.op = isBoth ? Op.Mov : Op.Un;
      ins.sub = isBoth ? B.Add : B.Not;
      ins.a = more[more.length - 1].dst;
      ins.b = null;
    }
  }

  run(fn: Fn): void {
    if (fn.cold || fn.isTable || fn.directives.includes("use threaded")) return;
    countDefinitions(fn);
    for (const b of fn.blocks) for (const ins of b.ins) this.answer(ins);
    const ways = new Map<Block, int>();
    for (const b of fn.blocks) if (b.reachable) eachNext(b, to => void ways.set(to, (ways.get(to) ?? 0) + 1));
    for (const b of fn.blocks.toReversed()) {
      if (!b.reachable || b.cold) continue;
      this.bothIn(fn, b);
      if (b.last().op === Op.Br) this.noteBits(b, ways);
      while (b.last().op === Op.Br && (this.merge(fn, b, b.last().to!, ways) || this.merge(fn, b, b.last().other!, ways)));
    }
  }
}
