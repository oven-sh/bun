"use dough";
import { B, Block, Ins, Op, VK, Var } from "./ir.ts";
import { Counted } from "./loops.ts";
import { Tree } from "./numbering.ts";
import { Program } from "./program.ts";
import { Maker } from "./spans.ts";
import { eachOperand } from "./template.ts";
import { TK } from "./types.ts";

/** By the names of the factors. */
type Terms = Map<string, number>;

class Bounds {
  constructor(
    readonly lo: number,
    readonly hi: number,
  ) {}

  fit(): boolean {
    return this.lo >= -2147483648 && this.hi <= 2147483647;
  }
}

function factorsOf(names: string): string[] {
  return names.split(" ").filter(name => name !== "");
}

function plus(a: Terms, b: Terms, times: number): Terms {
  const sum = new Map<string, number>(a);
  for (const [name, n] of b) sum.set(name, (sum.get(name) ?? 0) + n * times);
  for (const [name, n] of [...sum]) if (n === 0) sum.delete(name);
  return sum;
}

function product(a: Terms, b: Terms): Terms {
  let all: Terms = new Map<string, number>();
  for (const [x, m] of a)
    for (const [y, n] of b) all = plus(all, new Map<string, number>([[(x + y).split(" ").sort().join(" ").trim() + " ", 1]]), m * n);
  return all;
}

function acts(ins: Ins): boolean {
  return (ins.op > Op.Load && ins.op < Op.Len) || (ins.op >= Op.New && ins.op < Op.Jmp) || (ins.dst?.defs ?? 0) > 1;
}

/** 0 unless it is `2 ** k - 1`. */
function widthOf(mask: Var): int {
  return mask.kind === VK.Const && mask.num > 0 && mask.num < 2 ** 30 && ((mask.num + 1) & mask.num) === 0 ? 32 - Math.clz32(mask.num) : 0;
}

/**
 * Who has nothing but doubles multiplies in halves, and adds up the parts of a digit and of the carry apart. `v & (2 ** k - 1)` is `v - 2
 * ** k * (v >> k)`, so `digit + carry * 2 ** k` may come to one product. That takes operands with which nothing wraps around. The other
 * copy of the loop sees to the rest.
 */
class Limbs extends Maker {
  private readonly entry: Block;
  private readonly line: Block[];
  private readonly all: Ins[];
  private readonly atoms = new Map<string, Var>();
  private readonly names = new Map<Var, string>();
  private readonly assumed = new Map<string, number>();
  private products = 0;

  constructor(
    p: Program,
    private readonly tree: Tree,
    private readonly c: Counted,
  ) {
    super(tree.fn, p);
    this.entry = this.fn.blocks[tree.before[c.head.order].find(from => from < c.head.order)!];
    this.line = this.fn.blocks.slice(c.head.order, c.head.loopEnd);
    this.all = this.line.flatMap(b => b.ins.slice());
  }

  /** What computes it, if that is arithmetic on integers. */
  private source(v: Var): Ins | null {
    const def = v.kind !== VK.Const && v.defs === 1 ? v.def : null;
    const isCopy = def?.op === Op.Mov || (def?.op === Op.Conv && !def!.wraps);
    return def?.a?.type.kind === TK.Int && def!.a!.defs < 2 && (isCopy || def!.op === Op.Bin || def!.sub === B.ToInt32) ? def : null;
  }

  /** What is read twice has one name. */
  private nameOf(v: Var): string {
    const def = this.source(v);
    if (def !== null && def.op <= Op.Conv) return this.nameOf(def.a!);
    if (this.names.has(v)) return this.names.get(v)!;
    const load = v.defs !== 1 ? null : v.def?.op === Op.Conv && v.def!.a!.defs === 1 ? v.def!.a!.def : v.def;
    const place =
      load?.op === Op.Load && this.all.includes(load!) && this.all.indexOf(load!) < this.all.findIndex(acts) ? load!.place! : null;
    const name =
      place === null
        ? "v" + v.id
        : "p" + place.base.id + place.projs.map(s => "." + (s.field?.key ?? s.index?.id ?? "") + ":" + (s.index?.num ?? "")).join("");
    if (!this.atoms.has(name)) this.atoms.set(name, v);
    this.names.set(v, name);
    return name;
  }

  private termsOf(v: Var): Terms {
    const one = (name: string, n: number): Terms => new Map<string, number>([[name, n]]);
    const def = this.source(v),
      by = def?.b?.kind === VK.Const ? def!.b!.num : -1;
    if (v.kind === VK.Const) return one(" ", v.num);
    if (def !== null && def.op !== Op.Bin) return this.termsOf(def.a!);
    if (def === null || def.b!.defs > 1) return one(this.nameOf(v) + " ", 1);
    if (def.sub <= B.Sub) return plus(this.termsOf(def.a!), this.termsOf(def.b!), def.sub === B.Add ? 1 : -1);
    if (def.sub === B.Mul) this.products++;
    if (def.sub === B.Mul) return product(this.termsOf(def.a!), this.termsOf(def.b!));
    if (def.sub === B.Shr && by > 0 && by < 31) return one(by + ">" + this.nameOf(def.a!) + " ", 1);
    if (def.sub === B.Shl && by > 0 && def.a!.type.lo >= 0 && def.a!.type.hi * 2 ** by <= 2147483647)
      return product(this.termsOf(def.a!), one(" ", 2 ** by));
    const width = def.sub === B.And ? widthOf(def.b!) : 0;
    return width === 0
      ? one(this.nameOf(v) + " ", 1)
      : plus(this.termsOf(def.a!), one(width + ">" + this.nameOf(def.a!) + " ", 1), -(2 ** width));
  }

  /** NaN if something may wrap around. */
  private boundsOf(v: Var): Bounds {
    const def = this.source(v),
      below = this.assumed.get(v.kind === VK.Const ? "" : this.nameOf(v));
    if (below !== undefined) return new Bounds(0, below - 1);
    if (def === null || (def.b?.defs ?? 0) > 1) return new Bounds(v.type.lo, v.type.hi);
    const a = this.boundsOf(def.a!);
    if (def.op !== Op.Bin)
      return a.fit() || (def.op <= Op.Conv && v.type.hi >= def.a!.type.hi && v.type.lo <= def.a!.type.lo) ? a : new Bounds(NaN, NaN);
    const b = this.boundsOf(def.b!),
      corners = [a.lo * b.lo, a.lo * b.hi, a.hi * b.lo, a.hi * b.hi];
    if (def.sub <= B.Sub) return def.sub === B.Add ? new Bounds(a.lo + b.lo, a.hi + b.hi) : new Bounds(a.lo - b.hi, a.hi - b.lo);
    if (def.sub === B.Mul) return new Bounds(Math.min(...corners), Math.max(...corners));
    if (!a.fit() || !b.fit()) return new Bounds(NaN, NaN);
    return def.sub === B.Shr && b.lo === b.hi && b.lo < 32 && b.lo >= 0
      ? new Bounds(a.lo >> b.lo, a.hi >> b.lo)
      : new Bounds(v.type.lo, v.type.hi);
  }

  private users(v: Var): Ins[] {
    return this.all.filter(ins => {
      let uses = false;
      eachOperand(ins, u => void (uses ||= u === v));
      return uses;
    });
  }

  /** Ends `from` with the test that `v` is below `most`. Returns what follows. */
  private provided(from: Block, v: Var, most: number, otherwise: Block): Block {
    const next = new Block(this.fn.blocks.length),
      branch = new Ins(Op.Br, this.like.pos);
    from.ins.push(this.made(Op.Bin, B.Inside, this.p.types.bool, v, this.number(most), this.like));
    branch.a = from.last().dst;
    branch.to = next;
    branch.other = otherwise;
    next.isUnsettled = from.isUnsettled;
    from.ins.push(branch);
    this.fn.blocks.push(next);
    return next;
  }

  private rewrite(sum: Terms, digit: Ins, low: Ins, carry: Ins, k: int): void {
    const slow = this.c.slow,
      ts = this.p.types,
      away = this.c.leave(),
      earlier = this.all.slice(0, this.all.indexOf(digit));
    const first = this.entry.ins.splice(0),
      where = this.line.find(b => b.ins.includes(digit))!,
      rest = where.ins.splice(where.ins.indexOf(digit));
    let before = this.entry,
      at = where;
    for (const [name, most] of this.assumed) {
      const v = this.atoms.get(name)!,
        isFixed = !earlier.some(ins => ins.dst === v);
      const start = first.find(ins => v.def?.op === Op.Mov && ins.dst === v.def!.a)?.a ?? null;
      if (isFixed || (start?.defs === 1 && !first.some(ins => ins.dst === start)))
        before = this.provided(before, isFixed ? v : start!, most, slow);
      const asks = earlier.find(
        ins => ins.op === Op.Br && ins.a!.def?.op === Op.Is && ins.a!.def!.ty === ts.i32 && ins.a!.def!.a === v.def?.a && ins.other!.cold,
      );
      if (!isFixed && asks === undefined) at = this.provided(at, v, most, away);
      if (isFixed || asks === undefined) continue;
      asks.a!.def!.ty = ts.range(0, most - 1);
      asks.other = away;
      this.atoms.set(name, v.def!.a!);
    }
    before.ins.push(...first);
    const narrow = (name: string): Var => {
      at.ins.push(this.made(Op.Conv, B.Add, ts.range(0, this.assumed.get(name)! - 1), this.atoms.get(name)!, null, this.like));
      return at.last().dst!;
    };
    let whole = this.number(0);
    for (const [names, n] of [...sum].sort((x, y) => factorsOf(y[0]).length - factorsOf(x[0]).length)) {
      const term = factorsOf(names).reduce<Var>((made, name) => this.compute(at.ins, B.Mul, narrow(name), made), this.number(n));
      whole = this.compute(at.ins, B.Add, term, whole);
    }
    const cut = this.made(Op.Un, B.ToInt32, ts.i32, whole, null, this.like);
    const quotient = this.made(Op.Bin, B.IDiv, ts.range(0, Math.ceil(whole.type.hi / 2 ** k) + 1), whole, this.number(2 ** k), this.like);
    at.ins.push(cut, quotient, ...rest);
    for (const end of this.all.slice(this.all.indexOf(digit))) {
      const test = end.op === Op.Br ? end.a!.def : null;
      if (
        test?.op !== Op.Is ||
        test!.ty !== ts.i32 ||
        test!.a!.type.kind !== TK.Int ||
        test!.a === carry.dst ||
        !this.boundsOf(test!.a!).fit()
      )
        continue;
      end.op = Op.Jmp;
      end.a = end.other = null;
    }
    low.a = cut.dst;
    carry.op = Op.Conv;
    carry.sub = B.Add;
    carry.a = quotient.dst;
    carry.b = null;
  }

  private tryWith(low: Ins): boolean {
    const k = low.op === Op.Bin && low.sub === B.And ? widthOf(low.b!) : 0,
      digit = k === 0 ? null : this.source(low.a!);
    const high =
      digit?.sub !== B.ToInt32
        ? undefined
        : this.users(low.a!).find(ins => ins.op === Op.Bin && ins.sub === B.Shr && ins.b!.kind === VK.Const && ins.b!.num === k);
    if (high === undefined || !this.all.includes(digit!) || this.all.slice(0, this.all.indexOf(digit!)).some(acts)) return false;
    let carry = high;
    for (
      let next = this.users(high.dst!);
      next.length === 1 && next[0].op === Op.Bin && next[0].sub === B.Add;
      next = this.users(carry.dst!)
    )
      carry = next[0];
    this.products = 0;
    const sum = plus(plus(this.termsOf(low.a!), this.termsOf(carry.dst!), 2 ** k), this.termsOf(high.dst!), -(2 ** k));
    const terms = [...sum.keys()],
      left = terms.filter(names => factorsOf(names).length > 1);
    const late = [...this.entry.ins, ...this.all.slice(this.all.indexOf(digit!))];
    const isReady = (name: string): boolean =>
      this.atoms.has(name) && this.atoms.get(name)!.defs < 2 && !late.some(ins => ins.dst === this.atoms.get(name));
    if (left.length === 0 || left.length * 2 > this.products || [...sum.values()].some(n => n < 0 || n > 4)) return false;
    if (!terms.every(names => factorsOf(names).length <= 2 && factorsOf(names).every(isReady))) return false;
    for (let bits = 30; bits >= k; bits--) {
      for (const name of terms.flatMap(factorsOf)) this.assumed.set(name, 2 ** bits);
      for (const name of left.flatMap(factorsOf)) this.assumed.set(name, 2 ** k);
      if (!this.boundsOf(low.a!).fit() || !this.boundsOf(carry.dst!).fit()) continue;
      this.like = digit!;
      this.rewrite(sum, digit!, low, carry, k);
      return true;
    }
    this.assumed.clear();
    return false;
  }

  run(): void {
    const isStraight = this.line.every(b => b === this.c.head || this.tree.before[b.order].length === 1);
    if (isStraight && this.tree.before[this.c.head.order].length === 2 && this.c.slow.last().to?.isLoop === true)
      this.all.some(ins => this.tryWith(ins));
  }
}

export function joinLimbs(p: Program, tree: Tree, c: Counted): void {
  new Limbs(p, tree, c).run();
}
