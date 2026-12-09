// Values that change by the same amount in each turn of a loop.
import { i64, int, wrapI64 } from "dough";
import { Block, Cc, drop, eachOperand, fits32, Fl, Fn, Ins, insertBefore, Loop, narrowed, Op, Ty } from "./ir.ts";
import { knownOf, leastOf, mostOf, SWAPPED } from "./known.ts";
import { stepOf } from "./loops.ts";
import { sweep } from "./order.ts";

export const IRREGULAR: i64 = -0x8000000000000000n;

/**
 * By how much it changes in a turn, leaving aside what does not fit. `doubts`: if what these make wider does not wrap around, and with
 * `reads`, if these loads and phis find the same in all turns.
 */
export function strideOf(loop: Loop, v: Ins, doubts: Ins[] | null = null, reads: boolean = false, depth: int = 8): i64 {
  if (!loop.has(v.block)) return 0n;
  if (v.op === Op.Phi && v.block === loop.head && stepOf(v) === 0n && reads) return doubts!.push(v) > 0 ? 0n : IRREGULAR;
  if (v.op === Op.Phi) return v.block === loop.head && stepOf(v) !== 0n ? stepOf(v) : IRREGULAR;
  const isRead = reads && v.op === Op.Load && (v.fl & (Fl.Volatile | Fl.Once | Fl.Writes)) === 0;
  if (depth === 0 || !v.isInt || !(v.isPure || isRead) || v.n === 0) return IRREGULAR;
  const a = strideOf(loop, v.a, doubts, reads, depth - 1);
  if (isRead && a === 0n) doubts!.push(v);
  if (isRead) return a === 0n ? 0n : IRREGULAR;
  const b: i64 = v.n > 1 ? strideOf(loop, v.b, doubts, reads, depth - 1) : 0n;
  if (a === IRREGULAR || b === IRREGULAR || v.n > 2 || v.list !== null) return IRREGULAR;
  if (a === 0n && b === 0n) return v.mayTrap ? IRREGULAR : 0n;
  if (v.op === Op.Add || v.op === Op.Sub || (v.op === Op.Or && (v.fl & Fl.Fits) !== 0))
    return narrowed(v.ty, v.op === Op.Sub ? wrapI64(a - b) : wrapI64(a + b));
  if (v.op === Op.Mul && v.b.isConst) return narrowed(v.ty, wrapI64(a * v.b.imm));
  if (v.op === Op.Shl && v.b.isConst) return narrowed(v.ty, wrapI64(a << (v.b.imm & 63n)));
  if (v.op !== Op.Sext && v.op !== Op.Zext) return v.op === Op.Trunc ? narrowed(v.ty, a) : IRREGULAR;
  if ((v.op === Op.Sext || knownOf(v.a, v.block).low >= 0n) && neverWraps(loop, v.a)) return a;
  if (doubts !== null && !doubts.includes(v)) doubts.push(v);
  return doubts === null ? IRREGULAR : a;
}

/** Of a value that has a stride. */
function neverWraps(loop: Loop, v: Ins): boolean {
  if (!loop.has(v.block)) return true;
  if (v.op === Op.Phi) return (v.args[1].fl & Fl.Fits) !== 0;
  if (v.op === Op.Trunc) return (v.fl & Fl.Fits) !== 0 || (fits32(knownOf(v.a, v.block).low) && fits32(knownOf(v.a, v.block).high));
  return (v.fl & Fl.Fits) !== 0 && neverWraps(loop, v.a) && neverWraps(loop, v.b);
}

const counts = (phi: Ins): boolean => phi.op === Op.Phi && phi.block.headsLoop && !phi.block.loop!.isIrregular && stepOf(phi) !== 0n;

/** What is loaded for the next turn is made wider by the load. */
function handOnWider(fn: Fn, i: Ins): boolean {
  const [phi, loop] = [i.a, i.a.block.loop];
  if (phi.op !== Op.Phi || !phi.block.headsLoop || phi.uses > 1 || loop!.isIrregular || !loop!.has(i.block)) return false;
  const [first, next] = [phi.args[0], phi.args[1]];
  if (next.op !== Op.Load || next.x !== Ty.I32 || next.block.loop !== loop) return false;
  i.to = fn.phi(phi.block, Ty.I64);
  i.to.args.push(
    insertBefore(phi.block.pred[0].end, fn.make1(i.op, Ty.I64, first)),
    insertBefore(next.next!, fn.make1(i.op, Ty.I64, next)),
  );
  return true;
}

/** Counters that are made wider all the time count in 64 bits. Needs the shape, and what is known of the values. */
export function widenCounters(fn: Fn): boolean {
  const wider = new Map<Ins, Ins>();
  let did = false;
  const widen = (phi: Ins, op: Op): Ins => {
    const [next, wide] = [phi.args[1], fn.phi(phi.block, Ty.I64)];
    const ahead = insertBefore(next, fn.make2(Op.Add, Ty.I64, wide, fn.const(Ty.I64, next.b.imm)));
    ahead.fl = Fl.Fits;
    wide.args.push(insertBefore(phi.block.pred[0].end, fn.make1(op, Ty.I64, phi.args[0])), ahead);
    wider.set(phi, wide);
    return wide;
  };
  for (const b of fn.blocks) {
    for (let i = b.first; i !== null; i = i.next) {
      if (i.op !== Op.Zext && i.op !== Op.Sext) continue;
      if (i.op === Op.Sext && handOnWider(fn, i)) did = true;
      const isSum = i.a.op === Op.Add && i.a.b.isConst && (i.a.fl & Fl.Fits) !== 0;
      const phi = isSum ? i.a.a : i.a;
      if (!counts(phi) || !phi.block.loop!.has(b)) continue;
      const [k, step] = [knownOf(phi, phi.block), stepOf(phi)];
      const isSigned = (phi.args[1].fl & Fl.Fits) !== 0;
      if (
        isSigned
          ? i.op === Op.Zext && knownOf(i.a, b).low < 0n
          : isSum || i.op === Op.Sext || step < 0n || i64(k.highU) + step > 0xffffffffn
      )
        continue;
      const wide = wider.get(phi) ?? widen(phi, isSigned ? Op.Sext : Op.Zext);
      if (isSum) i.become(Op.Add, wide, fn.const(Ty.I64, i.a.b.imm));
      else i.to = wide;
      i.fl = Fl.Fits;
    }
  }
  for (const [phi, wide] of wider) {
    const fits = phi.args[1].fl & Fl.Fits;
    phi.args[1].become(Op.Trunc, wide.args[1], null);
    phi.args[1].fl = fits;
    phi.to = insertBefore(phi.block.first!, fn.make1(Op.Trunc, Ty.I32, wide));
    phi.to.fl = fits;
  }
  did ||= wider.size > 0;
  if (did) sweep(fn);
  return did;
}

const factorOf = (i: Ins): i64 =>
  !i.b.isConst ? 0n : i.op === Op.Mul ? i.b.imm : i.op === Op.Shl && i.b.imm > 3n && i.b.imm < 32n ? i64(1) << i.b.imm : 0n;

const isSmall = (v: Ins, at: Block): boolean => knownOf(v, at).low > -0x1000000000n && knownOf(v, at).high < 0x1000000000n;

/** The test at the end goes by the multiple, if nothing else needs the counter. */
function testMultiple(fn: Fn, phi: Ins, multiple: Ins, factor: i64): void {
  const [head, next] = [phi.block, phi.args[1]];
  const c = head.pred[1].end.a;
  if (phi.uses !== 1 || next.uses !== 2 || c.op !== Op.Cmp || c.uses !== 1 || (c.a !== next && c.b !== next)) return;
  const limit = c.a === next ? c.b : c.a;
  if (
    head.loop!.has(limit.block) ||
    factor > 0x1000000n ||
    !isSmall(limit, head) ||
    !isSmall(phi.args[0], head) ||
    (c.x >= Cc.B && knownOf(phi, head).low < 0n)
  )
    return;
  const scaled = insertBefore(head.pred[0].end, fn.make2(Op.Mul, Ty.I64, limit, fn.const(Ty.I64, factor)));
  if (c.a === next) c.become(Op.Cmp, multiple.args[1], scaled);
  else c.become(Op.Cmp, scaled, multiple.args[1]);
}

/** A multiple of a counter is a counter. Needs the shape. */
export function countMultiples(fn: Fn): boolean {
  const made = new Map<string, Ins>();
  const all: Ins[] = [];
  for (const b of fn.blocks) {
    for (let i = b.isCold ? null : b.first; i !== null; i = i.next) {
      const [phi, factor] = [i.a, factorOf(i)];
      if (factor < 3n || i.ty !== Ty.I64 || !counts(phi) || phi.block.loop !== b.loop || b.frequency * 2 < phi.block.frequency) continue;
      const key = `${phi.id} ${factor}`;
      if (!made.has(key)) {
        const multiple = fn.phi(phi.block, Ty.I64);
        const start = insertBefore(phi.block.pred[0].end, fn.make2(Op.Mul, Ty.I64, phi.args[0], fn.const(Ty.I64, factor)));
        multiple.args.push(
          start,
          insertBefore(phi.args[1], fn.make2(Op.Add, Ty.I64, multiple, fn.const(Ty.I64, wrapI64(stepOf(phi) * factor)))),
        );
        if (isSmall(phi, phi.block) && isSmall(phi.args[1], phi.args[1].block) && factor <= 0x1000000n) multiple.args[1].fl = Fl.Fits;
        made.set(key, multiple);
        all.push(phi, multiple, fn.const(Ty.I64, factor));
      }
      i.to = made.get(key)!;
    }
  }
  if (all.length === 0) return false;
  sweep(fn);
  for (let k = 0; k < all.length; k += 3) testMultiple(fn, all[k], all[k + 1], all[k + 2].imm);
  sweep(fn);
  return true;
}

/** A counter that is only looked at on the way out is told by another one. Needs the shape. */
export function dropIdleCounters(fn: Fn): void {
  let did = false;
  const callsAtAll = fn.blocks.some(b => b.calls);
  for (const loop of fn.loops) {
    const all = loop.head.phis.filter(counts);
    if (all.length < 2 || loop.head.isCold) continue;
    const uses = new Map<Ins, int>();
    const note = (v: Ins): void => void uses.set(v, (uses.get(v) ?? 0) + 1);
    for (const b of loop.blocks.filter(it => !it.isCold)) {
      for (const phi of b.phis) phi.args.forEach(note);
      for (let i = b.first; i !== null; i = i.next) eachOperand(i, note);
    }
    const isIdle = (v: Ins): boolean => uses.get(v) === 1 && uses.get(v.args[1]) === 1 && !v.args[1].block.isCold;
    const calls = loop.blocks.some(b => b.calls);
    for (const it of all.filter(isIdle)) {
      const by = all.find(v => !isIdle(v) && v.ty >= it.ty && stepOf(it) % stepOf(v) === 0n);
      if (by === undefined) continue;
      // The collector would not find what it points to: in the loop, or behind it, where the sum may have been put off to.
      if ((by.args[0].is(0n) ? calls : callsAtAll) && it.ty === Ty.I64 && !isSmall(it, loop.head)) continue;
      const times = (v: Ins, at: Ins): Ins =>
        insertBefore(
          at,
          fn.make2(
            Op.Mul,
            it.ty,
            v.ty === it.ty ? v : insertBefore(at, fn.make1(Op.Trunc, it.ty, v)),
            fn.const(it.ty, narrowed(it.ty, stepOf(it) / stepOf(by))),
          ),
        );
      const [before, next, nextBy] = [loop.head.pred[0].end, it.args[1], by.args[1]];
      const start = insertBefore(before, fn.make2(Op.Sub, it.ty, it.args[0], times(by.args[0], before)));
      const now = insertBefore(loop.head.first!, fn.make2(Op.Add, it.ty, start, times(by, loop.head.first!)));
      if (next.block === nextBy.block) {
        next.to = insertBefore(next.block.end, fn.make2(Op.Add, it.ty, start, times(nextBy, next.block.end)));
        [next.to.known, next.to.fl] = [next.known, Fl.Counts];
      }
      next.fl = 0;
      [now.known, now.fl] = [it.known, Fl.Counts];
      it.to = now;
      did = true;
    }
  }
  if (did) sweep(fn);
}

/** The least that it can be where `to` is reached from `from`, also by what has just been tested */
function leastAt(v: Ins, from: Block, to: Block): i64 {
  for (let left = 3; left > 0; left--) {
    const c = from.end.a;
    if (from.end.op === Op.Branch && c.op === Op.Cmp && c.x < Cc.B && (c.a === v || c.b === v) && from.succ[0] !== from.succ[1]) {
      const holds = from.succ[0] === to ? c.x : c.x ^ 1;
      const how = c.a === v ? holds : SWAPPED[holds];
      if (how === Cc.Gt || how === Cc.Ge) return knownOf(c.a === v ? c.b : c.a, from).low;
    }
    if (from.pred.length !== 1) break;
    to = from;
    from = from.pred[0];
  }
  return leastOf(v.ty);
}

/** A test at the end of a turn looks at what the counter is going to be, so that what it has been can go. */
export function testAhead(fn: Fn): void {
  const isAhead = (v: Ins, c: Ins): boolean => {
    let i = v.block === c.block ? v.next : null;
    while (i !== null && i !== c) i = i.next;
    return i !== null || (v.block !== c.block && v.block.dominates(c.block));
  };
  /** What is added to the counter beyond its step is taken from the bound, once. */
  const moveToBound = (loop: Loop, n: int, c: Ins, sum: Ins, bound: Ins): void => {
    if (sum.op !== Op.Add || !sum.b.isConst || sum.uses !== 1 || (sum.fl & Fl.Fits) === 0 || bound.floats || loop.has(bound.block)) return;
    const phi = sum.a.op === Op.Trunc ? sum.a.a : sum.a;
    const next = phi.op === Op.Phi && phi.block === loop.head ? phi.args[n] : c;
    if (next.op !== Op.Add || next.a !== phi || !next.b.isConst || !isAhead(next, c)) return;
    const [more, before] = [sum.b.imm - next.b.imm, loop.head.pred[1 - n]];
    if (next.b.imm <= 0n || more <= 0n || !fits32(more)) return;
    const least = leastOf(sum.ty) + more;
    if (knownOf(bound, before).low < least && leastAt(bound, before, loop.head) < least) return;
    const less = insertBefore(before.end, fn.make2(Op.Add, sum.ty, bound, fn.const(sum.ty, -more)));
    const ahead = sum.a === phi ? next : insertBefore(c, fn.make1(Op.Trunc, Ty.I32, next));
    c.become(Op.Cmp, sum === c.a ? ahead : less, sum === c.a ? less : ahead);
  };
  for (const loop of fn.loops) {
    const n = loop.head.pred.findIndex((b: Block) => loop.has(b));
    const c = loop.head.pred[n].end.a;
    if (c.op !== Op.Cmp || !c.a.isInt) continue;
    if (c.x > Cc.Ne && c.x < Cc.B && loop.head.pred.length === 2 && c.block === loop.head.pred[n]) {
      moveToBound(loop, n, c, c.a, c.b);
      moveToBound(loop, n, c, c.b, c.a);
    }
    if (!c.b.isConst) continue;
    const phi = c.a.op === Op.Trunc ? c.a.a : c.a;
    const next = phi.op === Op.Phi && phi.block === loop.head ? phi.args[n] : c;
    if (next.op !== Op.Add || next.a !== phi || !next.b.isConst || !isAhead(next, c)) continue;
    const [k, step, moved] = [knownOf(c.a, c.block), next.b.imm, wrapI64(c.b.imm + next.b.imm)];
    const fits = (v: i64): boolean => (step > 0n ? v <= mostOf(c.a.ty) - step : v >= leastOf(c.a.ty) - step);
    const isPlain = c.x < Cc.B || (k.low >= 0n && k.low + step >= 0n && c.b.imm >= 0n && moved >= 0n);
    const staysInside = (fits(k.low) && fits(k.high)) || (c.a === phi && (next.fl & Fl.Fits) !== 0);
    if (c.x > Cc.Ne && !(isPlain && staysInside && fits(c.b.imm))) continue;
    c.become(Op.Cmp, c.a === phi ? next : insertBefore(c, fn.make1(Op.Trunc, Ty.I32, next)), fn.const(c.a.ty, moved));
  }
}

/** `base + ((fixed + rest) << shift)` */
class Address {
  constructor(
    readonly sum: Ins,
    readonly base: Ins,
    readonly scaled: Ins | null,
    readonly index: Ins,
    readonly fixed: Ins,
  ) {}
}

const staysIn = (loop: Loop, v: Ins): boolean => !v.floats && !loop.has(v.block);

function takeApart(loop: Loop, sum: Ins): Address | null {
  if (sum.op !== Op.Add || sum.block.loop !== loop || staysIn(loop, sum.a) === staysIn(loop, sum.b)) return null;
  const [base, other] = staysIn(loop, sum.a) ? [sum.a, sum.b] : [sum.b, sum.a];
  const scaled = other.op === Op.Shl && other.b.isConst && other.b.imm <= 3n && other.uses === 1 ? other : null;
  const index = scaled === null ? other : scaled.a;
  if (index.ty !== Ty.I64 || index.block.loop !== loop || index.block.isCold || (index.op !== Op.Add && index.op !== Op.Sub)) return null;
  const isFirst = staysIn(loop, index.a);
  if (index.a.floats || index.b.floats || isFirst === staysIn(loop, index.b) || (isFirst && index.op === Op.Sub)) return null;
  return new Address(sum, base, scaled, index, isFirst ? index.a : index.b);
}

/** By index, if nothing else needs that. None if the collector may run. */
function addressesIn(loop: Loop): Map<Ins, Address[]> {
  const [byIndex, seen] = [new Map<Ins, Address[]>(), new Map<Ins, int>()];
  for (const b of loop.blocks) {
    for (let i = b.first; i !== null; i = i.next) {
      if (i.op === Op.Call || (i.op === Op.Insn && i.writes)) return new Map<Ins, Address[]>();
      const found = i.op === Op.Load || i.op === Op.Store || i.op === Op.Prefetch ? takeApart(loop, i.a) : null;
      if (found === null) continue;
      seen.set(i.a, (seen.get(i.a) ?? 0) + 1);
      if (seen.get(i.a) === i.a.uses) byIndex.set(found.index, [...(byIndex.get(found.index) ?? []), found]);
    }
  }
  for (const index of [...byIndex.keys()]) if (byIndex.get(index)!.length !== index.uses) byIndex.delete(index);
  return byIndex;
}

function usesIn(loop: Loop): Map<Ins, int> {
  const uses = new Map<Ins, int>();
  const count = (v: Ins): void => void (staysIn(loop, v) && uses.set(v, (uses.get(v) ?? 0) + 1));
  for (const b of loop.blocks) {
    for (let i = b.isCold ? null : b.first; i !== null; i = i.next) eachOperand(i, count);
    for (const phi of b === loop.head ? [] : b.phis) phi.args.forEach(count);
  }
  return uses;
}

/** What stays the same is added to the base ahead of a loop. That may be outside of the object, so nothing must be called. After `place` */
export function rebase(fn: Fn): void {
  for (const loop of fn.loops) {
    const ways = loop.head.pred.filter(b => !loop.has(b));
    if (loop.isIrregular || loop.head.isCold || ways.length !== 1) continue;
    const byIndex = addressesIn(loop);
    if (byIndex.size === 0) continue;
    const uses = usesIn(loop);
    const fewer = (v: Ins): void => void uses.set(v, (uses.get(v) ?? 0) - 1);
    for (const all of byIndex.values()) {
      fewer(all[0].fixed);
      for (const it of all) fewer(it.base);
    }
    const made = new Map<string, Ins>();
    for (const all of byIndex.values()) {
      const { index, fixed } = all[0];
      const staying = all.filter(it => uses.get(it.base) !== 0).length;
      if (staying > (uses.get(fixed) === 0 ? 1 : 0) || index.block.frequency < ways[0].frequency * 2) continue;
      const rest = fixed === index.a ? index.b : index.a;
      for (const { sum, base, scaled } of all) {
        const key = `${base.id} ${fixed.id} ${scaled?.b.imm ?? 0n} ${index.op}`;
        if (!made.has(key)) {
          const by = scaled === null ? fixed : insertBefore(ways[0].end, fn.make2(Op.Shl, Ty.I64, fixed, scaled.b));
          made.set(key, insertBefore(ways[0].end, fn.make2(index.op, Ty.I64, base, by)));
        }
        const moved = made.get(key)!;
        moved.uses++;
        rest.uses++;
        base.uses--;
        index.uses--;
        if (scaled !== null) [scaled.a, scaled.known, scaled.fl] = [rest, null, 0];
        [sum.a, sum.b, sum.known] = [moved, scaled ?? rest, null];
        sum.fl &= ~Fl.Fits;
      }
      drop(index);
    }
  }
}

/** A way out of a loop of which it can be told ahead how long it is not taken. */
export class Exit {
  constructor(
    readonly block: Block,
    readonly inside: Block,
    /** How `tested` compares with `limit` for the loop to go on. */
    readonly cc: Cc,
    readonly tested: Ins,
    readonly limit: Ins,
    readonly stride: i64,
    readonly doubts: Gc<Ins[]>,
  ) {}
}

export function exitAt(loop: Loop, b: Block, mayDoubt: boolean = false, reads: boolean = false): Exit | null {
  return b.end.op !== Op.Branch || loop.has(b.succ[0]) === loop.has(b.succ[1])
    ? null
    : wayAt(loop, b, loop.has(b.succ[0]), mayDoubt, reads);
}

/** It is about to make room */
const changes = (b: Block): boolean => b.calls || b.succ.some(s => s.calls && s.pred.length === 1);

/** Both ways stay in the loop, and it can be told ahead for how many turns the usual one is taken. */
export function forkAt(loop: Loop, b: Block, reads: boolean): Exit | null {
  if (b.end.op !== Op.Branch || b.succ[0] === b.succ[1] || !b.succ.every(s => loop.has(s) && s !== loop.head)) return null;
  if (b.isChanceTold && Math.max(b.chance, 1 - b.chance) > 0.99) return wayAt(loop, b, b.chance > 0.5, true, reads);
  const [yes, no] = [wayAt(loop, b, true, true, reads), wayAt(loop, b, false, true, reads)];
  const isWithin = (it: Exit | null, chance: number): boolean =>
    it !== null && (it.cc === Cc.B || (it.cc === Cc.Ne && changes(exitOf(it)))) && it.stride !== 0n && (!b.isChanceTold || chance > 0.9);
  return isWithin(yes, b.chance) ? yes : isWithin(no, 1 - b.chance) ? no : null;
}

function wayAt(loop: Loop, b: Block, staysIf: boolean, mayDoubt: boolean, reads: boolean): Exit | null {
  const c = b.end.a;
  // What another loop has compared may be known only there.
  if (c.op !== Op.Cmp || !c.a.isInt || c.block.loop?.has(b) === false) return null;
  const doubts: Gc<Ins[]> = [];
  const [one, other] = [strideOf(loop, c.a, mayDoubt ? doubts : null, reads), strideOf(loop, c.b, mayDoubt ? doubts : null, reads)];
  if (one === IRREGULAR || other === IRREGULAR || (one !== 0n && other !== 0n)) return null;
  const [swaps, plain] = [other !== 0n, staysIf ? c.x : c.x ^ 1];
  const [cc, stride] = [swaps ? SWAPPED[plain] : plain, swaps ? other : one];
  const goesUp = cc === Cc.Lt || cc === Cc.Le || cc === Cc.B || cc === Cc.Be;
  if (stride !== 0n && (cc === Cc.Eq || (cc !== Cc.Ne && goesUp !== stride > 0n && cc !== Cc.B) || stride > 0x10000n || stride < -0x10000n))
    return null;
  return new Exit(b, b.succ[staysIf ? 0 : 1], cc, swaps ? c.b : c.a, swaps ? c.a : c.b, stride, doubts);
}

export const exitOf = (it: Exit): Block => it.block.succ[it.block.succ[0] === it.inside ? 1 : 0];
