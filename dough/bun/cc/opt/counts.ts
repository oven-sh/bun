// Loops that go through the bits of a number begin with their last turn.
import { ctz64, i64, int, u64, wrapI64, wrapU64 } from "dough";
import { goOnly } from "./edges.ts";
import { Block, Cc, Fn, Ins, insertBefore, Op, Ty } from "./ir.ts";
import { bitsIn, given, Known, knownOf, leastOf, SWAPPED, unsigned } from "./known.ts";
import { sweep } from "./order.ts";
import { Feature } from "./world.ts";

const isPower = (n: u64): boolean => n !== 0n && (n & (n - 1n)) === 0n;
const isCast = (v: Ins): boolean => v.op === Op.Zext || v.op === Op.Sext || v.op === Op.Trunc;

class Skipper {
  private readonly ahead: Block;
  /** No other turn can follow. Else there may be no end to it, and that has to stay so. */
  private isLast = false;
  /** All its bits are gone through, and it is not asked for otherwise. */
  private emptied: Ins | null = null;

  constructor(
    private readonly fn: Fn,
    private readonly b: Block,
  ) {
    this.ahead = b.pred[0];
  }

  private un(op: Op, ty: Ty, a: Ins): Ins {
    return insertBefore(this.ahead.end, this.fn.make1(op, ty, a));
  }

  private bin(op: Op, a: Ins, b: Ins): Ins {
    return insertBefore(this.ahead.end, this.fn.make2(op, a.ty, a, b));
  }

  private by(op: Op, a: Ins, n: i64): Ins {
    return this.bin(op, a, op >= Op.Shl && op <= Op.Sar ? this.fn.int(int(n)) : this.fn.const(a.ty, n));
  }

  /** With what the last tests have shown. */
  private known(v: Ins, b: Block = this.ahead, left: int = 4): Known {
    if (left === 0 || b.pred.length !== 1) return knownOf(v, b);
    const [k, end, c] = [this.known(v, b.pred[0], left - 1), b.pred[0].end, b.pred[0].end.a];
    if (end.op !== Op.Branch || c.op !== Op.Cmp || !c.b.isConst) return k;
    const cc = b.pred[0].succ[0] === b ? c.x : c.x ^ 1;
    if (c.a === v) return given(v.ty, cc, k, knownOf(c.b, b));
    if (cc !== Cc.Eq || c.b.imm !== 0n || c.a.op !== Op.Shr || c.a.a !== v || !c.a.b.isConst) return k;
    return given(v.ty, Cc.B, k, knownOf(this.fn.const(v.ty, wrapI64(1n << c.a.b.imm)), b));
  }

  private isFixed(v: Ins): boolean {
    return v.floats || v.block !== this.b;
  }

  /** The phi that it is, or is the next value of. */
  private phiOf(v: Ins): Ins | null {
    return this.b.phis.find(it => it === v || it.args[1] === v) ?? null;
  }

  /** `Shr`, `Sar` or `Shl` for what moves by one bit in each turn, `And` for what loses its lowest. */
  private moveOf(phi: Ins): Op {
    let next = phi.args[1];
    if (next.op === Op.Ext && next.x === Ty.U16 && next.a.op === Op.Shr && this.known(phi.args[0]).highU < 65536n) next = next.a;
    if (next.op >= Op.Shl && next.op <= Op.Sar && next.a === phi && next.b.is(1n)) return next.op;
    if (next.op === Op.UDiv && next.a === phi && next.b.is(2n)) return Op.Shr;
    if (next.op === Op.Add && next.a === phi && next.b === phi) return Op.Shl;
    const isLess = (v: Ins): boolean => v.op === Op.Add && v.a === phi && v.b.is(-1n) && v.uses === 1;
    return next.op === Op.And && (next.a === phi ? isLess(next.b) : next.b === phi && isLess(next.a)) ? Op.And : Op.Nop;
  }

  private leading(v: Ins): Ins {
    return this.un(Op.Clz, Ty.I32, this.known(v).lowU > 0n ? v : this.by(Op.Or, v, 1n));
  }

  private trailing(v: Ins): Ins {
    return this.un(Op.Ctz, Ty.I32, this.by(Op.Or, v, leastOf(v.ty)));
  }

  /** How many bits it has above the lowest `n`. */
  private above(v: Ins, n: int): Ins | null {
    if (n === 0 || n > bitsIn(v.ty)) return null;
    return this.bin(Op.Sub, this.fn.int(bitsIn(v.ty) - 1), this.leading(n === 1 ? v : this.by(Op.Shr, v, i64(n - 1))));
  }

  /** Of a counter by which is shifted: what it is in the first turn, and whether it goes up. */
  private counter(v: Ins, bits: int): [Ins, boolean] | null {
    while (isCast(v) || (v.op === Op.And && v.b.is(i64(bits - 1)))) v = v.a;
    const phi = this.phiOf(v);
    const next = phi?.args[1];
    if (phi === null || next === undefined || next.op !== Op.Add || next.a !== phi || !(next.b.is(1n) || next.b.is(-1n))) return null;
    const first = v === phi ? phi.args[0] : this.bin(Op.Add, phi.args[0], next.b);
    return [first.ty === Ty.I32 ? first : this.un(Op.Trunc, Ty.I32, first), next.b.imm > 0n];
  }

  /** It goes on as long as the bit is clear, or set. */
  private whileBit(v: Ins, mask: Ins, isClear: boolean): Ins | null {
    const turned = (it: Ins): Ins => (isClear ? it : this.un(Op.Not, it.ty, it));
    const bit = mask.isConst ? unsigned(mask.ty, mask.imm) : 0n;
    if (v.op === Op.Trunc && mask.isConst) v = v.a;
    const bits = bitsIn(v.ty);
    const isAimed = mask.op === Op.Shl && mask.a.is(1n) && this.isFixed(v);
    if (isAimed || (mask.is(1n) && v.op === Op.Shr && this.isFixed(v.a))) {
      const [of, it] = [isAimed ? v : v.a, this.counter(isAimed ? mask.b : v.b, bits)];
      if (it === null) return null;
      this.isLast = isClear && this.known(of).lowU > 0n;
      const around = this.bin(Op.Rol, turned(of), this.un(it[1] ? Op.Neg : Op.Not, Ty.I32, it[0]));
      return it[1] ? this.trailing(around) : this.leading(around);
    }
    const phi = this.phiOf(v);
    if (phi === null || !isPower(bit)) return null;
    const [move, at, done] = [this.moveOf(phi), ctz64(bit), v === phi ? 0 : 1];
    if (move === Op.Shl) return at < done ? null : this.leading(turned(this.by(move, phi.args[0], i64(done + bits - 1 - at))));
    if ((move !== Op.Shr && move !== Op.Sar) || at + done >= bits) return null;
    return this.trailing(turned(this.by(move, phi.args[0], i64(done + at))));
  }

  /** It goes on as long as a power of two is less. */
  private whileBelow(v: Ins, limit: Ins): Ins | null {
    if (!this.isFixed(limit) || this.known(limit).lowU === 0n) return null;
    const phi = this.phiOf(v);
    let [from, more]: [Ins, i64] = [v, 0n];
    if (phi !== null && this.moveOf(phi) === Op.Shl) [from, more] = [phi.args[0], i64(v === phi ? 0 : 1)];
    else if (v.op === Op.Shl) {
      let count = v.b;
      while (isCast(count)) count = count.a;
      const counter = this.phiOf(count);
      if (counter === null || !counter.args[0].isConst || this.counter(v.b, 0)?.[1] !== true) return null;
      [from, more] = [v.a, wrapI64(counter.args[0].imm + i64(count === counter ? 0 : 1))];
    }
    if (!from.isConst || !isPower(unsigned(v.ty, from.imm)) || more < 0n || more > 63n) return null;
    const lowest = ctz64(unsigned(v.ty, from.imm)) + int(more);
    this.isLast = this.known(limit).highU <= unsigned(v.ty, leastOf(v.ty));
    return lowest >= bitsIn(v.ty) ? null : this.above(this.by(Op.Add, limit, -1n), lowest);
  }

  /** How often the test passes. */
  private passes(c: Ins): Ins | null {
    let [cc, v, limit] = [this.b.succ[0] === this.b ? c.x : c.x ^ 1, c.a, c.b];
    if (this.isFixed(v)) [cc, v, limit] = [SWAPPED[cc], limit, v];
    if (cc <= Cc.Ne && limit.is(0n) && v.op === Op.And && this.phiOf(v) === null)
      return v.a.op === Op.Shl && v.a.a.is(1n) ? this.whileBit(v.b, v.a, cc === Cc.Eq) : this.whileBit(v.a, v.b, cc === Cc.Eq);
    if ((cc === Cc.Lt || cc === Cc.Ge) && limit.is(0n)) return this.whileBit(v, this.fn.const(v.ty, leastOf(v.ty)), cc === Cc.Ge);
    if (cc === Cc.B && !limit.isConst) return this.whileBelow(v, limit);
    const phi = this.phiOf(v);
    if (phi === null || !limit.isConst) return null;
    const [move, start, done] = [this.moveOf(phi), phi.args[0], v === phi ? 0 : 1];
    const isPlain = this.known(start).low >= 0n;
    if (move === Op.And) {
      if (cc !== Cc.Ne || limit.imm !== 0n || done === 0 || phi.uses > 2 || (this.fn.features & Feature.Popcnt) === 0) return null;
      this.isLast = true;
      return this.un(Op.Popcnt, Ty.I32, this.bin(Op.And, start, this.by(Op.Add, start, -1n)));
    }
    if (cc > Cc.Ne && cc < Cc.B && (!isPlain || limit.imm < 0n)) return null;
    const next = wrapU64(unsigned(v.ty, limit.imm) + (cc === Cc.Ae || cc === Cc.Ge || cc === Cc.B || cc === Cc.Lt ? 0n : 1n));
    if (!isPower(next)) return null;
    if (move === Op.Shl) {
      if ((cc !== Cc.B && cc !== Cc.Be) || ctz64(next) >= bitsIn(v.ty)) return null;
      this.isLast = this.known(start).lowU > 0n && isPlain;
      const room = this.by(Op.Add, this.leading(this.by(move, start, i64(done))), i64(ctz64(next) + 1 - bitsIn(v.ty)));
      return this.bin(Op.And, room, this.un(Op.Not, Ty.I32, this.by(Op.Sar, room, 31n)));
    }
    const isAbove = cc === Cc.A || cc === Cc.Ae || cc === Cc.Gt || cc === Cc.Ge || (cc === Cc.Ne && next <= 2n);
    if (!isAbove || !(move === Op.Shr || (move === Op.Sar && isPlain))) return null;
    this.isLast = cc !== Cc.Ne || next === 1n || this.known(start).lowU > u64(done);
    const adds = this.b.phis.filter(it => this.bitAddedTo(it) === phi).length;
    if (this.isLast && ctz64(next) + done === 1 && phi.uses === 2 - done + adds) this.emptied = phi;
    return this.above(start, ctz64(next) + done);
  }

  /** What it is so many turns later, which are fewer than 64. */
  private after(phi: Ins, turns: Ins): Ins | null {
    const [start, next, move] = [phi.args[0], phi.args[1], this.moveOf(phi)];
    const wide = (v: Ins, op: Op): Ins => (v.ty === Ty.I64 ? v : this.un(op, Ty.I64, v));
    const fitted = (v: Ins): Ins => (v.ty === phi.ty ? v : this.un(phi.ty === Ty.I64 ? Op.Zext : Op.Trunc, phi.ty, v));
    if (move === Op.And) return this.isLast && this.phiOf(this.b.end.a.a) === phi ? this.fn.const(phi.ty, 0n) : null;
    if (phi === this.emptied) return this.fn.const(phi.ty, 0n);
    if (move !== Op.Nop) return fitted(this.bin(move, wide(start, move === Op.Sar ? Op.Sext : Op.Zext), turns));
    if (next.op !== Op.Add || (next.a !== phi && next.b !== phi)) return null;
    const [more, of] = [next.a === phi ? next.b : next.a, this.bitAddedTo(phi)];
    if (this.isFixed(more)) return this.bin(Op.Add, start, this.bin(Op.Mul, fitted(turns), more));
    if (of === null || (this.fn.features & Feature.Popcnt) === 0) return null;
    if (of === this.emptied) return this.bin(Op.Add, start, fitted(this.un(Op.Popcnt, Ty.I32, of.args[0])));
    const passed = this.un(Op.Not, Ty.I64, this.bin(Op.Shl, this.fn.const(Ty.I64, -1n), turns));
    return this.bin(Op.Add, start, fitted(this.un(Op.Popcnt, Ty.I32, this.bin(Op.And, wide(of.args[0], Op.Zext), passed))));
  }

  /** The phi of which it adds up the lowest bits, which nothing else looks at. */
  private bitAddedTo(sum: Ins): Ins | null {
    const next = sum.args[1];
    if (next.op !== Op.Add || (next.a !== sum && next.b !== sum)) return null;
    let more = next.a === sum ? next.b : next.a;
    while (isCast(more) && more.uses === 1) more = more.a;
    if (more.op !== Op.And || !more.b.is(1n) || more.uses > 1) return null;
    const of = more.a.op === Op.Trunc && more.a.uses === 1 ? more.a.a : more.a;
    return this.b.phis.includes(of) && this.moveOf(of) === Op.Shr ? of : null;
  }

  run(): boolean {
    const b = this.b;
    for (let i = b.first; i !== b.last; i = i!.next) if (!i!.isPure || i!.mayTrap) return false;
    if (b.end.op !== Op.Branch || b.end.a.op !== Op.Cmp || !b.end.a.a.isInt || !b.phis.every(it => it.isInt)) return false;
    const turns = this.passes(b.end.a);
    const values = b.phis.map(phi => (turns === null ? null : this.after(phi, turns)));
    if (turns === null || values.includes(null)) return false;
    b.phis.forEach((phi, k) => void (phi.args[0] = values[k]!));
    if (this.isLast) goOnly(b, b.succ[b.succ[0] === b ? 1 : 0]);
    b.chance = b.succ[0] === b ? 0.001 : 0.999;
    b.isChanceTold = true;
    return true;
  }
}

/** Needs the shape, and what is known of the values. */
export function skipBits(fn: Fn): boolean {
  let [did, values] = [false, fn.values];
  for (const loop of fn.isStencil ? [] : fn.loops) if (loop.blocks.length === 1 && new Skipper(fn, loop.head).run()) did = true;
  if (fn.values > values) sweep(fn);
  return did;
}
