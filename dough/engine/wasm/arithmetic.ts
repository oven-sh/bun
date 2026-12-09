"use dough";
"use on demand";
import { floatOf, int, wrapU64 } from "dough";
import { Emitter, Held, Label, MemArg, Op, Operand, Prefix, T } from "./middle.ts";
import type { ValType } from "./middle.ts";

/** By the place among the 15 operators. `Exit` if there is none. */
const WITH_IMMEDIATE = [
  Op.Add32I, Op.Add32I, Op.Mul32I, Op.Exit, Op.Exit, Op.Exit, Op.Exit, Op.And32I, Op.Or32I, Op.Xor32I, Op.Shl32I, Op.ShrS32I, Op.ShrU32I, Op.Rotl32I, Op.Rotl32I,
];
const COMMUTES = [true, false, true, false, false, false, false, true, true, true, false, false, false, false, false];
/** For the ten comparisons of integers: the opposite, the one for swapped operands, and the place among the six that there are instructions for. */
const OPPOSITE = [1, 0, 8, 9, 6, 7, 4, 5, 2, 3];
const MIRRORED = [0, 1, 4, 5, 2, 3, 8, 9, 6, 7];
const AMONG_SIX = [0, 1, 2, 3, 2, 3, 4, 5, 4, 5];
const LOADS = [
  Op.Load32U, Op.Load64, Op.Load32U, Op.Load64, Op.Load8S, Op.Load8U, Op.Load16S, Op.Load16U, Op.Load8S, Op.Load8U, Op.Load16S, Op.Load16U, Op.Load32S, Op.Load32U,
];
const UNSIGNED = [Op.Load8U, Op.Load16U, Op.Load32U, Op.Load64];
const EXTRACTS = [0x16, 0x19, 0x1b, 0x1d];
const STORES = [Op.Store32, Op.Store64, Op.Store32, Op.Store64, Op.Store8, Op.Store16, Op.Store8, Op.Store16, Op.Store32];

function unaryForm(op: u32): Op {
  switch (op) {
    case 0x45:
      return Op.Eqz32;
    case 0x50:
      return Op.Eqz64;
    case 0x67:
      return Op.Clz32;
    case 0x68:
      return Op.Ctz32;
    case 0x8b:
      return Op.AbsF32;
    case 0x8c:
      return Op.NegF32;
    case 0x99:
      return Op.AbsF64;
    case 0x9a:
      return Op.NegF64;
    case 0x9f:
      return Op.SqrtF64;
    case 0xaa:
      return Op.S32OfF64;
    case 0xac:
    case 0xc4:
      return Op.Extend32;
    case 0xad:
      return Op.ZeroExtend32;
    case 0xb2:
      return Op.F32OfS32;
    case 0xb6:
      return Op.Demote;
    case 0xb7:
      return Op.F64OfS32;
    case 0xb8:
      return Op.F64OfU32;
    case 0xb9:
      return Op.F64OfS64;
    case 0xbb:
      return Op.Promote;
    case 0xc0:
    case 0xc2:
      return Op.Extend8;
    case 0xc1:
    case 0xc3:
      return Op.Extend16;
    default:
      return Op.Unary;
  }
}

function fitsImmediate(o: Operand): boolean {
  return o.held === Held.Constant && (o.type === T.I32 || o.bits < 0x80000000n || o.bits >= 0xffffffff80000000n);
}

function low(bits: u64): u32 {
  return int(bits & 0xffffffffn);
}

/** What a branch depends on: the instruction without its target. */
export class Test implements Value {
  constructor(
    readonly ifHolds: Op,
    readonly ifNot: Op,
    readonly a: u32,
    readonly b: u32,
    /** The operands of `ifNot` are the other way round. */
    readonly swaps: boolean,
  ) {}

  opposite(): Test {
    return new Test(this.ifNot, this.ifHolds, this.swaps ? this.b : this.a, this.swaps ? this.a : this.b, this.swaps);
  }
}

export abstract class Arithmetic extends Emitter {
  /** A register that is always 0. */
  zero: u32 = 0;
  usesZero = false;
  /** What the last instructions compute, and where they begin and end. */
  private test = new Test(Op.Exit, Op.Exit, 0, 0, false);
  private testStart: u32 = 0;
  private testEnd: int = -1;

  tested(start: u32, t: Test): void {
    this.test = t;
    this.testStart = start;
    this.testEnd = this.ops.length;
  }

  takeTest(): Test {
    const o = this.take();
    if (this.testEnd !== this.ops.length || this.origin(o) === Op.Exit) return new Test(Op.JNotZero, Op.JZero, this.read(o), 0, false);
    this.takeBackFrom(this.testStart);
    this.testEnd = -1;
    return this.test;
  }

  jumpIf(t: Test, l: Label): void {
    this.emit(t.ifHolds, t.a);
    if (t.ifHolds <= Op.JNotNull) return this.to(l);
    if (t.ifHolds <= Op.JNotLeF64) this.ops.push(t.b & 0xffff);
    else if (t.ifHolds <= Op.JNotAnd32I) this.wide(t.b);
    this.to(l);
  }

  onConst(type: ValType, low: u64, high: u64): void {
    if (type !== T.V128) return void this.hold(Held.Constant, type, low);
    this.compute(Op.ConstWide, type);
    this.long(low);
    this.long(high);
    this.computed();
  }

  lanes(op: u32, lane: u32, type: ValType, a: u32, b: u32, c: u32): void {
    this.compute(Op.Vector, type);
    this.ops.push(a & 0xffff, b & 0xffff, c & 0xffff, op & 0xffff, lane & 0xffff);
    this.computed();
  }

  /** As an access for a number, and something done to lanes. */
  private accessLanes(op: u32, at: MemArg, lane: u8): void {
    const size = op < 7 ? 3 : op < 11 ? op - 7 : op < 0x5c ? op & 3 : op - 0x5a;
    const type = size === 3 ? T.I64 : T.I32;
    if (op >= 0x58 && op < 0x5c) {
      this.lanes(EXTRACTS[size], lane, type, this.read(this.take()), 0, 0);
      return this.store((Op.Store8 + size) as Op, at);
    }
    const hasVector = op >= 0x54 && op < 0x58;
    if (hasVector) this.settleTop(2);
    const vector = hasVector ? this.take() : null;
    this.load(UNSIGNED[size], type, at);
    const number = this.read(this.take());
    if (vector !== null) return this.lanes(EXTRACTS[size] + 1, lane, T.V128, vector.slot, number, 0);
    if (op >= 7 && op < 11) return this.lanes(0x0f + size, 0, T.V128, number, 0, 0);
    this.compute(Op.Widen, T.V128);
    this.ops.push(number & 0xffff);
    this.computed();
    if (op < 7) this.lanes(0x87 + ((op - 1) >> 1) * 32 + ((op & 1) === 0 ? 2 : 0), 0, T.V128, this.read(this.take()), 0, 0);
  }

  onRetype(type: ValType): void {
    const o = this.take();
    this.hold(o.held, type, o.held === Held.Constant && type === T.I32 ? o.bits & 0xffffffffn : o.bits);
  }

  private isZero(op: u32): void {
    const o = this.stack[this.stack.length - 1];
    const isKnown = op === 0x45 && this.testEnd === this.ops.length && this.origin(o) !== Op.Exit;
    const start = isKnown ? this.testStart : this.ops.length;
    const from = this.read(this.take());
    this.compute(unaryForm(op), T.I32);
    this.ops.push(from & 0xffff);
    this.computed();
    if (isKnown) this.tested(start, this.test.opposite());
    else if (o.held !== Held.Constant) this.tested(start, op === 0x45 ? new Test(Op.JZero, Op.JNotZero, from, 0, false) : new Test(Op.JEq64I, Op.JNe64I, from, 0, false));
  }

  onUnary(op: u32, result: ValType): void {
    if (op === 0xa7 || (op >= 0xbc && op <= 0xbf)) return this.onRetype(result);
    if (op === 0x45 || op === 0x50) return this.isZero(op);
    const from = this.read(this.take());
    const form = unaryForm(op);
    this.compute(form, result);
    this.ops.push(from & 0xffff);
    if (form === Op.Unary) this.ops.push(op & 0xffff);
    this.computed();
  }

  private three(op: Op, type: ValType, a: u32, b: u32): void {
    this.compute(op, type);
    this.ops.push(a & 0xffff, b & 0xffff);
    this.computed();
  }

  private compareIntegers(which: int, is64: boolean, left: Operand, right: Operand): void {
    if (fitsImmediate(left) && right.held !== Held.Constant) return this.compareIntegers(MIRRORED[which], is64, right, left);
    const x = this.read(left);
    const start = this.ops.length;
    const y = this.read(right);
    const swaps = (which & 2) === 0 && which > 1;
    const six = is64 ? 6 : 0;
    this.three((Op.Eq32 + six + AMONG_SIX[which]) as Op, T.I32, swaps ? y : x, swaps ? x : y);
    const withImmediate = is64 ? Op.JEq64I : Op.JEq32I;
    if (fitsImmediate(right)) return this.tested(start, new Test((withImmediate + which) as Op, (withImmediate + OPPOSITE[which]) as Op, x, low(right.bits), false));
    const [holds, fails] = [Op.JEq32 + six + AMONG_SIX[which], Op.JEq32 + six + AMONG_SIX[OPPOSITE[which]]];
    this.tested(this.ops.length - 4, new Test(holds as Op, fails as Op, swaps ? y : x, swaps ? x : y, which > 1));
  }

  /** eq, ne, lt, gt, le, ge */
  private compareFloats(which: int, is64: boolean, x: u32, y: u32): void {
    const swaps = which === 3 || which === 5;
    const form = which < 2 ? which : which >> 1 === 1 ? 2 : 3;
    const jumps = is64 ? Op.JEqF64 : Op.JEqF32;
    this.three(((is64 ? Op.EqF64 : Op.EqF32) + form) as Op, T.I32, swaps ? y : x, swaps ? x : y);
    this.tested(this.ops.length - 4, new Test((jumps + form) as Op, (jumps + (form < 2 ? 1 - form : form + 2)) as Op, swaps ? y : x, swaps ? x : y, false));
  }

  private withImmediate(op: Op, type: ValType, from: u32, n: u32): void {
    this.compute(op, type);
    this.ops.push(from & 0xffff);
    this.wide(n);
    this.computed();
    if (op === Op.And32I) this.tested(this.ops.length - 5, new Test(Op.JAnd32I, Op.JNotAnd32I, from, n, false));
  }

  /** How many bits the last result of an operation with a constant has at most */
  private width = 32;

  private widthOf(o: Operand): int {
    const op = this.origin(o);
    if (op === Op.Load8U || op === Op.Load8USum) return 8;
    if (op === Op.Load16U || op === Op.Load16USum) return 16;
    return op >= Op.Add32I && op <= Op.ShrU32I ? this.width : 32;
  }

  private measure(op: Op, width: int, n: u32, negates: boolean): void {
    if (op === Op.And32I) this.width = Math.min(width, 32 - Math.clz32(n));
    else if (op === Op.Shl32I) this.width = Math.min(width + (n & 31), 32);
    else if (op === Op.ShrU32I) this.width = Math.max(width - (n & 31), 0);
    else if (op === Op.Add32I && !negates) this.width = Math.min(Math.max(width, 32 - Math.clz32(n)) + 1, 32);
    else this.width = 32;
  }

  private integers(which: int, type: ValType, left: Operand, right: Operand): void {
    if (COMMUTES[which] && fitsImmediate(left) && right.held !== Held.Constant) return this.integers(which, type, right, left);
    const negates = which === 1 || which === 14;
    const is64 = type === T.I64;
    if (WITH_IMMEDIATE[which] !== Op.Exit && fitsImmediate(right) && !(is64 && negates && right.bits === 0xffffffff80000000n)) {
      const op = WITH_IMMEDIATE[which] + (is64 ? Op.Add64I - Op.Add32I : 0);
      const [start, test, origin, width] = [this.testStart, this.test, this.origin(left), this.widthOf(left)];
      const isTruth = right.bits === 1n && this.testEnd === this.ops.length && origin !== Op.Exit && origin !== Op.And32I;
      this.withImmediate(op as Op, type, this.read(left), low(negates ? wrapU64(0n - right.bits) : right.bits));
      if (isTruth && (op === Op.Xor32I || op === Op.And32I)) this.tested(start, op === Op.And32I ? test : test.opposite());
      return this.measure(op as Op, width, low(right.bits) >>> 0, negates);
    }
    if (which === 1 && !is64 && left.held === Held.Constant) return this.withImmediate(Op.SubFrom32I, type, this.read(right), low(left.bits));
    if (which === 0 && !is64 && left.held !== Held.Constant) {
      const isRight = this.origin(right) === Op.Shl32I;
      if (isRight || (this.origin(left) === Op.Shl32I && right.held === Held.InLocal)) {
        const [shifted, by] = [this.operandOfLast(2), this.operandOfLast(3)];
        this.takeBackLast();
        this.three(Op.AddShifted32, type, this.read(isRight ? left : right), shifted);
        this.ops.push(by & 31);
        return this.computed();
      }
    }
    this.three(((is64 ? Op.Add64 : Op.Add32) + which) as Op, type, this.read(left), this.read(right));
  }

  private floats(op: u32, type: ValType, left: Operand, right: Operand): void {
    const which = op - (type === T.F32 ? 0x92 : 0xa0);
    if (type === T.F64 && (which === 0 || which === 2) && left.held === Held.Constant && right.held !== Held.Constant) return this.floats(op, type, right, left);
    if (type === T.F64 && which < 4 && right.held === Held.Constant && floatOf(right.bits) === floatOf(right.bits)) {
      const from = this.read(left);
      this.compute(which < 2 ? Op.AddF64I : which === 2 ? Op.MulF64I : Op.DivF64I, type);
      this.ops.push(from & 0xffff);
      this.long(which === 1 ? right.bits ^ 0x8000000000000000n : right.bits);
    } else {
      this.three(which > 3 ? Op.Binary : (((type === T.F32 ? Op.AddF32 : Op.AddF64) + which) as Op), type, this.read(left), this.read(right));
      if (which > 3) this.ops.push(op & 0xffff);
    }
    this.computed();
  }

  onBinary(op: u32, result: ValType): void {
    const right = this.take();
    const left = this.take();
    if (op <= 0x5a) this.compareIntegers(op - (op < 0x50 ? 0x46 : 0x51), op > 0x50, left, right);
    else if (op <= 0x66) this.compareFloats((op - 0x5b) % 6, op > 0x60, this.read(left), this.read(right));
    else if (op <= 0x8a) this.integers(op - (op < 0x79 ? 0x6a : 0x7c), result, left, right);
    else this.floats(op, result, left, right);
  }

  private isPlain(at: MemArg): boolean {
    return at.memory === 0 && !this.m.memories[0].is64;
  }

  private isAbsolute(address: Operand, at: MemArg): boolean {
    return address.held === Held.Constant && address.bits + at.offset <= 0xffffffffn;
  }

  private base(address: Operand, at: MemArg): u32 {
    this.usesZero ||= this.isAbsolute(address, at);
    return this.isAbsolute(address, at) ? this.zero : this.read(address);
  }

  private offset(address: Operand, at: MemArg): void {
    this.wide(int(this.isAbsolute(address, at) ? address.bits + at.offset : at.offset));
  }

  private load(op: Op, result: ValType, at: MemArg): void {
    const address = this.take();
    if (this.origin(address) === Op.Add32I && this.widthOf(address) < 30 && at.offset < 1n << 29n) {
      const [from, n] = [this.operandOfLast(2), this.operandOfLast(3) | (this.operandOfLast(4) << 16)];
      this.takeBackLast();
      this.compute(op, result);
      this.ops.push(from);
      this.wide(int(at.offset) + n);
      return this.computed();
    }
    if (this.origin(address) === Op.Add32 && op <= Op.Load64) {
      const [x, y] = [this.operandOfLast(2), this.operandOfLast(3)];
      this.takeBackLast();
      this.three((op + Op.Load8SSum - Op.Load8S) as Op, result, x, y);
    } else {
      const from = this.base(address, at);
      this.compute(op, result);
      this.ops.push(from & 0xffff);
    }
    this.offset(address, at);
    this.computed();
  }

  private store(op: Op, at: MemArg): void {
    const value = this.take();
    const address = this.take();
    const to = this.base(address, at);
    const isSmall = value.held === Held.Constant && (op !== Op.Store64 || value.bits < 0x80000000n || value.bits >= 0xffffffff80000000n);
    if (isSmall) this.emit((op + Op.Store8I - Op.Store8) as Op, to);
    else this.emit(op, this.read(value), to);
    this.offset(address, at);
    if (isSmall) this.wide(low(value.bits));
  }

  onLoad(op: u32, result: ValType, at: MemArg): void {
    if (this.isPlain(at)) this.load(LOADS[op - 0x28], result, at);
    else this.onAccess(op, at, 0, 1, 1);
  }

  onStore(op: u32, at: MemArg): void {
    if (this.isPlain(at)) this.store(STORES[op - 0x36], at);
    else this.onAccess(op, at, 0, 2, 0);
  }

  onAccess(op: u32, at: MemArg, lane: u8, inputs: u32, outputs: u32): void {
    if (op === Prefix.Simd && this.isPlain(at)) return this.load(Op.Load128, T.V128, at);
    if (op === Prefix.Simd + 11 && this.isPlain(at)) return this.store(Op.Store128, at);
    if (op > Prefix.Simd && op < Prefix.Atomic && this.isPlain(at)) return this.accessLanes(op - Prefix.Simd, at, lane);
    this.emit(Op.Access, this.takeInARow(inputs), op, at.memory | (lane << 8));
    this.long(at.offset);
    this.holdResults(outputs);
  }
}
