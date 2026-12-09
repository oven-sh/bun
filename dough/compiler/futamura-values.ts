"use dough";
import { B, Block, Op, VK, Var } from "./ir.ts";
import { Residual } from "./residual.ts";
import { TK, Type } from "./types.ts";

const WIDEST_TABLE = 1024;

export const enum Part {
  None,
  Code,
  Registers,
  Stack,
}

export class Range {
  constructor(
    readonly lo: number,
    readonly hi: number,
    /** What is left out in between. */
    readonly without: Gc<Set<number>> | null,
  ) {}

  isSmall(): boolean {
    return this.hi - this.lo < WIDEST_TABLE;
  }

  each(visit: (x: number) => void): void {
    for (let x = this.lo; x <= this.hi; x++) if (this.without?.has(x) !== true) visit(x);
  }

  /** There is at least one. */
  where(holds: (x: number) => boolean): Range {
    const kept: number[] = [];
    this.each(x => void (holds(x) ? kept.push(x) : 0));
    const without = new Set<number>();
    for (let i = 1; i < kept.length; i++) for (let x = kept[i - 1] + 1; x < kept[i]; x++) without.add(x);
    return new Range(kept[0], kept[kept.length - 1], without);
  }

  toString(): string {
    const without = this.without;
    return this.lo + ".." + this.hi + (without === null ? "" : "-" + [...without].join());
  }
}

/** A function of `root`, which has few values. */
export class Table {
  constructor(
    readonly root: Var,
    readonly first: number,
    readonly values: number[],
  ) {}

  at(x: number): number {
    return this.values[(x - this.first) as int];
  }
}

/** A value of the interpreter. `v` is a constant or is set once. All else is only believed: it selects code, and proves nothing. */
export class Val {
  part = Part.None;
  /** It is `base + offset`. */
  base: Var;
  offset: number = 0;
  table: Table | null = null;
  /** It is one of these. */
  choices: Gc<number[]> | null = null;
  isFromStack = false;
  /** A constant that has been in a register, and so is no position in the code. */
  isData = false;
  /** Of an array: how long it is at least. */
  least: number = 0;
  /** Of a boolean: what it compares, and the result or -1. */
  op = B.Add;
  left: Val | null = null;
  right: Val | null = null;
  known: number = -1;
  constructor(readonly v: Var) {
    this.base = v;
  }

  isConst(): boolean {
    return this.v.kind === VK.Const && (this.v.type.kind === TK.Int || this.v.type.kind === TK.Bool);
  }

  num(): number {
    return this.v.num;
  }
}

/** NaN if that is better left to the machine. */
export function fold(op: B, x: number, y: number): number {
  switch (op) {
    case B.Add:
      return x + y;
    case B.Sub:
      return x - y;
    case B.Mul:
      return x * y + 0;
    case B.Mod:
      return (x % y) + 0;
    case B.IDiv:
      return Math.trunc(x / y) + 0;
    case B.FloorDiv:
      return Math.floor(x / y) + 0;
    case B.IMul:
      return Math.imul(x, y);
    case B.And:
      return x & y;
    case B.Or:
      return x | y;
    case B.Xor:
      return x ^ y;
    case B.Shl:
      return x << y;
    case B.Shr:
      return x >> y;
    case B.UShr:
      return x >>> y;
    case B.Min:
      return Math.min(x, y);
    case B.Max:
      return Math.max(x, y);
    case B.Lt:
      return Number(x < y);
    case B.Le:
      return Number(x <= y);
    case B.Gt:
      return Number(x > y);
    case B.Ge:
      return Number(x >= y);
    case B.Eq:
      return Number(x === y);
    case B.Ne:
      return Number(x !== y);
    case B.Neg:
      return 0 - x;
    case B.Not:
      return 1 - x;
    case B.BitNot:
      return ~x;
    case B.Abs:
      return Math.abs(x);
    case B.ToInt32:
      return x | 0;
    default:
      return NaN;
  }
}

function spanOf(op: B, x: Range, y: Range): Range {
  const isPositive = x.lo >= 0 && y.lo >= 0;
  if (op === B.Add || op === B.Min || op === B.Max || (op === B.Mul && isPositive))
    return new Range(fold(op, x.lo, y.lo), fold(op, x.hi, y.hi), null);
  if (op === B.Sub) return new Range(x.lo - y.hi, x.hi - y.lo, null);
  if (op === B.And && (x.lo >= 0 || y.lo >= 0))
    return new Range(0, Math.min(x.lo >= 0 ? x.hi : Infinity, y.lo >= 0 ? y.hi : Infinity), null);
  if ((op === B.Or || op === B.Xor) && isPositive)
    return new Range(op === B.Or ? Math.max(x.lo, y.lo) : 0, 2 ** (32 - Math.clz32(Math.max(x.hi, y.hi))) - 1, null);
  if ((op === B.Shr || op === B.UShr) && isPositive && y.hi < 32) return new Range(x.lo >>> y.hi, x.hi >>> y.lo, null);
  return new Range(-Infinity, Infinity, null);
}

/** Whether `x op y` for all with `x - y` in the range, for none, or -1. */
function decided(op: B, difference: Range): number {
  if (op >= B.Eq) return difference.lo > 0 || difference.hi < 0 ? fold(op, 1, 0) : difference.lo === difference.hi ? fold(op, 0, 0) : -1;
  return fold(op, difference.lo, 0) === fold(op, difference.hi, 0) ? fold(op, difference.lo, 0) : -1;
}

/** Arithmetic on what is partly known. */
export abstract class Values extends Residual {
  /** What holds wherever the variable is used. */
  readonly born = new Map<Var, Range>();

  /** What holds on the way that is being followed. */
  abstract ranges(): View<Map<Var, Range>>;

  constant(n: number, like: Type): Val {
    const type = like.kind !== TK.Bool ? this.p.numberType(n) : n === 1 ? this.ts.yes : this.ts.no;
    return new Val(this.p.constant(type, like.kind !== TK.Bool ? n : type.lo, ""));
  }

  domain(v: Var): Range {
    return this.ranges().get(v) ?? this.born.get(v) ?? new Range(v.type.lo, v.type.hi, null);
  }

  span(x: Val): Range {
    if (x.isConst()) return new Range(x.num(), x.num(), null);
    const r = this.domain(x.base);
    return new Range(Math.max(r.lo + x.offset, x.v.type.lo), Math.min(r.hi + x.offset, x.v.type.hi), null);
  }

  /** What has no effect, and can go if it is not used. */
  pure(op: Op, sub: B, type: Type, x: Var, y: Var | null): Var {
    const ins = this.emit(op, type, x, y);
    ins.sub = sub;
    ins.isStable = true;
    return ins.dst!;
  }

  plus(base: Var, offset: number): Val {
    if (offset === 0) return new Val(base);
    const x = new Val(this.pure(Op.Bin, B.Add, this.ts.range(base.type.lo + offset, base.type.hi + offset), base, this.number(offset).v));
    x.base = base;
    x.offset = offset;
    return x;
  }

  /** `v` is `of(root)`. */
  tabulated(v: Var, root: Var, of: (x: number) => number): Val {
    const r = this.domain(root);
    const values: number[] = [];
    let lo = Infinity;
    let hi = -Infinity;
    r.each(x => {
      const value = of(x);
      while (values.length <= x - r.lo) values.push(value);
      lo = Math.min(lo, value);
      hi = Math.max(hi, value);
    });
    const made = new Val(v);
    if (!Number.isSafeInteger(lo) || !Number.isSafeInteger(hi)) return made;
    if (lo === hi && v.type.kind === TK.Int) return this.constant(lo, v.type);
    if (lo === hi) made.known = lo;
    if (v.type.kind === TK.Int) this.born.set(v, new Range(lo, hi, null));
    made.table = new Table(root, r.lo, values);
    return made;
  }

  /** `v` is `x op y`. */
  computed(v: Var, op: B, x: Val, y: Val): Val {
    const root = x.table?.root ?? y.table?.root;
    const valueOf = (of: Val, at: number): number => of.table?.at(at) ?? of.num();
    const fits = (of: Val): boolean => of.isConst() || of.table?.root === root;
    if (root !== undefined && fits(x) && fits(y)) return this.tabulated(v, root, at => fold(op, valueOf(x, at), valueOf(y, at)));
    const made = new Val(v);
    const left = this.span(x);
    const right = this.span(y);
    if (op >= B.Lt && op <= B.Ne) {
      made.known = decided(op, x.base === y.base ? new Range(x.offset - y.offset, x.offset - y.offset, null) : spanOf(B.Sub, left, right));
      made.op = op;
      made.left = x;
      made.right = y;
      return made;
    }
    const keeps =
      op === B.ToInt32
        ? left.lo >= -2147483648 && left.hi <= 2147483647
        : op === B.And && y.isConst() && left.lo >= 0 && left.hi <= y.num();
    if (keeps && (op !== B.And || (y.num() & (y.num() + 1)) === 0)) return this.sameAs(made, x, 0);
    if (op <= B.Sub && y.isConst()) return this.sameAs(made, x, op === B.Add ? y.num() : -y.num());
    if (op === B.Add && x.isConst()) return this.sameAs(made, y, x.num());
    const r = spanOf(op, left, right);
    if (r.lo === r.hi) return this.constant(r.lo, v.type);
    this.born.set(v, new Range(Math.max(r.lo, v.type.lo), Math.min(r.hi, v.type.hi), null));
    return made;
  }

  sameAs(made: Val, x: Val, more: number): Val {
    made.base = x.base;
    made.offset = x.offset + more;
    if (more === 0) {
      made.table = x.table;
      made.choices = x.choices;
      made.isFromStack = x.isFromStack;
    }
    return made;
  }

  negated(v: Var, x: Val): Val {
    const table = x.table;
    if (table !== null) return this.tabulated(v, table.root, at => 1 - table.at(at));
    const made = new Val(v);
    made.known = x.known < 0 ? -1 : 1 - x.known;
    if (x.left === null) return made;
    made.op = [B.Ge, B.Gt, B.Le, B.Lt, B.Ne, B.Eq][x.op - B.Lt];
    made.left = x.left;
    made.right = x.right;
    return made;
  }

  /** The variable that the boolean `c` is a function of. */
  private subject(c: Val): Var | null {
    const { left, right } = c;
    if (left === null || right === null) return c.table?.root ?? null;
    return left.isConst() ? right.base : right.isConst() ? left.base : null;
  }

  private resultFor(c: Val, at: number): number {
    const { left, right } = c;
    if (left === null || right === null) return c.table!.at(at);
    return left.isConst() ? fold(c.op, left.num(), at + right.offset) : fold(c.op, at + left.offset, right.num());
  }

  /** The way that is followed is the one where `c` is `result`, which it can be. */
  assume(c: Val, result: number): void {
    const x = this.subject(c);
    if (x === null) return;
    const r = this.domain(x);
    const isOk = (at: number): boolean => this.resultFor(c, at) === result;
    if (r.isSmall()) return void this.ranges().set(x, r.where(isOk));
    const bound = c.left!.isConst() ? c.left!.num() - c.right!.offset : c.right!.num() - c.left!.offset;
    const step = isOk(bound) ? 0 : 1;
    this.ranges().set(
      x,
      new Range(isOk(bound - 1) ? r.lo : Math.max(r.lo, bound + step), isOk(bound + 1) ? r.hi : Math.min(r.hi, bound - step), null),
    );
  }

  /** What is known of the boolean `c` by now, or -1. */
  outcome(c: Val): number {
    const { left, right } = c;
    const x = this.subject(c);
    if (c.known >= 0) return c.known;
    if (x !== null && this.domain(x).isSmall()) {
      let seen = 0;
      this.domain(x).each(at => void (seen |= 1 << this.resultFor(c, at)));
      return seen === 3 ? -1 : seen - 1;
    }
    return left === null || right === null ? -1 : decided(c.op, spanOf(B.Sub, this.span(left), this.span(right)));
  }

  private isWithin(x: Var, lo: number, hi: number, r: Range): Var {
    const test = (op: B, v: Var, n: number): Var => this.pure(Op.Bin, op, this.ts.bool, v, this.number(n).v);
    if (lo === hi) return test(B.Eq, x, lo);
    if (lo <= r.lo) return test(B.Le, x, hi);
    if (hi >= r.hi) return test(B.Ge, x, lo);
    const word = this.pure(Op.Un, B.ToInt32, this.ts.i32, this.plus(x, -lo).v, null);
    return test(B.Le, this.pure(Op.Bin, B.UShr, this.ts.u32, word, this.number(0).v), hi - lo);
  }

  /** The first and the last of each stretch where `wants` holds. */
  private stretches(r: Range, wants: (x: number) => boolean): number[] {
    const ends: number[] = [];
    let isInside = false;
    r.each(x => {
      if (wants(x) && !isInside) ends.push(x, x);
      isInside = wants(x);
      if (isInside) ends[ends.length - 1] = x;
    });
    return ends;
  }

  /** Comparisons in the place of a look into a table, if they are few. */
  branchOn(c: Val, yes: Block, no: Block): void {
    const table = c.table;
    if (table === null) return this.branch(c.v, yes, no);
    const root = table.root;
    const r = this.domain(root);
    for (const wanted of [1, 0]) {
      const ends = this.stretches(r, x => table.at(x) === wanted);
      if (ends.length > 4) continue;
      let test = this.isWithin(root, ends[0], ends[1], r);
      const bit = ends.length === 2 ? 0 : ends[2] - ends[0];
      if (
        bit > 0 &&
        (bit & (bit - 1)) === 0 &&
        ends[3] - ends[1] === bit &&
        (ends[0] ^ ends[1]) < bit &&
        (ends[0] & bit) === 0 &&
        root.type.lo >= 0 &&
        this.fitsI32(root.type)
      ) {
        const type = this.ts.range(0, 2 ** (32 - Math.clz32(Math.max(root.type.hi, bit))) - 1);
        test = this.isWithin(this.pure(Op.Bin, B.Or, type, root, this.number(bit).v), ends[2], ends[3], new Range(-1, Infinity, null));
      } else if (bit > 0) {
        test = this.pure(Op.Bin, B.Or, this.ts.bool, test, this.isWithin(root, ends[2], ends[3], r));
      }
      return wanted === 1 ? this.branch(test, yes, no) : this.branch(test, no, yes);
    }
    this.branch(c.v, yes, no);
  }
}
