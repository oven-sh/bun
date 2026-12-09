// A switch becomes tables, tests of bits and comparisons.
import { i64, int, u64, wrapI64 } from "dough";
import { branchAt } from "./flow.ts";
import { link } from "./edges.ts";
import { Block, Cases, Cc, Fn, Ins, insertBefore as ahead, Op, Ty, unlink } from "./ir.ts";
import { lowBits } from "./known.ts";
import { chanceOf, jumpAt } from "./order.ts";

const LEAST_FOR_TABLE = 10;

class SwitchLowering {
  isHot = false;
  private readonly weights: number[];
  private readonly isOpen: boolean;
  private readonly start: Block;

  constructor(
    private readonly fn: Fn,
    b: Block,
    private readonly v: Ins,
    private readonly cases: Cases,
  ) {
    this.start = b;
    this.isOpen = cases.otherwise.first!.op !== Op.Unreachable;
    this.weights =
      cases.chances.length > 0
        ? cases.chances.slice()
        : cases.to.map(to => chanceOf(fn, b, b.succ.indexOf(to)) / cases.to.filter(it => it === to).length);
  }

  /** A block of its own for each way, which brings the target what the switch has. */
  private wayTo(to: Block): Block {
    const way = this.fn.newBlock();
    const n = to.pred.indexOf(this.start);
    for (const phi of to.phis) phi.args.push(phi.args[n]);
    jumpAt(this.fn, way, to);
    return way;
  }

  private branch(at: Block, c: Ins, yes: Block, no: Block, chance: number): void {
    branchAt(this.fn, at, at.append(c), yes, no, false);
    at.chance = chance;
    at.isChanceTold = true;
  }

  private minus(at: Block, low: i64): Ins {
    return low === 0n ? this.v : at.append(this.fn.make2(Op.Add, this.v.ty, this.v, this.fn.const(this.v.ty, wrapI64(-low))));
  }

  private sum(from: int, until: int): number {
    let all: number = 0.0;
    for (let k = from; k < until; k++) all += this.weights[k];
    return all;
  }

  /** What lies outside goes on as no case does. Returns the block for the rest. */
  private bound(at: Block, index: Ins, span: i64, chance: number): Block {
    const inside = this.fn.newBlock();
    this.branch(at, this.fn.compare(Cc.Be, index, this.fn.const(index.ty, span)), inside, this.wayTo(this.cases.otherwise), chance);
    return inside;
  }

  private table(at: Block, from: int, until: int, low: i64, index: Ins, size: int = 0): void {
    const c = this.cases;
    const dense = new Cases(this.wayTo(c.otherwise));
    dense.size = size;
    const ways = new Map<Block, Block>();
    const all = this.sum(from, until);
    link(at, dense.otherwise);
    for (let k = from; k < until; k++) {
      if (!ways.has(c.to[k])) link(at, ways.set(c.to[k], this.wayTo(c.to[k])).get(c.to[k])!);
      dense.low.push(c.low[k] - low);
      dense.high.push(c.high[k] - low);
      dense.to.push(ways.get(c.to[k])!);
      if (c.chances.length > 0) dense.chances.push(this.weights[k] / (all + 1e-9));
    }
    const wide = index.ty === Ty.I64 ? index : at.append(this.fn.make1(Op.Zext, Ty.I64, index));
    at.append(this.fn.make1(Op.Switch, Ty.Void, wide)).y = this.fn.switches.push(dense) - 1;
    at.end.x = 1;
  }

  /** `beyond`: whether the index lies outside, if that has not been seen to. */
  private bits(at: Block, from: int, until: int, low: i64, index: Ins, rest: number, beyond: Ins | null): void {
    const [fn, c] = [this.fn, this.cases];
    const targets = [...new Set(c.to.slice(from, until))];
    const by = index.ty === Ty.I32 ? index : at.append(fn.make1(Op.Trunc, Ty.I32, index));
    let left = this.sum(from, until) + rest;
    for (const to of targets) {
      let [mask, upper, weight]: [u64, u64, number] = [0n, 0n, 0.0];
      for (let k = from; k < until; k++) {
        if (c.to[k] !== to) continue;
        const [first, end] = [int(c.low[k] - low), int(c.high[k] - low) + 1];
        mask |= lowBits(Math.min(end, 64)) ^ lowBits(Math.min(first, 64));
        upper |= lowBits(Math.max(end - 64, 0)) ^ lowBits(Math.max(first - 64, 0));
        weight += this.weights[k];
      }
      let word = fn.const(Ty.I64, wrapI64(mask));
      if (upper !== 0n)
        word = at.append(fn.make3(Op.Select, Ty.I64, at.append(fn.compare(Cc.B, by, fn.int(64))), word, fn.const(Ty.I64, wrapI64(upper))));
      if (beyond !== null) word = at.append(fn.make3(Op.Select, Ty.I64, beyond, fn.const(Ty.I64, 0n), word));
      const moved = at.append(fn.make2(Op.Shr, Ty.I64, word, by));
      const next = fn.newBlock();
      this.branch(
        at,
        fn.compare(Cc.Ne, at.append(fn.make2(Op.And, Ty.I64, moved, fn.const(Ty.I64, 1n))), fn.const(Ty.I64, 0n)),
        this.wayTo(to),
        next,
        weight / left,
      );
      left -= weight;
      at = next;
    }
    jumpAt(fn, at, this.wayTo(c.otherwise));
  }

  /** All of them go the same way. */
  private byTable(at: Block, from: int, until: int, most: i64, chance: number): void {
    const [fn, c] = [this.fn, this.cases];
    const it = at.append(fn.make1(Op.Lookup, Ty.I32, this.v.ty === Ty.I64 ? this.v : at.append(fn.make1(Op.Zext, Ty.I64, this.v))));
    const entries: Ins[] = [];
    for (let value: i64 = 0n, k = from; value <= most; value++) {
      if (k < until - 1 && c.high[k] < value) k++;
      entries.push(fn.int(c.low[k] <= value && value <= c.high[k] ? 1 : 0));
    }
    it.x = entries.length;
    it.list = entries;
    this.branch(at, fn.compare(Cc.Ne, it, fn.int(0)), this.wayTo(c.to[from]), this.wayTo(c.otherwise), chance);
  }

  /** What happens most of the time is tested first. Returns the block for the rest. */
  peel(at: Block, rest: number): Block {
    const c = this.cases;
    for (let left = this.sum(0, c.to.length) + rest; c.chances.length > 0 && c.to.length > 1;) {
      let best = 0;
      for (let k = 1; k < c.to.length; k++) if (this.weights[k] > this.weights[best]) best = k;
      if (this.weights[best] < left * 0.4 || c.low[best] !== c.high[best]) break;
      const next = this.fn.newBlock();
      const test = this.fn.compare(Cc.Eq, this.v, this.fn.const(this.v.ty, c.low[best]));
      this.branch(at, test, this.wayTo(c.to[best]), next, this.weights[best] / left);
      left -= this.weights[best];
      c.low.splice(best, 1);
      c.high.splice(best, 1);
      c.to.splice(best, 1);
      this.weights.splice(best, 1);
      at = next;
    }
    return at;
  }

  /** The value is known to lie between `least` and `most`. `rest`: how likely no case is. */
  lower(at: Block, from: int, until: int, least: i64, most: i64, rest: number): void {
    const [fn, c, count] = [this.fn, this.cases, until - from];
    if (count === 0) return jumpAt(fn, at, this.wayTo(c.otherwise));
    const [low, high, all] = [c.low[from], c.high[until - 1], this.sum(from, until)];
    const isInside = !this.isOpen || (least >= low && most <= high);
    const span = wrapI64(high - low);
    if (count === 1) {
      if (isInside) return jumpAt(fn, at, this.wayTo(c.to[from]));
      let test = fn.compare(Cc.Eq, this.v, fn.const(this.v.ty, low));
      if (low !== high && least >= low) test = fn.compare(Cc.Le, this.v, fn.const(this.v.ty, high));
      else if (low !== high) test = fn.compare(Cc.Be, this.minus(at, low), fn.const(this.v.ty, span));
      return this.branch(at, test, this.wayTo(c.to[from]), this.wayTo(c.otherwise), all / (all + rest));
    }
    const targets = new Set(c.to.slice(from, until)).size;
    let values: i64 = 0n;
    for (let k = from; k < until; k++) values += span >= 0n && span < 0x10000n ? c.high[k] - c.low[k] + 1n : 0n;
    if (count === 2 && targets === 1 && low >= 0n) {
      // They differ in one bit, like the two cases of letters.
      const apart = c.low[from + 1] - low;
      if ((apart & (apart - 1n)) === 0n && high - c.high[from] === apart && (low & apart) === 0n && (low ^ c.high[from]) < apart) {
        const moved = at.append(
          fn.make2(
            Op.Add,
            this.v.ty,
            at.append(fn.make2(Op.Or, this.v.ty, this.v, fn.const(this.v.ty, apart))),
            fn.const(this.v.ty, -low - apart),
          ),
        );
        return this.branch(
          at,
          fn.compare(Cc.Be, moved, fn.const(this.v.ty, c.high[from] - low)),
          this.wayTo(c.to[from]),
          this.wayTo(c.otherwise),
          all / (all + rest),
        );
      }
    }
    const areRanges = count > 2 || (low < c.high[from] && c.low[from + 1] < high);
    if (targets === 1 && areRanges && !this.start.isCold && least >= 0n && most > 63n && most < 256n)
      return this.byTable(at, from, until, most, all / (all + rest));
    if (targets === 1 && areRanges && count === 2 && span > 0n && span < 0x40000000n) {
      const isInFirst = at.append(fn.compare(Cc.Be, this.minus(at, low), fn.const(this.v.ty, c.high[from] - low)));
      const either = at.append(fn.make3(Op.Select, this.v.ty, isInFirst, fn.const(this.v.ty, high), this.v));
      const moved = at.append(fn.make2(Op.Add, this.v.ty, either, fn.const(this.v.ty, wrapI64(-c.low[from + 1]))));
      const test = fn.compare(Cc.Be, moved, fn.const(this.v.ty, high - c.low[from + 1]));
      return this.branch(at, test, this.wayTo(c.to[from]), this.wayTo(c.otherwise), all / (all + rest));
    }
    const suitsBits =
      span >= 0n && span < i64(targets === 1 ? 128 : 64) && count >= (targets === 1 ? (span < 64n ? 3 : 4) : targets === 2 ? 5 : 100);
    if (suitsBits || (!fn.isStencil && count >= LEAST_FOR_TABLE && values > 0n && values * 10n >= span * 3n && span < i64(count) * 64n)) {
      if (!suitsBits && !this.start.isCold && least >= 0n && most < 256n && (most < span * 2n || this.isHot))
        return this.table(at, from, until, 0n, this.v, int(most) + 1);
      const first: i64 = low > 0n && high < i64(suitsBits ? 64 : 16) ? 0n : low;
      const index = this.minus(at, first);
      const isWithin = !this.isOpen || (least >= first && most <= high);
      // To be in the range of a sparse set tells little about the outcome, so it is not worth a guess.
      if (suitsBits && targets === 1 && !isWithin && values * 2n < span)
        return this.bits(at, from, until, first, index, rest, at.append(fn.compare(Cc.A, index, fn.const(index.ty, high - first))));
      const inside = isWithin ? at : this.bound(at, index, high - first, (all + rest / 2) / (all + rest));
      return suitsBits ? this.bits(inside, from, until, first, index, rest / 2, null) : this.table(inside, from, until, first, index);
    }
    if (count <= 3 && c.low.slice(from, until).every((it, k) => it === c.high[from + k])) {
      const isFull = isInside && (!this.isOpen || (least === low && most === high && span === i64(count - 1)));
      const inTurn = [from, from + 1, from + 2].slice(0, count).sort((x, y) => this.weights[y] - this.weights[x] || x - y);
      let left = all + rest;
      for (const k of inTurn) {
        if (k === inTurn[count - 1] && isFull) return jumpAt(fn, at, this.wayTo(c.to[k]));
        const next = fn.newBlock();
        this.branch(at, fn.compare(Cc.Eq, this.v, fn.const(this.v.ty, c.low[k])), this.wayTo(c.to[k]), next, this.weights[k] / left);
        left -= this.weights[k];
        at = next;
      }
      return jumpAt(fn, at, this.wayTo(c.otherwise));
    }
    // At the widest gap near the middle.
    const ahead: number[] = [0.0];
    for (let k = from; k < until; k++) ahead.push(ahead[k - from] + this.weights[k]);
    const offBy = (k: int): number => Math.abs(ahead[k - from] * 2 - all);
    let middle = from + (count >> 1);
    for (let k = from + 1; k < until; k++) if (offBy(k) < offBy(middle) * 0.99) middle = k;
    for (let k = from + 1; k < until; k++)
      if (offBy(k) < all / 2 && wrapI64(c.low[k] - c.high[k - 1]) > wrapI64((c.low[middle] - c.high[middle - 1]) * 2n)) middle = k;
    const [below, above] = [fn.newBlock(), fn.newBlock()];
    this.branch(
      at,
      fn.compare(Cc.Lt, this.v, fn.const(this.v.ty, c.low[middle])),
      below,
      above,
      (this.sum(from, middle) + rest / 2) / (all + rest),
    );
    this.lower(below, from, middle, least, c.low[middle] - 1n, rest / 2);
    this.lower(above, middle, until, c.low[middle], most, rest / 2);
  }
}

/** `hot`: from how many times on room does not matter. */
export function lowerSwitch(fn: Fn, b: Block, hot: number): void {
  const [end, cases] = [b.end, fn.switches[b.end.y]];
  const lowering = new SwitchLowering(fn, b, end.a, cases);
  lowering.isHot = fn.entered * b.frequency >= hot;
  const rest = chanceOf(fn, b, b.succ.indexOf(cases.otherwise)) + 1e-9;
  const old = b.succ;
  b.succ = [];
  unlink(end);
  const k = end.a.known;
  lowering.lower(lowering.peel(b, rest), 0, cases.to.length, k?.low ?? -0x8000000000000000n, k?.high ?? 0x7fffffffffffffffn, rest);
  for (const s of old) {
    const n = s.pred.indexOf(b);
    s.pred.splice(n, 1);
    for (const phi of s.phis) phi.args.splice(n, 1);
  }
}
