"use dough";
import { leastSum, mostSum } from "./exprs.ts";
import { copyOf, countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, Op, VK, Var } from "./ir.ts";
import { eachNext, layOut } from "./order.ts";
import { Program } from "./program.ts";
import { eachOperand } from "./template.ts";
import { TK, Type } from "./types.ts";

/** `v = check(old + step)`, where `old` is a copy of `v`. For a double: `v = old + check(step)`, where `check` makes a double of an integer. */
class Step {
  constructor(
    readonly old: Ins,
    readonly sum: Ins,
    readonly check: Ins,
    readonly back: Ins,
    /** Between `check` and `back`. */
    readonly copies: Ins[],
  ) {}

  part(): Var {
    return this.back.dst!.type.kind === TK.Int ? this.sum.b! : this.check.a!;
  }
}

class Span implements Value {
  constructor(
    readonly lo: number,
    readonly hi: number,
  ) {}
}

function narrowest(v: Var, depth = 0): Span {
  const def = v.defs === 1 && !v.addressed && depth < 24 ? v.def : null;
  let from = new Span(v.type.lo, v.type.hi);
  if (def === null || def.wraps || def.a?.type.kind !== TK.Int) return from;
  if (def.op === Op.Mov || def.op === Op.Conv) from = narrowest(def.a!, depth + 1);
  if (def.op === Op.Bin && def.sub <= B.Mul && def.b!.type.kind === TK.Int) {
    const x = narrowest(def.a!, depth + 3), y = narrowest(def.b!, depth + 3), most = Math.max(x.hi, -x.lo) * Math.max(y.hi, -y.lo);
    if (def.sub === B.Add) from = new Span(leastSum(x.lo, y.lo), mostSum(x.hi, y.hi));
    else if (def.sub === B.Sub) from = new Span(leastSum(x.lo, -y.hi), mostSum(x.hi, -y.lo));
    else if (most < 2 ** 53) from = new Span(x.lo >= 0 && y.lo >= 0 ? 0 : -most, most);
  }
  return new Span(Math.max(from.lo, v.type.lo), Math.min(from.hi, v.type.hi));
}

/** A block of its own for each place that the loop goes on to. */
export function waysOut(p: Program, fn: Fn, body: Block[]): Block[] {
  const ways = new Map<Block, Block>();
  const way = (to: Block): Block => {
    if (body.includes(to) || to.ins[0].op === Op.Trap) return to;
    if (!ways.has(to)) {
      const b = new Block(p.nextVar++);
      b.cold = to.cold;
      b.ins.push(new Ins(Op.Jmp, fn.pos));
      b.last().to = to;
      ways.set(to, b);
      fn.blocks.push(b);
    }
    return ways.get(to)!;
  };
  for (const b of body) {
    const end = b.last();
    if (end.to !== null) end.to = way(end.to);
    if (end.other !== null) end.other = way(end.other);
    end.targets = end.targets.map(way);
  }
  return [...ways.values()];
}

/** Returns the head of the copy. It leaves for the same places. */
export function copyLoop(p: Program, fn: Fn, body: Block[]): Block {
  const outside = new Set<Var>(), names = new Map<Var, Var>(), copies = new Map<Block, Block>();
  for (const b of fn.blocks) if (!body.includes(b)) for (const ins of b.ins) eachOperand(ins, v => void outside.add(v));
  for (const b of body) {
    const copy = new Block(p.nextVar++);
    copy.isLoop = b.isLoop;
    copy.cold = b.cold;
    copies.set(b, copy);
    for (const ins of b.ins) {
      const v = ins.dst;
      if (v === null || v.defs > 1 || outside.has(v) || v.addressed) continue;
      names.set(v, new Var(fn.vars.length, VK.Temp, v.type));
      names.get(v)!.zeroed = v.zeroed;
      fn.vars.push(names.get(v)!);
    }
  }
  for (const [b, copy] of copies) {
    for (const ins of b.ins) copy.ins.push(copyOf(ins, v => names.get(v) ?? v, t => copies.get(t) ?? t));
    fn.blocks.push(copy);
  }
  return copies.get(body[0])!;
}

/** `v` itself is taken to be none. */
export function mayBeMinusZero(fn: Fn, v: Var, seen: Set<Var>): boolean {
  if (v.kind === VK.Const) return Object.is(v.num, -0);
  if (seen.has(v)) return false;
  seen.add(v);
  if (v.kind > VK.Local || v.addressed || seen.size > 8) return true;
  const may = (ins: Ins): boolean => {
    if (ins.op === Op.Conv) return ins.a!.type.kind !== TK.Int;
    if (ins.op === Op.Bin && ins.sub === B.Add) return mayBeMinusZero(fn, ins.a!, new Set<Var>(seen)) && mayBeMinusZero(fn, ins.b!, new Set<Var>(seen));
    return ins.op !== Op.Mov || mayBeMinusZero(fn, ins.a!, seen);
  };
  return v.defs === 1 && v.def !== null ? may(v.def) : fn.blocks.some(b => b.ins.some(ins => ins.dst === v && may(ins)));
}

/** What the test at the head of a loop compares with the limit. */
function counterOf(test: Ins): Var {
  return test.a!.defs === 1 && test.a!.def?.op === Op.Mov ? test.a!.def!.a! : test.a!;
}

function isOnceARound(body: Block[], steps: Step[]): boolean {
  const homes = steps.map(s => body.find(b => b.ins.includes(s.back))!);
  return homes.every((home, i) => {
    const after = new Set<Block>([home]);
    for (const b of after) eachNext(b, to => void (to !== body[0] && body.includes(to) && after.add(to)));
    return homes.every((other, k) => k === i || !after.has(other));
  });
}

const HALF = 2 ** 52;

/**
 * A sum that only grows, and that a loop does not look at, fits all along if it fits in the end. What is added has room in 64 bits if the rounds are counted.
 * One that goes both ways, once a round, fits all along if it starts far enough from its limits for so many rounds.
 * So a double to which integers are added is not rounded, if it starts as a small integer. Otherwise a copy of the loop goes on with it.
 */
export class Sums {
  constructor(private readonly p: Program) {}

  private add(fn: Fn, to: Block, op: Op, type: Type | null, a: Var | null, like: Ins): Ins {
    const ins = new Ins(op, like.pos);
    if (type !== null) fn.vars.push((ins.dst = new Var(fn.vars.length, VK.Temp, type)));
    ins.a = a;
    ins.module = like.module;
    ins.site = like.site;
    to.ins.push(ins);
    return ins;
  }

  /** What sets the limit of the loop anew each round, to the same. Undefined if it can change. */
  private limitOf(head: Block, sets: Map<Var, int>): Ins | null | undefined {
    const test = head.last().a!.def!, limit = test.b!, def = limit.def, isPlain = (ins: Ins): boolean => ins === test || ins === def || ins === head.last() || (ins.dst === test.a && ins.op === Op.Mov);
    if (limit.addressed || counterOf(test).addressed || !head.ins.every(isPlain)) return undefined;
    if (!sets.has(limit)) return null;
    const list = def?.op === Op.Len && limit.defs === 1 && def!.place!.isVar() ? def!.place!.base : null;
    return list !== null && list.type.kind === TK.Slice && list.kind !== VK.Global && !list.addressed && !sets.has(list) ? def : undefined;
  }

  /** The loop goes `rounds` times at a stretch if `sums` are small, or else once. Returns what leads into it. */
  private inStretches(fn: Fn, head: Block, again: Ins | null, sums: Var[], rounds: number, before: Block, slow: Block | null): Block {
    const p = this.p, ts = p.types, test = head.last().a!.def!, i = counterOf(test), limit = test.b!;
    const block = (): Block => {
      fn.blocks.push(new Block(p.nextVar++));
      return fn.blocks[fn.blocks.length - 1];
    };
    const ask = (b: Block, op: B, x: Var, y: Var, to: Block, other: Block): void => {
      const holds = this.add(fn, b, Op.Bin, ts.bool, x, test), end = this.add(fn, b, Op.Br, null, holds.dst, test);
      holds.sub = op;
      holds.b = y;
      end.to = to;
      end.other = other;
    };
    const number = (n: number): Var => p.constant(ts.range(n, n), n, "");
    const outer = block(), many = block(), one = block(), both = block(), near = block(), all = block(), enter = block(), next = block();
    let at = outer;
    if (again !== null) outer.ins.push(...head.ins.splice(head.ins.indexOf(again), 1));
    for (const [n, v] of sums.entries()) {
      const then = n + 1 < sums.length ? block() : many;
      if (v.type.kind !== TK.Int) {
        this.askIfSmall(fn, at, v, then, slow!, test);
        at = then;
        continue;
      }
      const second = block();
      ask(at, B.Ge, v, number(-HALF), second, one);
      ask(second, B.Le, v, number(HALF), then, one);
      at = then;
    }
    const step = this.add(fn, many, Op.Mov, ts.range(1, rounds), number(rounds), test).dst!;
    this.add(fn, one, Op.Mov, null, number(1), test).dst = step;
    const far = this.add(fn, both, Op.Bin, ts.range(i.type.lo, i.type.hi + rounds), i, test);
    far.b = step;
    ask(both, B.Lt, far.dst!, limit, near, all);
    const until = this.add(fn, all, Op.Conv, ts.range(Math.min(i.type.lo, limit.type.lo), limit.type.hi), limit, test).dst!, fits = this.add(fn, near, Op.Conv, until.type, far.dst, test);
    fits.checked = until.isWide = true;
    this.add(fn, near, Op.Mov, null, fits.dst, test).dst = until;
    for (const b of [many, one]) this.add(fn, b, Op.Jmp, null, null, test).to = both;
    for (const b of [near, all]) this.add(fn, b, Op.Jmp, null, null, test).to = enter;
    this.add(fn, enter, Op.Jmp, null, null, test).to = head;
    ask(next, B.Lt, i, limit, outer, head.last().other!);
    test.b = until;
    head.last().other = next;
    before.last().to = outer;
    outer.isLoop = one.cold = near.cold = true;
    return enter;
  }

  private askIfSmall(fn: Fn, b: Block, v: Var, yes: Block, no: Block, like: Ins): void {
    const is = this.add(fn, b, Op.Is, this.p.types.bool, v, like), end = this.add(fn, b, Op.Br, null, is.dst, like);
    is.ty = this.p.types.range(-HALF, HALF);
    end.to = yes;
    end.other = no;
  }

  private stepOf(back: Ins): Step | null {
    const once = (v: Var | null, op: Op): Ins | null => (v !== null && v.defs === 1 && v.def?.op === op ? v.def : null);
    const copies: Ins[] = [];
    let last = back;
    while (last.op === Op.Mov && once(last.a, Op.Mov) !== null) copies.push((last = last.a!.def!));
    const added = back.op === Op.Mov && !back.dst!.addressed && back.dst!.type === this.p.types.f64 ? once(last.a, Op.Bin) : null;
    if (added !== null) {
      const made = once(added.b, Op.Conv), was = added.a === back.dst ? added : once(added.a, Op.Mov);
      const isSo = added.sub === B.Add && made?.a!.type.kind === TK.Int && was?.a === back.dst;
      return isSo ? new Step(was!, added, made!, back, copies) : null;
    }
    const check = back.op === Op.Mov && !back.dst!.addressed ? once(last.a, Op.Conv) : null, sum = once(check?.a ?? null, Op.Bin), old = once(sum?.a ?? null, Op.Mov);
    if (sum === null || !check!.checked || sum.sub !== B.Add || sum.checked || sum.dst!.type.kind !== TK.Int) return null;
    return sum.a === back.dst ? new Step(sum, sum, check!, back, copies) : old?.a === back.dst ? new Step(old!, sum, check!, back, copies) : null;
  }

  /** How often the loop can go round. */
  private rounds(body: Block[], steps: Step[], sets: Map<Var, int>): number {
    const head = body[0], test = head.last().op === Op.Br ? head.last().a!.def : null;
    if (test?.op !== Op.Bin || test!.sub !== B.Lt || test!.a!.type.kind !== TK.Int || body.includes(head.last().other!)) return Infinity;
    const i = counterOf(test!), step = steps.find(s => s.back.dst === i);
    if (step === undefined || sets.get(i) !== 1 || narrowest(step.sum.b!).lo < 1) return Infinity;
    if (head.last().a!.defs !== 1 || !head.ins.includes(test!) || (i !== test!.a && !head.ins.includes(test!.a!.def!))) return Infinity;
    const around = new Set<Block>([head]);
    let isBack = false;
    for (const b of around) if (!b.ins.includes(step.back)) eachNext(b, to => void (to === head ? (isBack = true) : body.includes(to) && around.add(to)));
    return isBack ? Infinity : test!.b!.type.hi - i.type.lo;
  }

  private putOff(fn: Fn, v: Var, steps: Step[], before: Block, leaving: Block[]): void {
    const ts = this.p.types, like = steps[0].check;
    const add = (to: Block, op: Op, type: Type, a: Var | null): Ins => this.add(fn, to, op, type, a, like);
    const enter = before.ins.pop()!, more = add(before, Op.Zero, ts.i64, null).dst!;
    before.ins.push(enter);
    for (const s of steps) {
      s.check.a = s.part();
      fn.vars.push((s.check.dst = new Var(fn.vars.length, VK.Temp, ts.i64)));
      s.check.checked = false;
      for (const ins of [s.old, s.sum, ...s.copies]) ins.op = Op.Nop;
      s.back.op = Op.Bin;
      s.back.sub = B.Add;
      s.back.wraps = true;
      s.back.dst = s.back.a = more;
      s.back.b = s.check.dst;
    }
    for (const b of v.type.kind === TK.Int ? [] : leaving.slice()) {
      const end = b.ins.pop()!, whole = add(b, Op.Conv, ts.int, more), double = add(b, Op.Conv, v.type, whole.dst), sum = add(b, Op.Bin, v.type, v);
      sum.b = double.dst;
      whole.checked = true;
      add(b, Op.Mov, v.type, sum.dst).dst = v;
      b.ins.push(end);
    }
    for (const b of v.type.kind === TK.Int ? leaving.slice() : []) {
      const end = b.ins.pop()!, whole = add(b, Op.Conv, ts.range(-(2 ** 54), 2 ** 54), more), sum = add(b, Op.Bin, ts.range(-(2 ** 55), 2 ** 55), v);
      const check = add(b, Op.Conv, v.type, sum.dst);
      sum.b = whole.dst;
      whole.checked = check.checked = true;
      add(b, Op.Mov, v.type, check.dst).dst = v;
      b.ins.push(end);
    }
  }

  private loop(fn: Fn, body: Block[]): boolean {
    const steps: Step[] = [], sets = new Map<Var, int>(), uses = new Map<Var, int>(), ways: Block[] = [];
    for (const b of body) {
      for (const ins of b.ins) {
        if ((ins.throws && ins.handler !== null) || ins.op === Op.Suspend || ins.op === Op.Ret || ins.isInHole) return false;
        if (ins.dst !== null) sets.set(ins.dst, (sets.get(ins.dst) ?? 0) + 1);
      }
    }
    for (const b of body) {
      for (const ins of b.ins) {
        const step = this.stepOf(ins), since = step === null ? -1 : b.ins.indexOf(step.old);
        if (since >= 0 ? b.ins.slice(since, b.ins.indexOf(ins)).every(other => other.dst !== ins.dst) : step !== null && sets.get(ins.dst!) === 1 && sets.has(step.old.dst!)) steps.push(step!);
      }
    }
    const rounds = steps.length < 2 ? Infinity : this.rounds(body, steps, sets);
    if (rounds === Infinity) return false;
    for (const b of fn.blocks) {
      if (!body.includes(b)) eachNext(b, to => void (body.includes(to) && ways.push(b)));
      for (const ins of b.ins) eachOperand(ins, v => void ((v.defs === 1 || body.includes(b)) && uses.set(v, (uses.get(v) ?? 0) + 1)));
    }
    if (ways.length !== 1 || ways[0].last().op !== Op.Jmp) return false;
    const startsKnown = (v: Var): boolean => ways[0].ins.some(ins => ins.dst === v && ins.a?.kind === VK.Const);
    const isFollowed = steps.every(s => startsKnown(s.back.dst!));
    const growing: Var[] = [], swinging: Var[] = [], doubles: Var[] = [], again = this.limitOf(body[0], sets);
    let widest: number = 1;
    for (const v of new Set<Var>(steps.map(s => s.back.dst!))) {
      const mine = steps.filter(s => s.back.dst === v), parts = mine.map(s => narrowest(s.part())), most = parts.reduce<number>((all, t) => all + Math.max(t.hi, -t.lo), 0);
      const isAlone = (s: Step): boolean => [s.old, s.sum, s.check, ...s.copies].every(ins => uses.get(ins.dst!) === 1);
      if (uses.get(v) !== mine.length || sets.get(v) !== mine.length || !mine.every(isAlone)) continue;
      if (v.type.kind !== TK.Int) {
        const size = body.reduce<int>((n, b) => n + b.ins.length, 0), isQuick = body.every(b => b.ins.every(ins => ins.op < Op.New || ins.op > Op.CallValue));
        if (again === undefined || most > 2 ** 40 || size > 60 || !isQuick || mayBeMinusZero(fn, v, new Set<Var>())) continue;
        doubles.push(v);
        widest = Math.max(widest, most);
      } else if (parts.every(t => t.lo >= 0)) {
        if (rounds * most < 2 ** 62 && !(most <= 1 && isFollowed)) growing.push(v);
      } else if (again !== undefined && isOnceARound(body, mine) && most <= 2 ** 40 && v.type === this.p.types.int) {
        swinging.push(v);
        widest = Math.max(widest, most);
      }
    }
    swinging.push(...doubles);
    if (growing.length + swinging.length === 0) return false;
    const copy = doubles.length === 0 ? null : copyLoop(this.p, fn, body), slow = copy === null ? null : new Block(this.p.nextVar++);
    if (slow !== null) {
      fn.blocks.push(slow);
      this.add(fn, slow, Op.Jmp, null, null, ways[0].last()).to = copy;
    }
    const before = swinging.length === 0 ? ways[0] : this.inStretches(fn, body[0], again ?? null, swinging, Math.floor((HALF - 1) / widest), ways[0], slow);
    const leaving = waysOut(this.p, fn, body);
    for (const v of growing.concat(swinging)) this.putOff(fn, v, steps.filter(s => s.back.dst === v), before, leaving);
    return true;
  }

  run(fn: Fn): void {
    const heads = fn.blocks.filter(b => b.isLoop && b.loopEnd - b.order <= 40 && !fn.blocks.slice(b.order + 1, b.loopEnd).some(inner => inner.isLoop));
    if (heads.length === 0 || fn.isTable || fn.directives.includes("use threaded")) return;
    countDefinitions(fn);
    if (heads.filter(head => this.loop(fn, fn.blocks.slice(head.order, head.loopEnd))).length === 0) return;
    for (const b of fn.blocks) b.ins = b.ins.filter(ins => ins.op !== Op.Nop);
    layOut(fn);
    for (const b of fn.blocks) b.after = b.isLoop ? (fn.blocks.at(b.loopEnd) ?? null) : null;
  }
}
