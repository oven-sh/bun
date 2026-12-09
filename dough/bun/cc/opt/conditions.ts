// Comparisons, and what goes by the flags.
import { ctz64, i64, wrapI64 } from "dough";
import { fitsNumber, lowWord } from "./address.ts";
import { Carry } from "./carries.ts";
import { isNumber, isNumberAndMore } from "./holes.ts";
import { Masks } from "./masks.ts";
import { isPowerOfTwo } from "./fold.ts";
import { Cc, fits32, Fl, Ins, Op, sizeOf, Ty } from "./ir.ts";
import { highestOf, SWAPPED, unsigned } from "./known.ts";
import { Shape } from "./lanes.ts";
import { Code, Form, How, M, Mf } from "./machine.ts";

const CONDITIONS = [4, 5, 12, 13, 14, 15, 2, 3, 6, 7];
/** Beside the number of a condition. */
export const enum Holds {
  OrParity = 16,
  /** If it does not. */
  Unless = 32,
}

/** A load that has to happen once, and can as well happen when the branch does. */
function readLast(c: Ins, branch: Ins): Ins | null {
  let i = branch.prev;
  while (i !== null && i.isIdle) i = i.prev;
  return i !== null && i.op === Op.Load && (i.fl & Fl.Writes) === 0 && i.uses === 1 && (c.a === i || c.b === i) ? i : null;
}

/** Of 16 bits, and written in 8. */
const isShort = (n: i64): boolean => (n >= 0n && n <= 127n) || (n >= 0xff80n && n <= 0xffffn);

export class Conditions extends Masks {
  /** Two operands, of which the first is also the result unless there is VEX. */
  binary(code: u16, size: int, result: i32, a: Ins, b: Ins, user: Ins, fl: u16, mt: Ty = a.ty): M {
    if ((fl & Mf.Commutes) !== 0 && (this.isFoldableLoad(a, user) || a.floats) && !this.isFoldableLoad(b, user)) [a, b] = [b, a];
    const isGiven = (v: Ins): boolean => this.sameAs(v).op === Op.Param && (this.sameAs(v).fl & (Fl.Stays | Fl.Fixed)) === 0;
    if ((fl & Mf.Commutes) !== 0 && this.fn.isStencil && isGiven(b) && this.sameAs(a).op === Op.Load) [a, b] = [b, a];
    const it = new M(Form.RegRm, code, size);
    const isFree = (code & Code.Sse) !== 0 && this.isVex;
    this.m.use(this.m.def(it, result, isFree ? 0 : How.Tied | 1), isFree ? this.value(a) : this.overwritten(a));
    this.rm(it, b, user, mt);
    it.fl = it.base === 0 ? fl : fl & ~Mf.Commutes;
    it.regAt = 0;
    if (isFree) it.thirdAt = 1;
    return this.emit(it);
  }

  withNumber(code: u16, digit: int, size: int, result: i32, a: i32, imm: i64, fl: u16): M {
    const it = new M(Form.RmImm, code, size);
    this.m.use(this.m.def(it, result, How.Tied | 1), a);
    it.baseAt = 0;
    it.x = digit;
    it.imm = imm;
    it.fl = fl;
    return this.emit(it);
  }

  private test(a: Ins, b: Ins, user: Ins): void {
    const it = new M(Form.RegRm, 0x85, sizeOf(a.ty));
    it.fl = Mf.SetsFlags;
    if (this.isFoldableLoad(a, user) && a !== b) [a, b] = [b, a];
    it.regAt = this.m.operand(it, this.value(a), 0);
    if (a === b) it.baseAt = 0;
    else this.rm(it, b, user, a.ty);
    this.emit(it);
  }

  private testNumber(a: Ins, mask: u64, user: Ins): void {
    const it = new M(Form.RmImm, 0xf7, mask <= 0xffn ? 1 : mask <= 0xffffffffn ? 4 : 8);
    it.fl = Mf.SetsFlags;
    it.imm = mask <= 0xffffffffn ? lowWord(i64(mask)) : wrapI64(mask);
    if (!this.isFoldableLoad(a, user) || (a.x < Ty.I32 && mask > (a.x <= Ty.U8 ? 0xffn : 0xffffn)))
      it.baseAt = this.m.operand(it, this.value(a), How.OrMemory);
    else {
      this.addressOf(it, a);
      const byte = ctz64(mask) >> 3;
      if (mask >> BigInt(byte * 8) <= 0xffn && byte < sizeOf(a.x)) {
        it.size = 1;
        it.disp += byte;
        it.imm = i64(mask >> BigInt(byte * 8));
      } else it.size = Math.min(it.size, sizeOf(a.x));
    }
    this.emit(it);
  }

  private testHole(a: Ins, mask: Ins, user: Ins): void {
    const it = new M(Form.RmImm, 0xf7, sizeOf(a.ty));
    it.fl = Mf.SetsFlags;
    it.inImm = mask.x;
    this.emit(this.rm(it, a, user, a.ty));
  }

  private testBit(a: Ins, which: Ins): void {
    const it = new M(which.isConst ? Form.RmImm : Form.RegRm, Code.X0f | (which.isConst ? 0xba : 0xa3), sizeOf(a.ty));
    it.fl = Mf.SetsFlags | (which.isConst ? Mf.Imm8 : 0);
    it.baseAt = this.m.operand(it, this.value(a), 0);
    if (!which.isConst) it.regAt = this.m.operand(it, this.value(which), 0);
    it.x = 4;
    it.imm = which.imm;
    this.emit(it);
  }

  /** Whether the bits that both have are zero. */
  private bits(and: Ins, cc: Cc, user: Ins): int {
    const [x, y] = [and.a, and.b];
    if (y.is(1n) && x.op === Op.Shr && !x.b.isConst && x.uses === 1) this.testBit(x.a, x.b);
    else if (y.op === Op.Shl && y.a.is(1n) && y.uses === 1) this.testBit(x, y.b);
    else if (x.op === Op.Shl && x.a.is(1n) && x.uses === 1) this.testBit(y, x.b);
    else if (y.isConst && !fits32(y.imm) && unsigned(y.ty, y.imm) > 0xffffffffn && isPowerOfTwo(unsigned(y.ty, y.imm)))
      this.testBit(x, this.fn.int(ctz64(unsigned(y.ty, y.imm))));
    else {
      const by = and.uses === 1 ? user : this.fn.undef(Ty.Void);
      if (y.isConst && (fits32(y.imm) || unsigned(y.ty, y.imm) <= 0xffffffffn)) this.testNumber(x, unsigned(y.ty, y.imm), by);
      else if (isNumber(y)) this.testHole(x, y, by);
      else this.test(x, y, by);
      return CONDITIONS[cc];
    }
    return cc === Cc.Eq ? 3 : 2;
  }

  private savesCopy(and: Ins, number: Ins): boolean {
    if (and.op !== Op.And || and.uses > 1 || and.block !== this.block || !fitsNumber(and.b) || !fitsNumber(number)) return false;
    const isCut = and.b.is(0xffn) || and.b.is(0xffffn);
    return !isCut && (number.imm & ~and.b.imm) === 0n && fits32(-number.imm) && (and.a.uses > 1 || (and.a.fl & Fl.Stays) !== 0);
  }

  /** `(x & mask) == number` if `x - number` has none of these bits. */
  private restAgrees(and: Ins, number: Ins, cc: Cc): int {
    const [rest, mask] = [this.newValue(and.ty), unsigned(and.ty, and.b.imm)];
    const less = this.m.use(this.m.def(new M(Form.AddImm, 0, sizeOf(and.ty)), rest), this.value(and.a));
    less.imm = -number.imm;
    this.emit(less).fl = Mf.SetsFlags;
    const test = new M(Form.RmImm, 0xf7, mask <= 0xffn ? 1 : mask <= 0xffffffffn ? 4 : 8);
    test.imm = mask <= 0xffffffffn ? lowWord(i64(mask)) : wrapI64(mask);
    test.baseAt = this.m.operand(test, rest, 0);
    this.emit(test).fl = Mf.SetsFlags;
    return CONDITIONS[cc];
  }

  update(store: Ins, uses: int): boolean {
    return false;
  }

  /** What is loaded can be taken from memory in its own size, as `other` is no larger. */
  private isAsNarrow(load: Ins, other: Ins, user: Ins): boolean {
    if (!this.isFoldableLoad(load, user) || (load.x !== Ty.U8 && load.x !== Ty.U16)) return false;
    return highestOf(other) <= (load.x === Ty.U8 ? 255n : 65535n);
  }

  integers(c: Ins, user: Ins, how: Cc = c.x, by: Ins = c.uses === 1 ? user : this.fn.undef(Ty.Void)): int {
    let [a, b, cc] = [c.a, c.b, how];
    if (by.op === Op.Branch) this.done = readLast(c, by);
    if (b.is(0n) && cc <= Cc.Ne && a.uses === 1 && this.isMask(a)) {
      this.testMask(a, by);
      return CONDITIONS[cc];
    }
    if (b.isConst && cc <= Cc.Ne && a.op === Op.Lanes && (a.y & Shape.Overlaps) !== 0 && a.block === this.block && b.imm >> 1n === 0n) {
      this.overlap(a, by);
      return CONDITIONS[b.imm === 0n ? cc : cc ^ 1];
    }
    if (b.is(0n) && cc <= Cc.Ne && a.op === Op.And && (a.uses === 1 || (a.b.isConst && a.block !== user.block)))
      return this.bits(a, cc, by);
    if (cc <= Cc.Ne && this.savesCopy(a, b)) return this.restAgrees(a, b, cc);
    if (cc <= Cc.Ne && a.ty === Ty.I64 && b.is(-0x8000000000000000n) && (this.block.depth === 0 || this.block.isCold)) {
      // Nothing else overflows if one is taken from it. The jump does not fuse with that.
      const it = new M(Form.RmImm, 0x81, 8);
      it.x = 7;
      it.imm = 1n;
      it.fl = Mf.SetsFlags;
      this.emit(this.rm(it, a, by, a.ty));
      return cc;
    }
    if (b.is(-1n) && cc === Cc.Gt) [b, cc] = [this.fn.const(a.ty, 0n), Cc.Ge];
    else if (b.is(1n) && cc === Cc.Lt) [b, cc] = [this.fn.const(a.ty, 0n), Cc.Le];
    else if (b.isConst && !fits32(b.imm) && (cc === Cc.A || cc === Cc.Gt) && (b.imm & 1n) === 1n)
      [b, cc] = [this.fn.const(a.ty, wrapI64(b.imm + 1n)), cc - 2];
    else if (b.isConst && !fits32(b.imm) && (cc === Cc.B || cc === Cc.Lt) && fits32(b.imm - 1n))
      [b, cc] = [this.fn.const(a.ty, b.imm - 1n), cc + 2];
    // What looks at both carry and zero takes longer, unless it is a jump.
    const isSlow = (how: Cc): boolean => (how === Cc.A || how === Cc.Be) && user.op !== Op.Branch;
    if (isSlow(cc) && fitsNumber(b) && b.imm !== -1n && b.imm !== 0x7fffffffn)
      [b, cc] = [this.fn.const(a.ty, b.imm + 1n), cc === Cc.A ? Cc.Ae : Cc.B];
    const isInMemory = this.isFoldableLoad(a, by);
    if (isNumber(b) || isNumberAndMore(b)) {
      const it = new M(Form.RmImm, 0x81, sizeOf(a.ty));
      it.x = 7;
      it.inImm = isNumberAndMore(b) ? b.a.x : b.x;
      if (isNumberAndMore(b)) it.imm = b.b.imm;
      it.fl = Mf.SetsFlags;
      this.emit(this.rm(it, a, by, a.ty));
      return CONDITIONS[cc];
    }
    if (b.is(0n) && !isInMemory) {
      const store = user.op === Op.Branch && by === user && user.prev === c ? c.prev : null;
      const isUpdated = store?.op === Op.Store && store.b === a && sizeOf(store.x) === sizeOf(a.ty) && store.a !== a;
      if (isUpdated && (cc <= Cc.Ne || cc === Cc.Lt || cc === Cc.Ge) && this.update(store!, 2)) {
        this.done = store;
        return cc === Cc.Lt ? 8 : cc === Cc.Ge ? 9 : CONDITIONS[cc];
      }
      this.test(a, a, by);
      return cc === Cc.Lt ? 8 : cc === Cc.Ge ? 9 : CONDITIONS[cc];
    }
    if (fitsNumber(b)) {
      const it = new M(Form.RmImm, 0x81, sizeOf(a.ty));
      const isSigned = a.x === Ty.I8 || a.x === Ty.I16;
      const most = i64(a.x <= Ty.U8 ? 255 : 65535) >> (isSigned ? 1n : 0n);
      it.x = 7;
      it.imm = b.imm;
      it.fl = Mf.SetsFlags;
      if (isInMemory && a.x < Ty.I32 && b.imm <= most && b.imm >= (isSigned ? ~most : i64(0))) {
        it.size = sizeOf(a.x);
        if (!isSigned && cc >= Cc.Lt && cc <= Cc.Gt) cc += 4;
        if (!isSigned && b.imm > most >> 1n) it.imm = b.imm - most - 1n;
        this.emit(this.addressOf(it, a));
      } else if (
        a.op === Op.And &&
        a.b.is(255n) &&
        a.block === this.block &&
        (a.a.uses > 1 || a.uses === 1) &&
        b.imm >= 0n &&
        b.imm <= 255n
      ) {
        it.size = 1;
        if (cc >= Cc.Lt && cc <= Cc.Gt) cc += 4;
        if (b.imm > 127n) it.imm = b.imm - 256n;
        it.baseAt = this.m.operand(it, this.value(a.a), How.OrMemory);
        this.emit(it);
      } else if (a.op === Op.And && a.b.is(65535n) && a.block === this.block && a.uses === 1 && cc <= Cc.Ne && isShort(b.imm)) {
        it.size = 2;
        if (b.imm > 127n) it.imm = b.imm - 65536n;
        it.baseAt = this.m.operand(it, this.value(a.a), How.OrMemory);
        this.emit(it);
      } else this.emit(this.rm(it, a, by, a.ty));
      return CONDITIONS[cc];
    }
    if ((isInMemory && a.x >= Ty.I32) || b.op === Op.StackPointer || this.isAsNarrow(a, b, by)) [a, b, cc] = [b, a, SWAPPED[cc]];
    const mt = this.isAsNarrow(b, a, by) ? b.x : a.ty;
    if (mt !== a.ty && cc >= Cc.Lt && cc <= Cc.Gt) cc += 4;
    const it = new M(Form.RegRm, 0x3b, sizeOf(mt));
    it.regAt = a.op === Op.StackPointer ? this.stackPointer(it) : this.m.operand(it, this.value(a), 0);
    it.x = 7;
    this.rm(it, b, by, mt);
    it.fl = Mf.SetsFlags | (it.base === 0 && a.op !== Op.StackPointer ? Mf.Commutes : 0) | (isSlow(cc) ? Mf.Swapped : 0);
    this.emit(it);
    return CONDITIONS[isSlow(cc) ? SWAPPED[cc] : cc];
  }

  private numbers(c: Ins, user: Ins): int {
    const cc = c.x & 15;
    const swaps = cc === Cc.Lt || cc === Cc.Le;
    const it = new M(Form.RegRm, Code.Sse | Code.X0f | 0x2e | (c.a.ty === Ty.F64 ? Code.P66 : 0), sizeOf(c.a.ty));
    it.regAt = this.m.operand(it, this.value(swaps ? c.b : c.a), 0);
    it.fl = Mf.SetsFlags;
    this.emit(this.rm(it, swaps ? c.a : c.b, c.uses === 1 ? user : this.fn.undef(Ty.Void), c.a.ty));
    if (cc >= Cc.Alike || (cc <= Cc.Ne && (c.fl & Fl.Fits) !== 0)) return 4 + (cc & 1);
    if (cc <= Cc.Ne) return 5 | Holds.OrParity | (cc === Cc.Eq ? Holds.Unless : 0);
    return (cc >= Cc.Unord ? cc : cc === Cc.Lt || cc === Cc.Gt ? 7 : 3) ^ (c.x >= Cc.Neg ? 1 : 0);
  }

  private overflow(c: Ins, user: Ins): int {
    const result = c.c === c ? this.newValue(c.a.ty) : this.result(c.c);
    const size = sizeOf(c.a.ty);
    if (c.x === Op.Mul) this.multiply(result, c.a, c.b, user);
    else if (c.x === Op.Add && fitsNumber(c.b)) this.withNumber(0x81, 0, size, result, this.value(c.a), c.b.imm, Mf.SetsFlags);
    else if (isNumber(c.b)) this.withNumber(0x81, c.x === Op.Add ? 0 : 5, size, result, this.value(c.a), 0n, Mf.SetsFlags).inImm = c.b.x;
    else this.binary(c.x === Op.Add ? 0x03 : 0x2b, size, result, c.a, c.b, user, Mf.SetsFlags | (c.x === Op.Add ? Mf.Commutes : 0));
    return (c.y & Carry.Set) !== 0 ? 2 : (c.y & Carry.Clear) !== 0 ? 3 : 0;
  }

  multiply(result: i32, a: Ins, b: Ins, user: Ins): void {
    if (!fitsNumber(b) && !isNumber(b))
      return void this.binary(Code.X0f | 0xaf, sizeOf(a.ty), result, a, b, user, Mf.SetsFlags | Mf.Commutes);
    const it = this.m.def(new M(Form.RegRm, 0x69, sizeOf(a.ty)), result);
    if (isNumber(b)) it.inImm = b.x;
    it.regAt = 0;
    it.imm = b.imm;
    it.fl = Mf.SetsFlags;
    this.emit(this.rm(it, a, user, a.ty));
  }

  /** Sets the flags, and returns what in them tells that the value is not zero. */
  flags(c: Ins, user: Ins): int {
    if (c.op === Op.Cmp) return c.a.isInt ? this.integers(c, user) : this.numbers(c, user);
    if (c.op === Op.Overflows) return this.overflow(c, c.uses === 1 ? user : this.fn.undef(Ty.Void));
    if (c.op === Op.Lanes && (c.y & Shape.Overlaps) !== 0 && c.block === this.block) this.overlap(c, user);
    else this.test(c, c, user);
    return 5;
  }

  setCc(i: Ins): void {
    if (i.op === Op.Cmp && i.x === Cc.Eq && i.b.is(0n) && i.a.op !== Op.And && i.a.isInt && (i.a.known?.highU ?? 2n) <= 1n)
      return void this.withNumber(0x81, 6, 4, this.result(i), this.value(i.a), 1n, Mf.SetsFlags | Mf.Tests);
    const cc = this.flags(i, i);
    const it = this.m.def(new M(Form.SetCc, 0, 4), this.result(i));
    if (cc >= Holds.OrParity) this.m.def(it, this.newValue(Ty.I32));
    it.x = cc;
    it.fl = cc >= Holds.OrParity ? Mf.ReadsFlags | Mf.SetsFlags : Mf.ReadsFlags;
    this.emit(it);
  }

  /** `at`: where it is done */
  choose(i: Ins, given: int = -1, at: Ins = i): void {
    const needed = [i.b, i.c].filter(v => this.isNeeded[v.id] === 1);
    const cc = given < 0 ? this.flags(i.a, i) : given;
    const [moved, kept] = cc >= Holds.Unless ? [i.c, i.b] : [i.b, i.c];
    const isShort = moved.x === Ty.U16 && this.isAsNarrow(moved, kept, at) && (i.ty === Ty.I64 || this.clears(kept));
    const mt = isShort ? Ty.U16 : i.ty;
    const livesOn = moved.floats || (moved.uses > 1 && needed.includes(moved)) || moved.block.depth < this.block.depth;
    const first = livesOn ? this.overwritten(kept) : this.value(kept);
    const it = this.m.use(this.m.def(new M(Form.Cmov, 0, sizeOf(mt)), this.result(i), How.Tied | 1), first);
    it.regAt = 0;
    it.x = cc & ~Holds.Unless;
    this.rm(it, moved, at, mt, cc >= Holds.OrParity ? How.Apart : 0);
    it.fl = Mf.ReadsFlags | (it.base === 0 && cc < Holds.OrParity ? Mf.Commutes : 0);
    this.emit(it);
  }
}
