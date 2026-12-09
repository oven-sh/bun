// Instructions that compute, and those that change memory.
import { clz64, ctz64, i64, int, u64, wrapI64, wrapU64 } from "dough";
import { at5 } from "../../../rust/lists.ts";
import { A64_LOADS, A64_STORES, ADD_REG, AND_REG, CLZ_REG, CSINC, EOR_REG, EXTR, FMOV, FMOV_FROM_GPR, FMOV_TO_GPR } from "../../all.ts";
import { INVERTS, LDAR, LOADS_TO_64_BITS, LSLV, MADD, ORR_REG, RBIT, SBFM, SDIV_REG, SMADDL, STLR, STP_X } from "../../all.ts";
import { SUB_REG, SUBTRACTS_PRODUCT, UBFM, UDIV_REG, UMADDL, bitmask } from "../../all.ts";
import { carryIn } from "../carries.ts";
import { isPowerOfTwo } from "../fold.ts";
import { isNumber, NARROWS } from "../holes.ts";
import { Cc, fits32, Fl, Ins, Op, sizeOf, Ty, unsignedOf } from "../ir.ts";
import { unsigned } from "../known.ts";
import { Base, Form, How, M, Mf } from "../machine.ts";
import { Feature } from "../world.ts";
import { acquires, releases } from "./address.ts";
import { Conditions } from "./conditions.ts";
import { codeOf, exponentOf } from "./neon.ts";
import { Access, ADC, BFM, bitfield, bitsIn, double, Extend, FCSEL, logOf, MULH, Piece, SBC, Several, twelveBits, When, wide } from "./words.ts";

const byConst = (v: Ins, op: Op): boolean => v.op === op && v.b.isConst;
const countIn = (v: Ins): int => int(v.b.imm & i64(bitsIn(v.ty) - 1));
/** How many of the lowest bits are set, if no others are, or else zero. */
const onesIn = (u: u64): int => (isPowerOfTwo(wrapU64(u + 1n)) ? 64 - clz64(u) : 0);

/** To even, up, down, to zero, away from zero */
const ROUNDINGS = [0x1e244000, 0x1e24c000, 0x1e254000, 0x1e25c000, 0x1e264000];
const ROUNDING_TO_INTEGERS = [0x1e200000, 0x1e280000, 0x1e300000, 0x1e380000, 0x1e240000];

export class Arithmetic extends Conditions {
  /** Loads that extend the sign for what uses them, and their instructions */
  private readonly widened = new Map<Ins, int>();

  /** The instruction, and what it multiplies in `a` and `b` of the result. */
  private factors(v: Ins): [int, Ins, Ins] {
    const isFrom = (x: Ins, op: Op): boolean =>
      x.op === op || (x.isConst && (op === Op.Sext ? fits32(x.imm) : x.imm >= 0n && x.imm <= 0xffffffffn));
    const op = v.a.op;
    if (v.ty !== Ty.I64 || (op !== Op.Sext && op !== Op.Zext) || !isFrom(v.b, op) || (op === Op.Sext && this.extensionIn(v.a) < 0))
      return [MADD | wide(v.ty), v.a, v.b];
    if (v.b.op === Op.Sext && this.extensionIn(v.b) < 0) return [MADD | wide(v.ty), v.a, v.b];
    return [op === Op.Sext ? SMADDL : UMADDL, v.a.a, v.b.isConst ? this.fn.const(Ty.I32, v.b.imm) : v.b.a];
  }

  private isProduct(v: Ins): boolean {
    return v.op === Op.Mul && this.isPart(v) && v.block.loop === this.block.loop && !(v.b.isConst && isPowerOfTwo(unsigned(v.ty, wrapI64(v.b.imm - 1n))));
  }

  private plusProduct(i: Ins, a: Ins, product: Ins): void {
    const [code, x, y] = this.factors(product);
    this.word(code | (i.op === Op.Sub ? SUBTRACTS_PRODUCT : 0), this.result(i), this.value(x), this.value(y), this.orZero(a));
  }

  /** The carry of a difference says that nothing has been borrowed. */
  private withCarry(i: Ins, rest: Ins, c: Ins): void {
    const test = c.op === Op.Cmp && c.x === Cc.A && !c.b.isConst ? this.fn.compare(Cc.B, c.b, c.a) : c;
    const isWhole = rest.op === i.op && rest.uses === 1 && rest.block === i.block && rest.next !== null;
    const [when, w, d] = [this.flags(test), wide(i.ty), this.result(i)];
    const isCarried = when === (i.op === Op.Add ? When.Hs : When.Lo);
    if (i.op === Op.Add && !isCarried) {
      const sum = isWhole ? this.m.value[this.sum(false, i.ty, this.newValue(i.ty), rest.a, rest.b, 0).at] : this.orZero(rest);
      return this.pick(CSINC | w, when ^ 1, d, sum, sum);
    }
    const [a, b] = [this.orZero(isWhole ? rest.a : rest), isWhole ? this.orZero(rest.b) : 0];
    if (isCarried) return void (this.word((i.op === Op.Add ? ADC : SBC) | w, d, a, b).fl = Mf.ReadsFlags);
    const more = this.newValue(i.ty);
    this.pick(CSINC | w, when ^ 1, more, b, b);
    this.word(SUB_REG | w, d, a, more);
  }

  private testIn(v: Ins): Ins | null {
    const c = v.op === Op.Zext && v.uses === 1 ? v.a : v;
    return carryIn(v) ?? (c.op === Op.Cmp && c.uses === 1 && c.block === this.block && this.sameAs(c) === c ? c : null);
  }

  add(i: Ins): void {
    const [a, b] = [i.a, i.b];
    const [first, second] = [carryIn(b) === null ? this.testIn(a) : null, carryIn(a) === null || carryIn(b) !== null ? this.testIn(b) : null];
    if (second !== null) return this.withCarry(i, a, second);
    if (first !== null) return this.withCarry(i, b, first);
    if (b.isConst && b.imm > -0x1000000n && b.imm < 0x1000000n && twelveBits(b.imm) < 0 && twelveBits(-b.imm) < 0 && this.block.depth === 0)
      return void (this.emit(this.m.use(this.m.def(new M(Form.AddImm, 0, sizeOf(i.ty)), this.result(i)), this.value(a))).imm = b.imm);
    if (this.isProduct(b)) return this.plusProduct(i, a, b);
    if (this.isProduct(a) && !b.isConst) return this.plusProduct(i, b, a);
    const isShort = isNumber(b) || b.isConst && twelveBits(b.imm < 0n ? wrapI64(-b.imm) : b.imm) >= 0;
    const swaps = !isShort && this.suitsSecond(a, true) && !this.suitsSecond(b, true);
    this.sum(false, i.ty, this.result(i), swaps ? b : a, swaps ? a : b, 0);
  }

  subtract(i: Ins): void {
    const carry = carryIn(i.b);
    if (carry !== null) return this.withCarry(i, i.a, carry);
    if (this.isProduct(i.b)) return this.plusProduct(i, i.a, i.b);
    this.sum(true, i.ty, this.result(i), i.a, i.b, 0);
  }

  product(i: Ins): void {
    const [u, w] = [unsigned(i.ty, i.b.imm), wide(i.ty)];
    if (i.b.isConst && i.b.imm > 2n && isPowerOfTwo(u - 1n))
      return void this.word(ADD_REG | w | (ctz64(u - 1n) << 10), this.result(i), this.value(i.a), this.value(i.a));
    if (i.b.isConst && i.b.imm > 2n && isPowerOfTwo(u + 1n)) {
      const moved = this.newValue(i.ty);
      this.bits(UBFM, i.ty, moved, i.a, -ctz64(u + 1n), bitsIn(i.ty) - ctz64(u + 1n));
      return void this.word(SUB_REG | w, this.result(i), moved, this.value(i.a));
    }
    const [code, x, y] = this.factors(i);
    this.word(code, this.result(i), this.value(x), this.value(y), 0);
  }

  highHalf(i: Ins): void {
    this.word(MULH | (i.op === Op.UMulHi ? 1 << 23 : 0), this.result(i), this.value(i.a), this.value(i.b));
  }

  divide(i: Ins): void {
    const [a, b, isWhole] = [this.value(i.a), this.value(i.b), i.op <= Op.UDiv];
    const quotient = isWhole ? this.result(i) : this.newValue(i.ty);
    this.word((i.op === Op.Div || i.op === Op.Mod ? SDIV_REG : UDIV_REG) | wide(i.ty), quotient, a, b);
    if (!isWhole) this.word(MADD | SUBTRACTS_PRODUCT | wide(i.ty), this.result(i), quotient, b, a);
  }

  /** So many bits from `first` on come to lie lowest or, if that is negative, the lowest come to lie so far up. */
  private bits(code: int, ty: Ty, d: i32, a: Ins, first: int, count: int): M {
    return this.word(bitfield(code, ty, first & (bitsIn(ty) - 1), Math.max(first, 0) + count - 1), d, this.value(a));
  }

  /** How many of the lowest bits it keeps of its operand, negative if it extends their sign, or zero. */
  private kept(v: Ins): int {
    if (byConst(v, Op.And)) return onesIn(unsigned(v.ty, v.b.imm));
    if (v.op === Op.Ext) return sizeOf(v.x) * ((v.x & 1) === 0 ? -8 : 8);
    return v.op === Op.Zext ? 32 : v.op === Op.Sext && this.extensionIn(v) >= 0 ? -32 : 0;
  }

  /** The lowest bits, also of what has been shifted down. */
  private lowest(i: Ins, a: Ins, count: int, isSigned: boolean): void {
    const inner = a.op === Op.Trunc && this.isPart(a) ? a.a : a;
    const isShifted = (byConst(inner, Op.Shr) || byConst(inner, Op.Sar)) && this.isPart(inner) && countIn(inner) + count <= bitsIn(inner.ty);
    const ty = isShifted ? inner.ty : i.ty;
    if (isShifted && !(isSigned && ty !== i.ty)) this.bits(isSigned ? SBFM : UBFM, ty, this.result(i), inner.a, countIn(inner), count);
    else if (count === 32 && !isSigned) this.word(ORR_REG, this.result(i), 0, this.value(a));
    else this.bits(isSigned ? SBFM : UBFM, i.ty, this.result(i), a, 0, count);
  }

  /** The end of one word and the beginning of another. */
  joinsWords(i: Ins): boolean {
    const [low, high] = i.a.op === Op.Shr ? [i.a, i.b] : [i.b, i.a];
    if (!byConst(low, Op.Shr) || !byConst(high, Op.Shl) || !this.isPart(low) || !this.isPart(high)) return false;
    if (countIn(low) + countIn(high) !== bitsIn(i.ty)) return false;
    this.word(EXTR | wide(i.ty) | (wide(i.ty) >>> 9) | (countIn(low) << 10), this.result(i), this.value(high.a), this.value(low.a));
    return true;
  }

  /** Some bits of `hole.a` make way for `part`. */
  private inserts(i: Ins, hole: Ins, part: Ins): boolean {
    if (!byConst(hole, Op.And) || !this.isPart(hole) || !this.isPart(part)) return false;
    const gap = unsigned(i.ty, ~hole.b.imm);
    const at = byConst(part, Op.Shl) ? countIn(part) : 0;
    const inner = at > 0 ? part.a : part;
    const count = at > 0 && !this.isPart(inner) ? 0 : this.kept(inner);
    if (count <= 0 || gap === 0n || ctz64(gap) !== at || onesIn(gap >> u64(at)) !== count) return false;
    const it = this.m.def(new M(Form.RegRm, 0, 8), this.result(i), How.Tied | 1);
    this.m.use(it, this.value(hole.a));
    it.regAt = 0;
    it.baseAt = this.m.operand(it, this.value(inner.a), 0);
    this.emit(it).x = bitfield(BFM, i.ty, -at & (bitsIn(i.ty) - 1), count - 1) | 0;
    return true;
  }

  logic(i: Ins): void {
    const [a, b, u] = [i.a, i.b, unsigned(i.ty, i.b.imm)];
    const code = i.op === Op.And ? AND_REG : i.op === Op.Or ? ORR_REG : EOR_REG;
    if (i.op === Op.And && b.isConst && onesIn(u) > 0) return this.lowest(i, a, onesIn(u), false);
    const narrow = i.op === Op.And && b.isConst && u <= 0xffffffffn ? bitmask(Ty.I32, b.imm) : null;
    if (narrow !== null) return void this.word(0x12000000 | narrow, this.result(i), this.value(a));
    if (i.op === Op.Or && (this.inserts(i, a, b) || this.inserts(i, b, a))) return;
    if (b.op === Op.Not && this.isPart(b)) this.inverting(code, i, a, b.a);
    else if (a.op === Op.Not && this.isPart(a) && !b.isConst) this.inverting(code, i, b, a.a);
    else this.logical(code, this.result(i), a, b);
  }

  private inverting(code: int, i: Ins, a: Ins, b: Ins): void {
    const v = this.second(b, null);
    const how = this.how;
    this.word(code | INVERTS | wide(i.ty) | how, this.result(i), this.orZero(a), this.orZero(v));
  }

  opposite(i: Ins): void {
    const zero = this.fn.const(i.ty, 0n);
    if (i.op === Op.Not) this.inverting(ORR_REG, i, zero, i.a);
    else if (this.isProduct(i.a)) {
      const [code, x, y] = this.factors(i.a);
      this.word(code | SUBTRACTS_PRODUCT, this.result(i), this.value(x), this.value(y), 0);
    } else this.sum(true, i.ty, this.result(i), zero, i.a, 0);
  }

  shiftBy(i: Ins): void {
    const [a, bits, d] = [i.a, bitsIn(i.ty), this.result(i)];
    if (isNumber(i.b) && i.op !== Op.Rol) {
      const code = i.op === Op.Ror ? EXTR | wide(i.ty) | (wide(i.ty) >>> 9) : bitfield(i.op === Op.Sar ? SBFM : UBFM, i.ty, 0, bits - 1);
      const piece = i.op === Op.Shl ? Piece.Up : i.op === Op.Ror ? Piece.Around : Piece.Down;
      return void (this.word(code, d, this.value(a), i.op === Op.Ror ? this.value(a) : -1).inImm = i.b.x + piece * NARROWS);
    }
    if (!i.b.isConst) {
      const isCut = byConst(i.b, Op.And) && (i.b.b.imm & i64(bits - 1)) === i64(bits - 1);
      let by = this.value(isCut ? i.b.a : i.b);
      if (i.op === Op.Rol) by = this.m.value[this.word(SUB_REG, this.newValue(Ty.I32), 0, by).at];
      return void this.word(LSLV | wide(i.ty) | (Math.min(i.op - Op.Shl, 3) << 10), d, this.value(a), by);
    }
    const by = countIn(i);
    if (i.op >= Op.Rol) {
      const code = EXTR | wide(i.ty) | (wide(i.ty) >>> 9) | ((i.op === Op.Rol ? -by & (bits - 1) : by) << 10);
      return void this.word(code, d, this.value(a), this.value(a));
    }
    const kept = this.isPart(a) ? this.kept(a) : 0;
    if (i.op === Op.Shl) {
      if (kept === 0) return void this.bits(UBFM, i.ty, d, a, -by, bits - by);
      return void this.bits(kept < 0 ? SBFM : UBFM, i.ty, d, a.a, -by, Math.min(Math.abs(kept), bits - by));
    }
    const code = i.op === Op.Sar ? SBFM : UBFM;
    if (byConst(a, Op.Shl) && this.isPart(a)) return void this.bits(code, i.ty, d, a.a, by - countIn(a), bits - Math.max(by, countIn(a)));
    if (kept > by && kept < bits) return void this.bits(UBFM, i.ty, d, a.a, by, kept - by);
    if (-kept > by && i.op === Op.Sar) return void this.bits(SBFM, i.ty, d, a.a, by, -kept - by);
    this.bits(code, i.ty, d, a, by, bits - by);
  }

  count(i: Ins): void {
    const [w, a, d] = [wide(i.a.ty), this.value(i.a), this.result(i)];
    if (i.op === Op.Clz || i.op === Op.ClzOrAll) return void this.word(CLZ_REG | w, d, a);
    if (i.op !== Op.Popcnt) {
      const turned = this.newValue(i.a.ty);
      this.word(RBIT | w, turned, a);
      return void this.word(CLZ_REG | w, d, turned);
    }
    const [bytes, counts, sum] = [this.newValue(Ty.F64), this.newValue(Ty.F64), this.newValue(Ty.F64)];
    this.word(FMOV_FROM_GPR | w | (w >>> 9), bytes, a);
    this.word(0x0e205800, counts, bytes);
    this.word(0x0e31b800, sum, counts);
    this.word(FMOV_TO_GPR, d, sum);
  }

  swapBytes(i: Ins): void {
    if (i.x !== Ty.U16) return void this.word(RBIT | wide(i.ty) | (i.ty === Ty.I64 ? 3 << 10 : 2 << 10), this.result(i), this.value(i.a));
    if (i.a.op === Op.Load && i.a.x === Ty.U16) return void this.word(RBIT | (1 << 10), this.result(i), this.value(i.a));
    const swapped = this.newValue(Ty.I32);
    this.word(RBIT | (2 << 10), swapped, this.value(i.a));
    this.word(bitfield(UBFM, Ty.I32, 16, 31), this.result(i), swapped);
  }

  /** Whether what it extends can be loaded like that. */
  private loadsAs(i: Ins, a: Ins, mt: Ty): boolean {
    while (a.op === Op.Trunc && a.uses === 1) a = a.a;
    if (a.op !== Op.Load || a.uses > 1 || sizeOf(a.x) !== sizeOf(mt) || this.valueOf[a.id] !== 0 || acquires(a) || this.isFixedLoad(a)) return false;
    this.widened.set(a, i.ty === Ty.I64 ? at5(LOADS_TO_64_BITS, mt) : A64_LOADS[mt]);
    this.valueOf[a.id] = this.result(i);
    this.isNeeded[a.id] = 1;
    return true;
  }

  private widen(i: Ins): void {
    const a = i.a;
    if (a.op === Op.Load && this.loadsAs(i, a, a.x)) return;
    if (a.op !== Op.Ext || !this.isPart(a)) return this.lowest(i, a, 32, true);
    if (!this.loadsAs(i, a.a, a.x)) this.bits((a.x & 1) === 0 ? SBFM : UBFM, Ty.I64, this.result(i), a.a, 0, sizeOf(a.x) * 8);
  }

  /** `places`: so many bits are behind the point. */
  private toNumber(i: Ins, conversion: Ins, places: int): void {
    const isNarrow = conversion.a.op === Op.Zext && places <= 32;
    const from = isNarrow ? conversion.a.a : conversion.a;
    const how = (places === 0 ? 0x1e220000 : 0x1e020000 | ((64 - places) << 10)) | (isNarrow || conversion.op === Op.U2F ? 1 << 16 : 0);
    this.word(how | wide(from.ty) | double(i.ty), this.result(i), this.value(from));
  }

  private toInteger(i: Ins): void {
    const a = i.a;
    // What is meant for 32 bits without sign
    const kind = (i.op === Op.F2I && i.x !== 0 ? 1 << 16 : (i.op === Op.F2U ? 1 << 16 : 0) | wide(i.ty)) | double(a.ty);
    const places = a.op === Op.Mul && this.isPart(a) ? exponentOf(a.b, a.ty) : 0;
    if (places > 0 && places <= (kind < 0 ? 64 : 32)) return void this.word(0x1e180000 | ((64 - places) << 10) | kind, this.result(i), this.value(a.a));
    const rounding = this.isPart(a) ? ROUNDINGS.indexOf(codeOf(a) ^ double(a.ty)) : -1;
    this.word((rounding < 0 ? 0x1e380000 : ROUNDING_TO_INTEGERS[rounding]) | kind, this.result(i), this.value(rounding < 0 ? a : a.a));
  }

  convert(i: Ins): void {
    const a = i.a;
    const plain = (code: int): void => void this.word(code, this.result(i), this.value(a));
    switch (i.op) {
      case Op.Ext:
        return this.loadsAs(i, a, i.x) ? undefined : this.lowest(i, a, sizeOf(i.x) * 8, (i.x & 1) === 0);
      case Op.Sext:
        return this.widen(i);
      case Op.Zext:
        return this.lowest(i, a, 32, false);
      case Op.I2F:
      case Op.U2F:
        return this.toNumber(i, i, 0);
      case Op.F2I:
      case Op.F2U:
        return this.toInteger(i);
      case Op.F2F:
        return plain(FMOV | double(a.ty) | (4 << 15) | (double(i.ty) >> 7));
      case Op.Sqrt:
        return plain(FMOV | double(i.ty) | (3 << 15));
      case Op.Bitcast:
        return plain(i.isInt ? FMOV_TO_GPR | wide(i.ty) | (wide(i.ty) >>> 9) : FMOV_FROM_GPR | wide(a.ty) | (wide(a.ty) >>> 9));
    }
    throw new Error(`there is no instruction for operation ${i.op}${this.fn.shown}`);
  }

  float(i: Ins): void {
    const [code, d] = [double(i.ty), this.result(i)];
    if (i.op === Op.Neg || i.op === Op.FAbs) return void this.word(FMOV | code | (i.op === Op.Neg ? 2 << 15 : 1 << 15), d, this.value(i.a));
    if (i.op === Op.Xor) return void this.word(0x2e201c00, d, this.value(i.a), this.value(i.b));
    if (i.op === Op.FMin || i.op === Op.FMax)
      return this.pick(FCSEL | code, this.numbers(i.a, i.b, i.op === Op.FMin ? Cc.Lt : Cc.Gt), d, this.value(i.a), this.value(i.b));
    const places = i.op === Op.Mul && (i.a.op === Op.I2F || i.a.op === Op.U2F) && this.isPart(i.a) ? 0 - exponentOf(i.b, i.ty) : 0;
    if (places > 0 && places <= sizeOf(i.a.a.ty) * 8) return this.toNumber(i, i.a, places);
    const which = i.op === Op.Add ? 2 : i.op === Op.Sub ? 3 : i.op === Op.Mul ? 0 : 1;
    this.word(0x1e200800 | code | (which << 12), d, this.value(i.a), this.value(i.b));
  }

  lookUp(i: Ins): void {
    const isNear = i.args[0].op === Op.Global;
    const within = (low: i64, high: i64): boolean => i.args.every(v => v.imm >= low && v.imm <= high);
    let [mt, isSigned]: [int, boolean] = [i.ty, false];
    for (const it of i.isInt ? [Ty.I32, Ty.U16, Ty.U8] : []) {
      const half = i64(1) << i64(sizeOf(it) * 8 - 1);
      if (within(0n, half * 2n - 1n)) [mt, isSigned] = [it, false];
      else if (within(-half, half - 1n)) [mt, isSigned] = [it === Ty.I32 ? it : it - 1, true];
    }
    if (isNear) [mt, isSigned] = [Ty.I32, true];
    const [table, loaded] = [this.tableOf(i.args, sizeOf(mt)), isNear ? this.newValue(Ty.I64) : this.result(i)];
    const it = this.m.def(new M(Form.Rm, Access.Plain, sizeOf(mt)), loaded);
    const isNarrow = i.a.op === Op.Zext || i.a.ty === Ty.I32;
    it.x = (i.ty === Ty.I64 && isSigned ? at5(LOADS_TO_64_BITS, mt) : A64_LOADS[mt]) | 0;
    it.regAt = 0;
    it.base = Base.Register;
    it.shift = logOf(sizeOf(mt));
    it.mask = isNarrow ? Extend.U32 : Extend.None;
    it.baseAt = this.m.operand(it, table, 0);
    it.indexAt = this.m.operand(it, this.value(i.a.op === Op.Zext ? i.a.a : i.a), 0);
    this.emit(it);
    if (isNear) this.word(ADD_REG | wide(Ty.I64), this.result(i), loaded, table);
  }

  private extendSign(mt: Ty, d: i32, a: i32): void {
    this.word(bitfield(SBFM, Ty.I32, 0, sizeOf(mt) * 8 - 1), d, a);
  }

  fetch(i: Ins): void {
    const size = sizeOf(i.x);
    if (!acquires(i))
      return void (this.load(this.widened.get(i) ?? A64_LOADS[i.x], size, this.result(i), i.a, i.imm).fl = i.writes ? Mf.Locks : 0);
    const isSigned = i.x === Ty.I8 || i.x === Ty.I16;
    const got = isSigned ? this.newValue(Ty.I32) : this.result(i);
    this.load(LDAR | (logOf(size) << 30), size, got, i.a, i.imm, Access.Bare);
    if (isSigned) this.extendSign(i.x, this.result(i), got);
  }

  store(i: Ins): void {
    const [v, size] = [i.b, sizeOf(i.x)];
    const isZero = v.op === Op.FConst ? v.x === 0 && v.imm === 0n : v.is(0n) || v.op === Op.Undef;
    let r = isZero ? 0 : this.value(v);
    if (releases(i) && !isZero && !v.isInt) r = this.m.value[this.word(FMOV_TO_GPR | (size === 8 ? 0x80400000 : 0), this.newValue(Ty.I64), r).at];
    const it = new M(Form.Rm, releases(i) ? Access.Bare : isZero && size === 16 ? Access.Pair : Access.Plain, size);
    if (r !== 0) it.regAt = this.m.operand(it, r, 0);
    const code = releases(i) ? STLR | (logOf(size) << 30) : !isZero ? A64_STORES[i.x] : size === 16 ? STP_X : A64_STORES[unsignedOf(size)];
    this.access(it, code, i.a, i.imm).fl = (i.fl & Fl.Volatile) !== 0 ? Mf.Locks : 0;
  }

  atomic(i: Ins): void {
    const [m, size, isSigned] = [this.m, sizeOf(i.x), i.x === Ty.I8 || i.x === Ty.I16];
    const old = isSigned ? this.newValue(i.ty) : this.result(i);
    const address = this.value(i.a);
    if (this.has(Feature.Lse) && i.op === Op.CmpXchg) {
      const it = m.use(m.def(new M(Form.RegRm, 0, 8), old, How.Tied | 1), this.value(i.b));
      it.indexAt = 0;
      it.regAt = m.operand(it, this.value(i.c), How.Apart);
      it.baseAt = m.operand(it, address, How.Apart);
      it.fl = Mf.Locks;
      this.emit(it).x = 0x08e0fc00 | (logOf(size) << 30);
    } else if (this.has(Feature.Lse)) {
      let operand = this.orZero(i.b);
      if (i.y === Op.Sub || i.y === Op.And)
        operand = m.value[this.word((i.y === Op.Sub ? SUB_REG : ORR_REG | INVERTS) | wide(i.ty), this.newValue(i.ty), 0, operand).at];
      const which = i.y === Op.Nop ? 8 : i.y === Op.And ? 1 : i.y === Op.Xor ? 2 : i.y === Op.Or ? 3 : 0;
      this.word(0x38e00000 | (logOf(size) << 30) | (which << 12), old, address, operand).fl = Mf.Locks;
    } else {
      const it = new M(Form.Bytes, i.op === Op.CmpXchg ? Several.ExchangeIf : i.y === Op.Nop ? Several.Exchange : Several.Change, size);
      m.use(m.use(m.def(it, old, How.Apart), address), this.value(i.b));
      if (i.op === Op.CmpXchg) m.use(it, this.value(i.c));
      const code = i.y === Op.Add ? ADD_REG : i.y === Op.Sub ? SUB_REG : i.y === Op.And ? AND_REG : i.y === Op.Or ? ORR_REG : EOR_REG;
      it.x = code | wide(i.ty);
      this.emit(it).fl = Mf.SetsFlags;
    }
    if (isSigned) this.extendSign(i.x, this.result(i), old);
  }
}
