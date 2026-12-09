// Second operands, comparisons, and what goes by the flags.
import { ctz64, i64, int, wrapI64 } from "dough";
import { A64_CC, ADD_IMM, ADD_REG, ANDS_REG, bitmask, CBZ, CC_OF_FLOATS, CSEL, CSINC, CSINV, EXTENDS, FCMP } from "../../all.ts";
import { IF_NOT_ZERO, MADD, SETS_FLAGS, SUB_IMM, SUB_REG, TBZ, TO_IMM } from "../../all.ts";
import { Carry } from "../carries.ts";
import { isPowerOfTwo } from "../fold.ts";
import { isNumber, isNumberAndMore } from "../holes.ts";
import { Cc, Ins, narrowed, Op, Ty } from "../ir.ts";
import { SWAPPED, unsigned } from "../known.ts";
import { Form, M, Mf } from "../machine.ts";
import { asksChain, canFollow, lengthOf } from "./tests.ts";
import { Words } from "./address.ts";
import { bitsIn, CCMP, CSNEG, double, Extend, FCSEL, MULH, Several, Test, twelveBits, When, wide, X } from "./words.ts";

const ROTATES = 3;
const whenOfNumbers = (how: int): int => ((how & 15) >= Cc.Unord ? When.Vs + (how & 1) : CC_OF_FLOATS[how & 15]) ^ (how >= Cc.Neg ? 1 : 0);
/** Flags with which it does */
const HOLDS = [4, 0, 2, 0, 8, 0, 1, 0, 2, 0, 0, 8, 0, 4];
const FCCMP = 0x1e200400;

export class Conditions extends Words {
  /** What `second` has found: the bits that tell what is done with the operand. */
  how = 0;

  /** How it is extended, or -1. */
  extensionIn(v: Ins): int {
    if (v.op === Op.Ext) return (v.x >> 1) + ((v.x & 1) === 0 ? Extend.I8 : 0);
    if (v.op === Op.And) return v.b.is(255n) ? Extend.U8 : v.b.is(65535n) ? Extend.U16 : -1;
    if (v.op === Op.Sext) return v.a.op === Op.Load && v.a.uses === 1 ? -1 : Extend.I32;
    return v.op === Op.Zext && !this.clears(v.a) ? Extend.U32 : -1;
  }

  /** The operand that can be shifted and, in a sum, extended. `ahead`: the other one, which cannot be zero for that. */
  second(v: Ins, ahead: Ins | null): Ins {
    this.how = 0;
    if (!this.isPart(v)) return v;
    const bits = bitsIn(v.ty);
    const shifts = v.op >= Op.Shl && v.op <= (ahead === null ? Op.Ror : Op.Sar) && v.b.isConst;
    const by = shifts ? int(v.b.imm & i64(bits - 1)) : 0;
    const inner = shifts && v.op === Op.Shl && by <= 4 && this.isPart(v.a) ? v.a : v;
    let extension = ahead === null || ahead.is(0n) || ahead.op === Op.Undef ? -1 : this.extensionIn(inner);
    if (extension >= 0) {
      const isTwice = extension === Extend.I32 && this.isPart(inner.a) && inner.a.op === Op.Ext;
      if (isTwice) extension = this.extensionIn(inner.a);
      this.how = EXTENDS | (extension << 13) | (by << 10);
      return isTwice ? inner.a.a : inner.a;
    }
    if (!shifts) return v;
    this.how = (Math.min(v.op - Op.Shl, ROTATES) << 22) | ((v.op === Op.Rol ? -by & (bits - 1) : by) << 10);
    return v.a;
  }

  /** It had better be the second. */
  suitsSecond(v: Ins, isSum: boolean): boolean {
    return this.second(v, isSum ? v : null) !== v;
  }

  /** `d`: zero for a comparison. */
  sum(subtracts: boolean, ty: Ty, d: i32, a: Ins, b: Ins, flags: int): M {
    if ((isNumber(b) || (d === 0 && isNumberAndMore(b))) && !a.is(0n)) {
      const code = (subtracts ? SUB_REG : ADD_REG) | wide(ty) | flags | EXTENDS | (Extend.I32 << 13) | (X.Address << 16);
      const it = this.word(code, d, this.value(a));
      if (isNumber(b)) it.inImm = b.x;
      else [it.inImm, it.imm] = [b.a.x, b.b.imm];
      return it;
    }
    const short = b.isConst ? twelveBits(b.imm < 0n ? wrapI64(-b.imm) : b.imm) : -1;
    if (short >= 0 && !a.is(0n)) {
      const code = (subtracts !== b.imm < 0n ? SUB_IMM : ADD_IMM) | wide(ty) | flags | short;
      return this.word(code, d, a.op === Op.StackPointer ? 0 : this.value(a));
    }
    const v = this.second(b, a);
    const code = (subtracts ? SUB_REG : ADD_REG) | wide(ty) | flags;
    if (a.op === Op.StackPointer && this.how === 0) return this.word(code | EXTENDS | (Extend.None << 13), d, 0, this.orZero(v));
    const how = this.how;
    return this.word(code | how, d, this.orZero(a), this.orZero(v));
  }

  logical(code: int, d: i32, a: Ins, b: Ins): M {
    const mask = b.isConst ? bitmask(a.ty, b.imm) : null;
    if (mask !== null) return this.word((code ^ TO_IMM) | wide(a.ty) | mask, d, this.value(a));
    if (this.suitsSecond(a, false) && !this.suitsSecond(b, false)) [a, b] = [b, a];
    const v = this.second(b, null);
    const how = this.how;
    return this.word(code | wide(a.ty) | how, d, this.orZero(a), this.orZero(v));
  }

  private integers(c: Ins): int {
    let [a, b, cc] = [c.a, c.b, c.x];
    const fits = (v: i64): boolean => twelveBits(v < 0n ? wrapI64(-v) : v) >= 0;
    if (b.is(0n) && cc <= Cc.Ne && a.op === Op.And && (a.uses === 1 || (a.b.isConst && a.block !== this.block))) {
      const isBit = a.b.is(1n) && a.a.op === Op.Shr && a.a.b.isConst;
      const mask = isBit ? this.fn.const(a.ty, wrapI64(1n << (a.a.b.imm & 63n))) : a.b;
      this.logical(ANDS_REG, 0, isBit ? a.a.a : a.a, mask).fl = Mf.SetsFlags;
      return cc;
    }
    if (cc <= Cc.Ne && a.ty === Ty.I64 && b.is(-0x8000000000000000n)) {
      // Nothing else overflows if one is taken from it.
      this.sum(true, a.ty, 0, a, this.fn.const(a.ty, 1n), SETS_FLAGS).fl = Mf.SetsFlags;
      return When.Vs + cc;
    }
    if (b.isConst && cc >= Cc.B && !fits(b.imm)) {
      // Less than a power of two has none of the bits from there on.
      const limit = unsigned(b.ty, cc <= Cc.Ae ? b.imm : wrapI64(b.imm + 1n));
      if (isPowerOfTwo(limit)) {
        this.logical(ANDS_REG, 0, a, this.fn.const(a.ty, wrapI64(-i64(limit >> 1n) * 2n))).fl = Mf.SetsFlags;
        return cc === Cc.B || cc === Cc.Be ? When.Eq : When.Ne;
      }
    }
    if (b.isConst && cc > Cc.Ne && !fits(b.imm)) {
      // Less than a number is no more than the one ahead of it.
      const isLess = cc === Cc.Lt || cc === Cc.Ge || cc === Cc.B || cc === Cc.Ae;
      const next = narrowed(b.ty, wrapI64(b.imm + (isLess ? -1n : 1n)));
      if (fits(next)) [b, cc] = [this.fn.const(b.ty, next), cc + (isLess ? 2 : -2)];
    }
    const isOpen = isNumber(b) || isNumberAndMore(b);
    if (b.op === Op.StackPointer || (!isOpen && (a.isConst || (!b.isConst && this.suitsSecond(a, true) && !this.suitsSecond(b, true)))))
      [a, b, cc] = [b, a, SWAPPED[cc]];
    if (cc <= Cc.Ne && b.op === Op.Neg && this.isPart(b)) this.sum(false, a.ty, 0, a, b.a, SETS_FLAGS).fl = Mf.SetsFlags;
    else this.sum(true, a.ty, 0, a, b, SETS_FLAGS).fl = Mf.SetsFlags;
    return A64_CC[cc];
  }

  numbers(a: Ins, b: Ins, how: int): int {
    const isZero = b.op === Op.FConst && (b.imm === 0n || b.imm === -0x8000000000000000n);
    const code = FCMP | double(a.ty);
    (isZero ? this.word(code | 8, -1, this.value(a)) : this.word(code, -1, this.value(a), this.value(b))).fl = Mf.SetsFlags;
    return whenOfNumbers(how);
  }

  private overflow(c: Ins): int {
    const ty = c.a.ty;
    if (c.x !== Op.Mul) {
      const [a, b] = c.x === Op.Add && !c.b.isConst && !isNumber(c.b) && this.suitsSecond(c.a, true) ? [c.b, c.a] : [c.a, c.b];
      this.sum(c.x === Op.Sub, ty, c.c === c ? 0 : this.result(c.c), a, b, SETS_FLAGS).fl = Mf.SetsFlags;
      if ((c.y & 3) === 0) return When.Vs;
      return (c.x === Op.Add ? When.Hs : When.Lo) ^ ((c.y & Carry.Set) !== 0 ? 0 : 1);
    }
    const [low, a, b] = [c.c === c ? this.newValue(ty) : this.result(c.c), this.value(c.a), this.value(c.b)];
    if (ty === Ty.I32) {
      this.emit(this.m.use(this.m.use(this.m.def(new M(Form.Bytes, Several.Product, 4), low), a), b)).fl = Mf.SetsFlags;
      return When.Ne;
    }
    const high = this.newValue(ty);
    this.word(MULH, high, a, b);
    this.word(MADD | wide(ty), low, a, b, 0);
    this.word(SUB_REG | wide(ty) | SETS_FLAGS | (2 << 22) | (63 << 10), 0, high, low).fl = Mf.SetsFlags;
    return When.Ne;
  }

  isChain(c: Ins): boolean {
    return lengthOf(c) > 1 && [c.a, c.b].some(v => this.isPart(v));
  }

  private asks(c: Ins): boolean {
    return asksChain(c) && this.isPart(c.a) && this.isChain(c.a);
  }

  private chain(c: Ins): int {
    const suits = (v: Ins): boolean => v.op === Op.Cmp && (!this.isPart(v) || canFollow(v));
    const [first, then] = suits(c.b) || (c.b.op === Op.Cmp && !suits(c.a)) ? [c.a, c.b] : [c.b, c.a];
    const sofar = this.isPart(first) ? this.flags(first) : this.isSet(first);
    const [a, b] = this.isPart(then) ? [then.a, then.b] : [then, this.fn.int(0)];
    const cc = a === then ? Cc.Ne : then.x;
    const when = a.isInt ? A64_CC[cc] : whenOfNumbers(cc);
    const otherwise = c.op === Op.And ? (sofar << 12) | HOLDS[when ^ 1] : ((sofar ^ 1) << 12) | HOLDS[when];
    const isShort = b.isConst && b.imm > -32n && b.imm < 32n;
    const code = !a.isInt ? FCCMP | double(a.ty) : !isShort ? CCMP : (b.imm < 0n ? CCMP ^ (1 << 30) : CCMP) | (1 << 11) | (Math.abs(int(b.imm)) << 16);
    this.word(code | wide(a.ty) | otherwise, -1, a.isInt ? this.orZero(a) : this.value(a), isShort ? -1 : this.value(b)).fl = Mf.SetsFlags | Mf.ReadsFlags;
    return when;
  }

  private isSet(c: Ins): int {
    this.sum(true, c.ty, 0, c, this.fn.const(c.ty, 0n), SETS_FLAGS).fl = Mf.SetsFlags;
    return When.Ne;
  }

  /** Sets the flags, and returns what in them tells that the value is not zero. */
  flags(c: Ins): int {
    if (this.isChain(c)) return this.chain(c);
    if (this.asks(c)) return this.chain(c.a) ^ c.x ^ 1;
    if (c.op === Op.Cmp) return c.a.isInt ? this.integers(c) : this.numbers(c.a, c.b, c.x);
    return c.op === Op.Overflows ? this.overflow(c) : this.isSet(c);
  }

  private jumpOn(test: Test, code: int, v: Ins): void {
    const it = this.m.use(new M(Form.Branch, test, 0), this.value(v));
    it.x = code | 0;
    // There is nothing ahead of it that it belongs to.
    this.emit(it).fl = Mf.SetsFlags;
  }

  private jumpOnBit(v: Ins, bit: int, isSet: boolean): void {
    this.jumpOn(Test.Bit, TBZ | (isSet ? IF_NOT_ZERO : 0) | ((bit >> 5) << 31) | ((bit & 31) << 19), v);
  }

  branch(c: Ins): void {
    if (c.op !== Op.Cmp && c.op !== Op.Overflows && !this.isChain(c)) return this.jumpOn(Test.Zero, CBZ | IF_NOT_ZERO | wide(c.ty), c);
    const [a, isInt] = [c.a, c.op === Op.Cmp && c.a.isInt && !this.asks(c)];
    if (isInt && c.x <= Cc.Ne && c.b.is(0n)) {
      const isOne = a.op === Op.And && a.b.isConst && isPowerOfTwo(unsigned(a.ty, a.b.imm));
      if (isOne && (a.uses === 1 || a.a.uses > 1) && !this.m.isStencil) {
        const [bit, x] = [ctz64(unsigned(a.ty, a.b.imm)), a.a];
        const further = x.op === Op.Shr && x.b.isConst && (x.uses === 1 || x.a.uses > 1) ? bit + int(x.b.imm & 63n) : 64;
        return further < bitsIn(x.ty) ? this.jumpOnBit(x.a, further, c.x === Cc.Ne) : this.jumpOnBit(x, bit, c.x === Cc.Ne);
      }
      if (a.op !== Op.And || a.uses > 1) return this.jumpOn(Test.Zero, CBZ | (c.x === Cc.Ne ? IF_NOT_ZERO : 0) | wide(a.ty), a);
    }
    // A stencil cannot know that so short a jump will do.
    if (isInt && !this.m.isStencil && (c.b.is(0n) ? c.x === Cc.Lt || c.x === Cc.Ge : c.b.is(-1n) && (c.x === Cc.Le || c.x === Cc.Gt)))
      return this.jumpOnBit(a, bitsIn(a.ty) - 1, c.x === Cc.Lt || c.x === Cc.Le);
    const when = this.flags(c);
    const it = this.emit(new M(Form.Branch, Test.Flags, 0));
    it.x = when;
    it.fl = Mf.ReadsFlags;
  }

  /** `yes` if it holds, or else what the instruction makes of `no`. */
  pick(code: int, when: int, d: i32, yes: i32, no: i32): void {
    this.word(code | (when << 12), d, yes, no).fl = Mf.ReadsFlags;
  }

  setCc(i: Ins): void {
    this.pick(CSINC, this.flags(i) ^ 1, this.result(i), 0, 0);
  }

  /** The instruction that makes `v` out of what is returned, in `how`. */
  private madeOf(v: Ins, other: Ins): Ins {
    this.how = CSEL;
    if (v.isConst) {
      const from = v.is(1n) || v.is(-1n) ? this.fn.const(v.ty, 0n) : other;
      if (!from.isConst || v.is(0n) || (wrapI64(v.imm - 1n) !== from.imm && v.imm !== ~from.imm)) return v;
      this.how = v.imm === ~from.imm ? CSINV : CSINC;
      return from;
    }
    if (!this.isPart(v)) return v;
    this.how = v.op === Op.Add && v.b.is(1n) ? CSINC : v.op === Op.Not ? CSINV : v.op === Op.Neg ? CSNEG : CSEL;
    return this.how === CSEL ? v : v.a;
  }

  choose(i: Ins): void {
    const when = this.flags(i.a);
    if (!i.isInt) return this.pick(FCSEL | double(i.ty), when, this.result(i), this.value(i.b), this.value(i.c));
    let [yes, no, flips] = [i.b, this.madeOf(i.c, i.b), 0];
    if (this.how === CSEL) [yes, no, flips] = [i.c, this.madeOf(i.b, i.c), 1];
    const code = this.how | wide(i.ty);
    this.pick(code, when ^ flips, this.result(i), this.orZero(yes), this.orZero(no));
  }
}

