// Numbers that are put together from neighbors in memory, or taken apart into them, are loaded and stored at once.
import { i64, int, u64, wrapU64 } from "dough";
import type { Aliases } from "./alias.ts";
import { Block, Fl, Fn, Ins, insertBefore, Op, sizeOf, Ty, unsignedOf, valueOf } from "./ir.ts";
import { bitsIn, knownOf, lowBits, maskOf } from "./known.ts";
import { sweep } from "./order.ts";
import { partIn } from "./parts.ts";

export const MOST_STEPS = 200;
export const lastOf = (all: Ins[]): Ins => all.reduce<Ins>((x, y) => (x.mark > y.mark ? x : y), all[0]);
const firstOf = (all: Ins[]): Ins => all.reduce<Ins>((x, y) => (x.mark < y.mark ? x : y), all[0]);
export const isPlain = (i: Ins): boolean => (i.fl & (Fl.Volatile | Fl.Once)) === 0 && i.x <= Ty.F64;
const joins = (v: Ins): boolean => v.isInt && (v.op === Op.Or || v.op === Op.Add || v.op === Op.Xor);

function swapped(fn: Fn, v: Ins, size: int): Ins {
  const it = fn.make1(Op.Bswap, v.ty, v);
  it.x = unsignedOf(size);
  return it;
}

/** It has been computed anew with fewer bits. */
function isLowerHalf(v: Ins, of: Ins, depth: int): boolean {
  if (v.ty !== Ty.I32 || of.ty !== Ty.I64) return false;
  if (v.isConst || of.isConst) return v.isConst && of.isConst && ((v.imm ^ of.imm) & 0xffffffffn) === 0n;
  if (v.op === Op.Trunc || of.op === Op.Sext || of.op === Op.Zext) return v.op === Op.Trunc ? v.a === of : of.a === v;
  const isAlike = v.op === of.op && (v.op <= Op.Mul || (v.op >= Op.And && v.op <= Op.Xor)) && v.op >= Op.Add;
  return depth > 0 && isAlike && isLowerHalf(v.a, of.a, depth - 1) && isLowerHalf(v.b, of.b, depth - 1);
}

/** What has the lowest bits of the values side by side, if they have been taken from one number. */
export function wholeOf(fn: Fn, values: Ins[], bits: int, put: (i: Ins) => Ins): Ins | null {
  const parts = values.map(v => partIn(v));
  const [last, size] = [parts.length - 1, Math.imul(parts.length, bits) >> 3];
  const isSwapped = parts[0].by < parts[last].by;
  const [of, from] = [parts[isSwapped ? 0 : last].of, -parts[isSwapped ? last : 0].by];
  const fits = parts.every(
    (it, k) =>
      (it.of === of || isLowerHalf(it.of, of, 3)) &&
      -it.by === from + Math.imul(isSwapped ? last - k : k, bits) &&
      (it.mask & lowBits(bits)) === lowBits(bits),
  );
  if (!fits || from < 0 || !of.isInt || (isSwapped && bits !== 8)) return null;
  let whole = from === 0 ? of : put(fn.make2(Op.Shr, of.ty, of, fn.int(from)));
  if (whole.ty !== valueOf(unsignedOf(size))) whole = put(fn.make1(Op.Trunc, Ty.I32, whole));
  return isSwapped ? put(swapped(fn, whole, size)) : whole;
}

/** What is joined with others, after it has been moved to the left. */
class Term {
  /** If it is all of what has been loaded: where that begins. */
  load: Ins | null = null;
  at = 0;

  constructor(
    public v: Ins,
    public by: int,
  ) {}
}

class Joiner {
  private cursor: Ins;
  private readonly terms: Term[] = [];
  private readonly inside: Ins[] = [];
  readonly seen = new Set<Ins>();
  private isMixed = false;
  did = false;

  constructor(
    private readonly fn: Fn,
    private readonly aliases: Aliases,
    private readonly block: Block,
  ) {
    this.cursor = block.end;
  }

  private put(i: Ins): Ins {
    i.mark = this.cursor.mark;
    this.seen.add(i);
    return insertBefore(this.cursor, i);
  }

  private collect(v: Ins, by: int, root: Ins, mixes: boolean): void {
    const isOwn = v === root || (v.uses === 1 && v.block === this.block);
    const widens = v.op === Op.Zext;
    const leads = isOwn && (widens || (v.op === Op.Shl && v.b.isConst && v.ty === root.ty)) && joins(v.a);
    const inner = leads ? v.a : v;
    // What is carried over would be lost.
    const isOther = inner.op !== root.op || (widens && inner.op === Op.Add);
    if (!isOwn || !joins(inner) || (leads && (inner.uses > 1 || inner.block !== this.block)) || (isOther && !mixes))
      return void this.terms.push(new Term(v, by));
    if (leads && !widens) by += int(v.b.imm & i64(bitsIn(v.ty) - 1));
    this.isMixed ||= isOther;
    this.inside.push(inner);
    this.collect(inner.a, by, root, mixes);
    this.collect(inner.b, by, root, mixes);
  }

  private areApart(): boolean {
    let taken: u64 = 0n;
    for (const { v, by } of this.terms) {
      const bits = wrapU64((wrapU64(~knownOf(v, this.block).zeros) & maskOf(v.ty)) << u64(by));
      if ((taken & bits) !== 0n) return false;
      taken |= bits;
    }
    return true;
  }

  private lookInto(it: Term, root: Ins): void {
    const { of, by, mask } = partIn(it.v);
    if (of.op !== Op.Load || of.to !== of || !isPlain(of) || of.writes || !of.isInt) return;
    const bits = sizeOf(of.x) * 8;
    if (by < 0 || by + it.by + bits > bitsIn(root.ty)) return;
    const all = wrapU64(lowBits(bits) << u64(by));
    if (of.x === unsignedOf(bits >> 3) ? (mask & all) !== all : mask !== all) return;
    it.load = of;
    it.at = by + it.by;
  }

  /** What it would cost to take them out of a load of all, which stands where the first does. The marks tell the order in a block. */
  private priceOfOneLoad(run: Term[], from: i64, size: int): int {
    const loads = run.map(it => it.load!);
    const last = lastOf(loads);
    let steps = 0;
    for (let k = firstOf(loads); k !== last; k = k.next!) {
      const isPlainWrite = k.op === Op.Store || k.op === Op.Copy || k.op === Op.Fill;
      if (++steps > MOST_STEPS || (k.writes && !isPlainWrite) || k.op === Op.Call) return MOST_STEPS;
      if (k.writes && this.aliases.mayChange(k, last.a, from, size, 0)) return MOST_STEPS;
    }
    let price = 0;
    for (const it of run) {
      let v = it.v;
      while (v.op !== Op.Load && v.uses === 1) v = v.a;
      if (v.uses > 1) price += it.load!.imm === from ? 1 : 2;
    }
    return price;
  }

  private loadAtOnce(run: Term[], from: i64, size: int, isSwapped: boolean, root: Ins): void {
    const fn = this.fn;
    this.cursor = firstOf(run.map(it => it.load!));
    const whole = this.put(fn.load(unsignedOf(size), run[0].load!.a, from, 0));
    for (const of of run.map(it => it.load!)) {
      let v = of.imm === from ? whole : this.put(fn.make2(Op.Shr, whole.ty, whole, fn.const(Ty.I32, (of.imm - from) * 8n)));
      if (v.ty !== of.ty) v = this.put(fn.make1(Op.Trunc, of.ty, v));
      if (of.x === Ty.I8 || of.x === Ty.I16) (v = this.put(fn.make1(Op.Ext, Ty.I32, v))).x = of.x;
      else if (of.x < Ty.I32) v = this.put(fn.make2(Op.And, Ty.I32, v, fn.int(of.x === Ty.U8 ? 255 : 65535)));
      of.to = v;
    }
    this.cursor = root;
    run[0].v = isSwapped ? this.put(swapped(fn, whole, size)) : whole;
    run[0].by = run[0].at;
  }

  join(root: Ins, mixes: boolean): void {
    this.terms.length = this.inside.length = 0;
    this.isMixed = false;
    this.collect(root, 0, root, mixes);
    for (const it of this.terms) this.lookInto(it, root);
    const loaded = this.terms.filter(it => it.load !== null).sort((x, y) => x.at - y.at);
    const isTooFar = this.terms.some(it => it.by >= bitsIn(root.ty));
    if (loaded.length > 1 && !isTooFar && this.isMixed && !this.areApart()) return this.join(root, false);
    for (const v of this.inside) this.seen.add(v);
    if (loaded.length < 2 || isTooFar) return;
    const sizeIn = (it: Term): int => sizeOf(it.load!.x);
    const follows = (x: Term, y: Term, isSwapped: boolean): boolean =>
      x.load!.a === y.load!.a &&
      x.load!.block === y.load!.block &&
      y.at === x.at + sizeIn(x) * 8 &&
      (isSwapped ? sizeIn(x) + sizeIn(y) === 2 && y.load!.imm === x.load!.imm - 1n : y.load!.imm === x.load!.imm + i64(sizeIn(x)));
    const gone = new Set<Term>();
    for (let k = 0; k + 1 < loaded.length; k++) {
      const isSwapped = follows(loaded[k], loaded[k + 1], true);
      let [count, size] = [1, sizeIn(loaded[k])];
      while (k + count < loaded.length && follows(loaded[k + count - 1], loaded[k + count], isSwapped)) size += sizeIn(loaded[k + count++]);
      while (count > 1 && (size & (size - 1)) !== 0) size -= sizeIn(loaded[k + --count]);
      const run = loaded.slice(k, k + count);
      const from = run[isSwapped ? count - 1 : 0].load!.imm;
      const gain = (count - 1) * (1 + 2 * Math.min(this.block.frequency / run[0].load!.block.frequency, 1));
      if (count === 1 || run.some(it => it.load!.to !== it.load) || this.priceOfOneLoad(run, from, size) >= gain) continue;
      this.loadAtOnce(run, from, size, isSwapped, root);
      for (const it of run.slice(1)) gone.add(it);
      k += count - 1;
    }
    if (gone.size === 0) return;
    this.cursor = root;
    const left = this.terms
      .filter(it => !gone.has(it))
      .map(({ v, by }) => {
        const wide = v.ty === root.ty ? v : this.put(this.fn.make1(Op.Zext, root.ty, v));
        return by === 0 ? wide : this.put(this.fn.make2(Op.Shl, root.ty, wide, this.fn.int(by)));
      });
    root.to = left.slice(1).reduce<Ins>((all, v) => this.put(this.fn.make2(root.op, root.ty, all, v)), left[0]);
    this.did = true;
  }
}

export function joinLoads(fn: Fn, aliases: Aliases): void {
  let did = false;
  const number = (step: int): void => {
    for (const b of fn.blocks) for (let [i, count] = [b.first, 0]; i !== null; i = i.next) i.mark = count += step;
  };
  number(1);
  for (const b of fn.blocks) {
    let [loads, shifts] = [0, false];
    for (let i = b.first; i !== null; i = i.next) {
      if (i.op === Op.Load && i.x < Ty.I64) loads++;
      shifts ||= joins(i) && (i.a.op === Op.Shl || i.b.op === Op.Shl);
    }
    if (loads < 2 && !shifts) continue;
    const it = new Joiner(fn, aliases, b);
    for (let i = b.last; i !== null; i = i.prev) if (joins(i) && !it.seen.has(i)) it.join(i, true);
    did ||= it.did;
  }
  number(0);
  if (did) sweep(fn);
}
