"use dough";
import { countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, Op, VK, Var } from "./ir.ts";
import { eachNext, replace } from "./order.ts";
import { Program } from "./program.ts";
import { TK, Type } from "./types.ts";

const FURTHEST = 65536;

/** A variable, or nothing, and a constant. */
export class Sum {
  constructor(
    readonly base: Var | null,
    readonly more: number,
  ) {}
}

export function sumOf(v: Var): Sum {
  let at = v;
  let more: number = 0;
  for (let def = at.def; at.kind !== VK.Const && at.defs === 1 && def !== null && def.a?.type.kind === TK.Int; def = at.def) {
    const isStep = def.op === Op.Bin && def.sub <= B.Sub && def.b!.kind === VK.Const;
    if (!(isStep || def.op === Op.Mov || (def.op === Op.Conv && !def.wraps)) || (def.a!.defs !== 1 && def.a!.kind !== VK.Const) || def.a!.type.hi > 2 ** 53) break;
    if (isStep) more += def.sub === B.Add ? def.b!.num : -def.b!.num;
    at = def.a!;
  }
  return at.kind === VK.Const ? new Sum(null, more + at.num) : new Sum(at, more);
}

/** The tests of neighbours against the same count. */
class Span {
  readonly seen = new Set<number>();
  wide: Var | null = null;
  constructor(
    readonly first: Block,
    readonly test: Ins,
    readonly base: Var | null,
  ) {}
}

/** Makes instructions for `fn`. */
export class Maker {
  protected like = new Ins(Op.Nop, 0);

  constructor(
    readonly fn: Fn,
    readonly p: Program,
  ) {}

  made(op: Op, sub: B, type: Type, a: Var, b: Var | null, like: Ins): Ins {
    const ins = new Ins(op, like.pos);
    ins.module = like.module;
    ins.sub = sub;
    ins.a = a;
    ins.b = b;
    ins.dst = new Var(this.fn.vars.length, VK.Temp, type);
    ins.dst.isWide = type.kind === TK.Int;
    ins.dst.def = ins;
    ins.dst.defs = 1;
    this.fn.vars.push(ins.dst);
    return ins;
  }

  number(n: number): Var {
    return this.p.constant(this.p.numberType(n), n, "");
  }

  protected compute(into: Ins[], op: B, a: Var, b: Var): Var {
    if (b.kind === VK.Const && b.num === (op === B.Mul ? 1 : 0)) return a;
    if (a.kind === VK.Const && b.kind === VK.Const) return this.number(op === B.Add ? a.num + b.num : op === B.Sub ? a.num - b.num : a.num * b.num);
    const [lo, hi] = op === B.Sub ? [-b.type.hi, -b.type.lo] : [b.type.lo, b.type.hi];
    const type = op === B.Mul ? this.p.types.range(a.type.lo * lo, a.type.hi * hi) : this.p.types.range(a.type.lo + lo, a.type.hi + hi);
    into.push(this.made(Op.Bin, op, type, a, b, this.like));
    return into[into.length - 1].dst!;
  }

  /** The end of the block waits for another test, which fails the same way. */
  testFirst(b: Block, test: Ins): void {
    const rest = new Block(this.fn.blocks.length);
    rest.isUnsettled = b.isUnsettled;
    this.fn.blocks.push(rest);
    const end = b.ins.pop()!;
    rest.ins.push(end);
    const branch = new Ins(Op.Br, end.pos);
    branch.module = end.module;
    branch.a = test.dst;
    branch.to = rest;
    branch.other = end.other;
    b.ins.push(test, branch);
  }
}

class Combiner extends Maker {
  private readonly ways = new Map<Block, int>();

  /** What follows but for rare cases, and follows nothing else. */
  private after(b: Block): Block | null {
    const end = b.last();
    const next = end.op === Op.Jmp || (end.op === Op.Br && end.other!.cold) ? end.to! : end.op === Op.Br && end.to!.cold ? end.other! : null;
    return next === null || next.cold || this.ways.get(next) !== 1 || next === this.fn.blocks[0] ? null : next;
  }

  private plus(into: Ins[], s: Span, more: number): Var {
    if (s.wide === null || more === 0) return s.wide ?? this.number(more);
    into.push(this.made(Op.Bin, B.Add, this.p.types.range(s.wide.type.lo + more, s.wide.type.hi + more), s.wide, this.number(more), s.test));
    return into[into.length - 1].dst!;
  }

  private combine(s: Span): void {
    const least = Math.min(...s.seen);
    const most = Math.max(...s.seen);
    const isPositive = (s.base?.type.lo ?? 0) + least >= 0;
    if (s.seen.size < (isPositive ? 2 : 3)) return;
    const end = s.first.ins.pop()!;
    if (s.base !== null) s.first.ins.push(this.made(Op.Conv, B.Add, s.base.type, s.base, null, s.test));
    if (s.base !== null) s.wide = s.first.last().dst;
    const last = this.plus(s.first.ins, s, most);
    s.first.ins.push(end);
    if (!isPositive) this.testFirst(s.first, this.made(Op.Bin, B.Ge, this.p.types.bool, s.wide!, this.number(0 - least), s.test));
    this.testFirst(s.first, this.made(Op.Bin, B.Inside, this.p.types.bool, last, s.test.b, s.test));
  }

  /** So that the constant becomes a part of the address. */
  private rebase(b: Block, spans: Span[]): void {
    b.ins = b.ins.flatMap(ins => {
      const index = ins.op === Op.Bin && ins.dst!.isWide && ins.sub === B.Mul ? ins.a : (ins.place?.projs.at(-1)?.index ?? null);
      const sum = index === null || index.type.lo < 0 ? null : sumOf(index);
      const span = spans.find(s => s.base === sum?.base && s.seen.has(sum!.more));
      if (span === undefined) return [ins];
      const all: Ins[] = [];
      all.push(this.made(Op.Conv, B.Add, index!.type, this.plus(all, span, sum!.more), null, ins));
      replace(ins, index!, all[all.length - 1].dst!);
      return [...all, ins];
    });
  }

  private stretch(start: Block): void {
    const spans = new Map<string, Span>(), all: Span[] = [];
    const blocks: Block[] = [];
    for (let b: Block | null = start; b !== null; b = this.after(b)) {
      blocks.push(b);
      const end = b.last();
      const test = end.op === Op.Br && end.a!.defs === 1 ? end.a!.def : null;
      if (test?.op !== Op.Bin) continue;
      const isLimit = test!.sub >= B.Lt && test!.sub <= B.Ge && test!.a!.kind !== VK.Const && test!.b!.kind !== VK.Const;
      for (const [key, s] of isLimit ? [...spans] : []) if (sumOf(test!.a!).base === s.base || sumOf(test!.b!).base === s.base) spans.delete(key);
      if (test!.sub !== B.Inside || test!.b!.defs !== 1 || !end.other!.cold) continue;
      const sum = sumOf(test!.a!);
      if ((sum.base !== null && sum.base.defs !== 1) || Math.abs(sum.more) > FURTHEST) continue;
      const key = (sum.base?.id ?? "") + ":" + test!.b!.id;
      if (!spans.has(key)) all.push(new Span(b, test!, sum.base));
      if (!spans.has(key)) spans.set(key, all[all.length - 1]);
      spans.get(key)!.seen.add(sum.more);
    }
    const begun: Span[] = [];
    for (const b of blocks) {
      if (begun.length > 0) this.rebase(b, begun);
      const s = all.find(one => one.first === b);
      if (s !== undefined) this.combine(s);
      if (s?.wide != null) begun.push(s);
    }
  }

  run(): void {
    for (const b of this.fn.blocks) eachNext(b, n => void this.ways.set(n, (this.ways.get(n) ?? 0) + 1));
    const hot = this.fn.blocks.filter(b => !b.cold);
    const follows = new Set<Block | null>(hot.map(b => this.after(b)));
    for (const b of hot) if (!follows.has(b)) this.stretch(b);
  }
}

/**
 * What reads `a[i]`, `a[i + 1]` and `a[i + 2]` one after the other asks once whether all are there, unless the program compares `i` in between.
 * The prover does away with the other tests.
 */
export function combineTests(fn: Fn, p: Program): void {
  countDefinitions(fn);
  new Combiner(fn, p).run();
}
