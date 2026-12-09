// What the rules that simplify work with: the place, the table of what has been computed, and what tests have shown.
import { int, u64, wrapI64, wrapU64 } from "dough";
import { Block, Cc, eachOperand, Fl, Fn, Ins, insertBefore, narrowed, Op, resolved, Ty } from "./ir.ts";
import {
  anyOf,
  between,
  betweenU,
  bitsIn,
  both,
  compared,
  extended,
  extendedU,
  Fact,
  given,
  infer,
  inverted,
  Known,
  known,
  knownOf,
  lowBits,
  maskOf,
  MOST_FACTS,
  sum,
  SWAPPED,
  truncated,
  unsigned,
  withBits,
} from "./known.ts";
import { numberIn, ofInteger } from "./spans.ts";
import { World } from "./world.ts";

const NEARBY = 12;

function hashOf(i: Ins): u32 {
  let h = Math.imul((i.op << 8) ^ i.ty ^ (i.x << 12) ^ int(i.imm & 0xffffffn), 0x9e3779b1);
  if (i.n > 0) h = Math.imul(h ^ i.a.id, 0x85ebca6b);
  if (i.n > 1) h = Math.imul(h ^ i.b.id, 0xc2b2ae35);
  if (i.n > 2) h = Math.imul(h ^ i.c.id, 0x27d4eb2f);
  const list = i.list;
  if (list !== null) for (const v of list) h = Math.imul(h ^ v.id, 0x85ebca6b);
  return (h ^ (h >>> 15)) >>> 0;
}

function isSame(i: Ins, o: Ins): boolean {
  if (
    i.op !== o.op ||
    i.ty !== o.ty ||
    i.x !== o.x ||
    i.imm !== o.imm ||
    (i.n > 0 && i.a !== o.a) ||
    (i.n > 1 && i.b !== o.b) ||
    (i.n > 2 && i.c !== o.c)
  )
    return false;
  const list = i.list;
  return list === null || list.every((v, k) => v === o.args[k]);
}

/** What makes the code harder to reason about is left for the last. */
export const enum Walk {
  Early,
  Only,
  Last,
}

export abstract class Pass {
  block: Block;
  /** What is new goes ahead of it. */
  cursor: Ins;
  /** The instruction has changed, and is to be looked at again. */
  again = false;
  changes: i32 = 0;
  /** New blocks, with the order of those from which they are reached. */
  readonly added: Block[] = [];
  private readonly filled: i32[] = [];
  private readonly probe: Ins;

  constructor(
    readonly world: World,
    readonly fn: Fn,
    readonly walk: Walk,
  ) {
    this.block = fn.entry;
    this.cursor = fn.entry.end;
    this.probe = fn.make(Op.Nop, Ty.Void);
  }

  abstract fold(i: Ins): Ins;

  /** The tests ahead of it may turn out to be limits. */
  hasRounded = false;

  known(v: Ins): Known {
    return knownOf(v, this.block);
  }

  get mark(): i32 {
    return this.filled.length;
  }

  forgetSince(mark: i32): void {
    while (this.filled.length > mark) this.fn.numbered[this.filled.pop()!] = null;
  }

  /** The same from further up, or itself. */
  number(i: Ins): Ins {
    const mask = this.fn.numbered.length - 1;
    let at = hashOf(i) & mask;
    for (let o = this.fn.numbered[at]; o !== null; o = this.fn.numbered[at]) {
      if (isSame(i, o)) {
        if ((o.fl & ~i.fl & Fl.Fits) !== 0) o.known = null;
        o.fl &= i.fl | ~(Fl.Fits | Fl.Loose);
        if (i.op === Op.Add) o.fl |= i.fl & Fl.Counts;
        return resolved(o);
      }
      at = (at + 1) & mask;
    }
    this.fn.numbered[at] = i;
    if (this.filled.push(at) * 2 > mask) this.makeRoom();
    return i;
  }

  private makeRoom(): void {
    const table = this.fn.numbered;
    const all = this.filled.map(at => table[at]!);
    this.forgetSince(0);
    for (let more = table.length * 3; more > 0; more--) table.push(null);
    for (const i of all) {
      let at = hashOf(i) & (table.length - 1);
      while (table[at] !== null) at = (at + 1) & (table.length - 1);
      table[at] = i;
      this.filled.push(at);
    }
  }

  /** What has been computed further up. */
  existing(op: Op, ty: Ty, a: Ins, b: Ins | null, x: i32 = 0): Ins | null {
    const probe = this.probe;
    probe.become(op, a, b);
    probe.ty = ty;
    probe.x = x;
    const mask = this.fn.numbered.length - 1;
    for (let at = hashOf(probe) & mask; this.fn.numbered[at] !== null; at = (at + 1) & mask)
      if (isSame(probe, this.fn.numbered[at]!)) return resolved(this.fn.numbered[at]!);
    return null;
  }

  /** What it comes to: itself, or else it is no longer needed. */
  settle(i: Ins): Ins {
    for (let turns = 0; turns < 8; turns++) {
      this.again = false;
      const it = this.fold(i);
      if (it !== i) return it;
      if (!this.again) break;
      this.changes++;
    }
    const mark = this.mark;
    if (i.isPure || (i.fl & (Fl.Fixed | Fl.Volatile)) === Fl.Fixed) {
      const it = this.number(i);
      if (it.block !== this.block && (i.a.facts !== null || i.b.facts !== null)) this.lookAgain(it, this.block);
      if (it !== i) return it;
    }
    if (!i.isInt) return i;
    const k = (i.op === Op.F2I ? ofInteger(i, this.block) : null) ?? infer(i, this.block);
    i.known = k;
    if (!k.isOne || !i.isIdle) return i;
    this.forgetSince(mark);
    return this.fn.const(i.ty, k.low);
  }

  /** It is new. */
  value(i: Ins): Ins {
    i.block = this.block;
    const it = this.settle(i);
    if (it === i) return insertBefore(this.cursor, i);
    eachOperand(i, v => void v.uses--);
    return it;
  }

  hole(which: int): Ins {
    const i = this.fn.make(Op.Hole, Ty.I64);
    i.x = which;
    return this.value(i);
  }

  un(op: Op, ty: Ty, a: Ins): Ins {
    return this.value(this.fn.make1(op, ty, a));
  }

  bin(op: Op, a: Ins, b: Ins, fl: u16 = 0): Ins {
    const i = this.fn.make2(op, a.ty, a, b);
    i.fl = fl;
    return this.value(i);
  }

  binK(op: Op, a: Ins, k: i64, fl: u16 = 0): Ins {
    return this.bin(op, a, this.fn.const(op >= Op.Shl && op <= Op.Ror ? Ty.I32 : a.ty, k), fl);
  }

  cmp(cc: Cc, a: Ins, b: Ins): Ins {
    return this.value(this.fn.compare(cc, a, b));
  }

  cmpK(cc: Cc, a: Ins, k: i64): Ins {
    return this.cmp(cc, a, this.fn.const(a.ty, k));
  }

  select(c: Ins, yes: Ins, no: Ins): Ins {
    return this.value(this.fn.make3(Op.Select, yes.ty, c, yes, no));
  }

  /** Of a condition. */
  opposite(c: Ins): Ins {
    return c.op === Op.Cmp ? this.cmp(oppositeOf(c), c.a, c.b) : this.cmpK(Cc.Eq, c, 0n);
  }

  /** In place. */
  change(i: Ins, op: Op, a: Ins, b: Ins | null, fl: u16 = 0): Ins {
    eachOperand(i, v => void v.uses--);
    i.become(op, a, b);
    i.list = null;
    i.fl = fl;
    a.uses++;
    if (b !== null) b.uses++;
    this.again = true;
    return i;
  }

  setA(i: Ins, a: Ins): void {
    i.a.uses--;
    i.a = a;
    a.uses++;
  }

  setB(i: Ins, b: Ins): void {
    i.b.uses--;
    i.b = b;
    b.uses++;
  }

  /** The condition holds, or does not, from the block `at` on, or on the way from it to `before`. */
  learn(c: Ins, holds: boolean, at: Block, before: Block | null): void {
    if (c.floats) return;
    if (c.op !== Op.Cmp)
      return this.narrow(
        c,
        given(c.ty, holds ? Cc.Ne : Cc.Eq, knownOf(c, at, before), knownOf(this.fn.const(c.ty, 0n), at)),
        at,
        before,
        3,
      );
    c.facts = new Fact(at, before, knownOf(this.fn.int(holds ? 1 : 0), at), Cc.Eq, c, c.facts);
    const [a, b] = [c.a, c.b];
    const other = a.isInt ? null : this.existing(Op.Cmp, c.ty, a, b, oppositeOf(c));
    if (other !== null) other.facts = new Fact(at, before, knownOf(this.fn.int(holds ? 0 : 1), at), Cc.Eq, other, other.facts);
    if (!a.isInt && c.x === (holds ? Cc.Ord : Cc.Unord)) for (const v of [a, b]) v.facts = new Fact(at, before, null, Cc.Ord, v, v.facts);
    if (b.op === Op.FConst && !a.floats && c.x !== Cc.Unord && c.x !== Cc.Ord && numberIn(b) === numberIn(b))
      a.facts = new Fact(at, before, null, holds ? c.x : oppositeOf(c), b, a.facts);
    if (!a.isInt) return;
    const cc = holds ? c.x : c.x ^ 1;
    const [ka, kb] = [knownOf(a, at, before), knownOf(b, at, before)];
    if (!b.isConst || cc === Cc.Ne) a.facts = new Fact(at, before, null, cc, b, a.facts);
    if (!b.isConst) b.facts = new Fact(at, before, null, SWAPPED[cc], a, b.facts);
    this.narrow(a, given(a.ty, cc, ka, kb), at, before, 3);
    if (!b.isConst) this.narrow(b, given(a.ty, SWAPPED[cc], kb, ka), at, before, 3);
  }

  /** At what has been computed further up, with what has turned out about its operands since. */
  private lookAgain(v: Ins, at: Block): void {
    if (!v.isInt || !v.isPure || v.n === 0 || v.op === Op.Cmp) return;
    const [old, now] = [knownOf(v, at), infer(v, at)];
    const isNarrower = now.low > old.low || now.high < old.high || now.lowU > old.lowU || now.highU < old.highU;
    if (isNarrower || (now.zeros & old.zeros) !== now.zeros || (now.ones & old.ones) !== now.ones)
      this.narrow(v, both(v.ty, old, now), at, null, 0);
  }

  /** At what has been computed right ahead of the test with which `from` ends. `at` is only reached from there. */
  lookBehind(from: Block, at: Block): void {
    let first = from.end;
    for (let left = NEARBY; left > 0 && first.prev !== null; left--) first = first.prev;
    for (let i = first; i !== from.end; i = i.next!)
      if (i.a.facts?.block === at || i.b.facts?.block === at || i.c.facts?.block === at) this.lookAgain(i, at);
  }

  private narrowWidened(v: Ins, k: Known, at: Block, before: Block | null): void {
    for (const op of [Op.Zext, Op.Sext]) {
      const wide = this.existing(op, Ty.I64, v, null);
      if (wide === null) continue;
      const [old, now] = [knownOf(wide, at, before), op === Op.Zext ? extendedU(k) : extended(k)];
      if (now.low > old.low || now.high < old.high) wide.facts = new Fact(at, before, both(Ty.I64, old, now), Cc.Eq, wide, wide.facts);
    }
  }

  private narrowNext(phi: Ins, k: Known, at: Block, before: Block | null): void {
    for (const it of phi.args.map(resolved)) {
      const next = it.op === Op.And || it.op === Op.Ext ? resolved(it.a) : it;
      if (next.op !== Op.Add || next.a !== phi || !next.b.isConst || next.block === at || !next.block.dominates(at)) continue;
      const [old, now] = [knownOf(next, at, before), sum(phi.ty, k, knownOf(next.b, at), (next.fl & Fl.Fits) !== 0)];
      if (now.low > old.low || now.high < old.high) this.narrow(next, both(phi.ty, old, now), at, before, 0);
    }
  }

  /** And what follows for its operands. */
  narrow(v: Ins, k: Known, at: Block, before: Block | null, depth: int): void {
    if (v.floats || k.low > k.high || k.lowU > k.highU || k === knownOf(v, at, before)) return;
    if (v.op === Op.Cmp) return k.isOne ? this.learn(v, k.low !== 0n, at, before) : undefined;
    v.facts = new Fact(at, before, k, Cc.Eq, v, v.facts);
    if (v.ty === Ty.I32) this.narrowWidened(v, k, at, before);
    if (v.op === Op.Phi && v.block.headsLoop) this.narrowNext(v, k, at, before);
    if (depth === 0 || !v.a.isInt) return;
    const more = (o: Ins, about: Known): void => {
      const old = knownOf(o, at, before);
      const now = both(o.ty, old, about);
      if (
        now.low > old.low ||
        now.high < old.high ||
        now.lowU > old.lowU ||
        now.highU < old.highU ||
        now.zeros !== old.zeros ||
        now.ones !== old.ones
      )
        this.narrow(o, now, at, before, depth - 1);
    };
    const [ty, mask] = [v.ty, maskOf(v.ty)];
    const c = unsigned(ty, v.b.imm);
    switch (v.op) {
      case Op.Add:
        if (v.b.isConst) more(v.a, sum(ty, k, knownOf(this.fn.const(ty, wrapI64(-v.b.imm)), at), false));
        break;
      case Op.Zext:
      case Op.Sext:
        more(v.a, truncated(k));
        break;
      case Op.Trunc:
        more(v.a, knownOf(v.a, at, before).highU <= 0xffffffffn ? betweenU(Ty.I64, k.lowU, k.highU) : withBits(Ty.I64, k.zeros, k.ones));
        break;
      case Op.Not:
        more(v.a, inverted(ty, k));
        break;
      case Op.And:
        more(v.a, known(ty, anyOf(ty).low, anyOf(ty).high, k.lowU, mask, v.b.isConst ? k.zeros & c : 0n, k.ones));
        if (!v.b.isConst) more(v.b, known(ty, anyOf(ty).low, anyOf(ty).high, k.lowU, mask, 0n, k.ones));
        break;
      case Op.Or:
        more(v.a, known(ty, anyOf(ty).low, anyOf(ty).high, 0n, k.highU, k.zeros, v.b.isConst ? k.ones & (mask ^ c) : 0n));
        if (!v.b.isConst) more(v.b, known(ty, anyOf(ty).low, anyOf(ty).high, 0n, k.highU, k.zeros, 0n));
        break;
      case Op.Xor:
        if (v.b.isConst) more(v.a, withBits(ty, (k.zeros & (mask ^ c)) | (k.ones & c), (k.ones & (mask ^ c)) | (k.zeros & c)));
        break;
      case Op.Shr:
      case Op.Sar: {
        if (!v.b.isConst) break;
        const by = int(v.b.imm) & (bitsIn(ty) - 1);
        if (v.op === Op.Shr) more(v.a, betweenU(ty, wrapU64(k.lowU << u64(by)) & mask, (wrapU64(k.highU << u64(by)) | lowBits(by)) & mask));
        else
          more(
            v.a,
            between(
              ty,
              narrowed(ty, wrapI64(wrapU64(k.low) << u64(by))),
              narrowed(ty, wrapI64(wrapU64(wrapU64(k.high) << u64(by)) | lowBits(by))),
            ),
          );
        break;
      }
    }
  }
}

export const oppositeOf = (c: Ins): Cc => (!c.a.isInt && (c.x & 15) >= Cc.Lt && (c.x & 15) <= Cc.Gt ? c.x ^ Cc.Neg : c.x ^ 1);

/** How a can lie to b: 1 less, 2 the same, 4 greater. */
const ORDERS = [2, 5, 1, 6, 3, 4, 1, 6, 3, 4];

/** Of a comparison that has been made further up, by what has turned out since: 1, 0 or -1. */
export function decided(c: Ins, at: Block, before: Block | null): int {
  if (c.op !== Op.Cmp) return -1;
  const [a, b] = [resolved(c.a), resolved(c.b)];
  if (!a.isInt || (a.facts === null && b.facts === null)) return -1;
  const answer = related(c.x, a, b, at, before);
  return answer < 0 ? compared(c.x, knownOf(a, at, before), knownOf(b, at, before)) : answer;
}

/** What tests of the one against the other have shown: 1, 0 or -1. */
export function related(cc: Cc, a: Ins, b: Ins, at: Block, before: Block | null): int {
  let left = MOST_FACTS;
  let possible = 7;
  for (let f = a.facts; f !== null && left-- > 0; f = f.next) {
    if (f.other !== b || f.known !== null || !f.holdsAt(at, before)) continue;
    if (cc <= Cc.Ne && f.cc > Cc.Ne) possible &= (ORDERS[f.cc] & 2) === 0 ? 5 : 7;
    else if (f.cc <= Cc.Ne || f.cc >= Cc.B === cc >= Cc.B || (knownOf(a, at, before).low >= 0n && knownOf(b, at, before).low >= 0n))
      possible &= ORDERS[f.cc];
  }
  return (possible & ~ORDERS[cc]) === 0 ? 1 : (possible & ORDERS[cc]) === 0 ? 0 : -1;
}
