// Operations on all lanes of a vector.
import { i64, int, wrapI64 } from "dough";
import { FN_VEX } from "../all.ts";
import { exceeding, U } from "./arm64/neon.ts";
import { Cc, Fn, insertBefore, Ins, Op, sizeOf, Ty, valueOf } from "./ir.ts";
import { Code } from "./machine.ts";
import { Feature } from "./world.ts";

/** In `y` of `Op.Lanes`. */
export const enum Shape {
  Commutes = 1,
  /** `imm` follows the instruction. */
  Imm8 = 2,
  /** By a constant. The digit is in the second byte of `imm`. */
  Shift = 4,
  /** The result is one if the operands have a bit in common, and zero if not. */
  Overlaps = 8,
  /** The last operand cannot lie in memory. */
  InRegister = 16,
  /** The result stands where an address could. */
  Extracts = 32,
  /** The last operand is an integer. */
  Inserts = 64,
  /** The result is an integer with a bit for each lane. */
  Compares = 128,
  /** The last operand is such an integer. Where it has no bit, the lane is zero, or that of the first operand. */
  Masked = 256,
  Zeroes = 512,
  /** The result is in the register of the first operand. */
  Tied = 1024,
  /** What lies in memory is less than a whole vector. */
  Partly = 2048,
  /** An integer goes into all lanes. */
  Repeats = 16384,
  /** At the address a + imm, the lanes for which b has the highest bit are loaded, or get those of c. */
  InMemory = 32768,
  /** `x` is an instruction of arm64. */
  Native = 1 << 24,
}
/** From there on, `y` has the logarithm of the size of the lanes that bits stand for. */
export const SHIFT_OF_LANE = 12;
export const lanesIn = (ty: Ty, lane: int): int => sizeOf(ty) >> lane;
export const typeOfBits = (ty: Ty, lane: int): Ty => (lanesIn(ty, lane) === 64 ? Ty.I64 : Ty.I32);
const wideIf = (lane: int): int => Code.Sse | Code.Evex | ((lane & 1) === 0 ? 0 : Code.Wide);
export const spreading = (lane: int): int => wideIf(lane) | Code.Pf3 | Code.X0f38 | (lane < 2 ? 0x28 : 0x38);
export const moving = (lane: int): int => wideIf(lane) | (lane < 2 ? Code.Pf2 : Code.Pf3) | Code.X0f | 0x6f;
export const blending = (lane: int): int => wideIf(lane) | Code.P66 | Code.X0f38 | (lane < 2 ? 0x66 : 0x64);
export const repeating = (lane: int): int => wideIf(lane & (lane >> 1)) | Code.P66 | Code.X0f38 | Math.min(0x7a + lane, 0x7c);
export const signing = (lane: int): int => spreading(lane) | 1;
export const comparing = (lane: int): int => wideIf(lane) | Code.P66 | Code.X0f3a | (lane < 2 ? 0x3f : 0x1f);
export const testing = (lane: int, isZero: boolean): int =>
  wideIf(lane) | (isZero ? Code.Pf3 : Code.P66) | Code.X0f38 | (lane < 2 ? 0x26 : 0x27);

export const P = Code.Sse | Code.X0f | Code.P66;
export const P38 = Code.Sse | Code.X0f38 | Code.P66;
export const P3A = Code.Sse | Code.X0f3a | Code.P66;
/** By the logarithm of the size of a lane. */
export const TOP_BITS = [P | 0xd7, 0, Code.Sse | Code.X0f | 0x50, P | 0x50];
export const EQUALS = [P | 0x74, P | 0x75, P | 0x76, P38 | 0x29];
export const EXCEEDS = [P | 0x64, P | 0x65, P | 0x66, P38 | 0x37];
export const OVERLAPPING = P38 | 0x17;
export const choosing = (fn: Fn, isInt: boolean): int =>
  (fn.flags & FN_VEX) !== 0 ? P3A | (isInt ? 0x4c : 0x4a) : P38 | (isInt ? 0x10 : 0x14);
export const extracting = (size: int): int => P3A | (size === 8 ? Code.Wide | 0x16 : 0x14 + (size >> 1));
/** From one opcode to another: products, slides across blocks, ciphers and hashes. */
const LONG = [
  0x151, 0x151, 0x158, 0x15e, 0x1d5, 0x1d5, 0x1e4, 0x1e5, 0x1f4, 0x1f6, 0x204, 0x204, 0x228, 0x228, 0x240, 0x240, 0x250, 0x253, 0x296,
  0x2df, 0x303, 0x303, 0x344, 0x344, 0x3cc, 0x3cc,
];
const MOVING = [
  0x114, 0x115, 0x15a, 0x15a, 0x160, 0x163, 0x167, 0x16d, 0x170, 0x170, 0x173, 0x173, 0x1c6, 0x1c6, 0x1e6, 0x1e6, 0x1f6, 0x1f6, 0x200,
  0x200, 0x220, 0x225, 0x22b, 0x22b, 0x230, 0x237, 0x300, 0x301, 0x30e, 0x30f, 0x338, 0x339, 0x346, 0x346,
];
const isAmong = (all: int[], code: int): boolean =>
  all.some((it, k) => (k & 1) === 0 && (code & 0x3ff) >= it && (code & 0x3ff) <= all[k + 1]);
export const takesLong = (code: int): boolean => isAmong(LONG, code);
const ADD = [P | 0xfc, P | 0xfd, P | 0xfe, P | 0xd4];
const SUB = [P | 0xf8, P | 0xf9, P | 0xfa, P | 0xfb];
const EQUAL = [P | 0x74, P | 0x75, P | 0x76, P38 | 0x29];
const GREATER = [P | 0x64, P | 0x65, P | 0x66, P38 | 0x37];
/** By `Cc`, on floating point numbers */
const PREDICATES = [0, 4, 1, 2, 2, 1, 0, 0, 0, 0, 3, 7, 8, 12];
const LEAST = [P38 | 0x38, P | 0xea, P38 | 0x39, P | 0xda, P38 | 0x3a, P38 | 0x3b];
const MOST = [P38 | 0x3c, P | 0xee, P38 | 0x3d, P | 0xde, P38 | 0x3e, P38 | 0x3f];
export const logOf = (bits: int): int => 28 - Math.clz32(bits);

export function inEachLane(bits: int, v: i64): i64 {
  if (bits === 64) return v;
  const one = v & ((i64(1) << i64(bits)) - 1n);
  return wrapI64(one * (bits === 8 ? 0x0101010101010101n : bits === 16 ? 0x0001000100010001n : 0x100000001n));
}

export abstract class Lanes {
  /** Roughly in instructions. */
  price: number = 0;
  /** How many move bytes from one lane to another, which is done one at a time. */
  moves = 0;
  /** Of what is made, where nothing else is said. */
  wide = Ty.V128;

  constructor(readonly fn: Fn) {}

  abstract put(i: Ins): Ins;

  private make(i: Ins, code: int, shape: int, imm: int): Ins {
    i.x = code;
    i.y = shape;
    i.imm = i64(imm);
    this.price++;
    if (isAmong(MOVING, code) && !(code === (P | 0x73) && (imm & 0x100) === 0)) this.moves++;
    return this.put(i);
  }

  two(code: int, a: Ins, b: Ins, shape: int = 0, imm: int = 0): Ins {
    return this.make(this.fn.make2(Op.Lanes, a.ty > Ty.F64 ? a.ty : this.wide, a, b), code, shape, imm);
  }

  one(code: int, a: Ins, shape: int = 0, imm: int = 0, ty: Ty = a.ty > Ty.F64 ? a.ty : this.wide): Ins {
    return this.make(this.fn.make1(Op.Lanes, ty, a), code, shape, imm);
  }

  get isArm64(): boolean {
    return (this.fn.features & Feature.Arm64) !== 0;
  }

  native(code: int, a: Ins, b: Ins | null = null): Ins {
    return b === null ? this.one(code, a, Shape.Native) : this.two(code, a, b, Shape.Native);
  }

  onto(code: int, was: Ins, a: Ins, b: Ins): Ins {
    return this.make(this.fn.make3(Op.Lanes, Ty.V128, was, a, b), code, Shape.Native | Shape.Tied, 0);
  }

  as(ty: Ty, v: Ins): Ins {
    if (v.isInt !== ty <= Ty.I64) this.price++;
    return v.ty === ty ? v : this.put(this.fn.make1(Op.Bitcast, ty, v));
  }

  same(bits: int, v: i64, ty: Ty = this.wide): Ins {
    return this.fn.float(Op.FConst, ty, 0, inEachLane(bits, v));
  }

  /** For each of 16 bytes, which byte of the same 16 goes there. A zero for 128. */
  bytes(v: Ins, from: (k: int) => int): Ins {
    const order: i64[] = [0n, 0n];
    for (let k = 0; k < 16; k++) order[k >> 3] |= wrapI64(i64(from(k)) << i64((k & 7) * 8));
    return this.two(P38, v, this.fn.vector(order[0], order[1], v.ty));
  }

  /** 32 bytes */
  pair(low: Ins, high: Ins): Ins {
    return this.two(P3A | 0x38, this.as(Ty.V256, low), high, Shape.Imm8, 1);
  }

  /** Four times eight bytes in another order. */
  quarters(v: Ins, order: int): Ins {
    return this.one(P3A | Code.Wide, v, Shape.Imm8, order);
  }

  /** The first lane has `from`, the next one step more. */
  ramp(bits: int, from: i64, step: i64, ty: Ty): Ins {
    const half = (n: int): i64 => {
      let all: i64 = 0n;
      for (let k = 0; k < 64 / bits; k++) {
        const it = wrapI64(from + wrapI64(step * i64(n * ((64 / bits) | 0) + k)));
        all |= wrapI64((it & (bits === 64 ? -1n : (i64(1) << i64(bits)) - 1n)) << i64(k * bits));
      }
      return all;
    };
    const low = this.fn.vector(half(0), half(1));
    return ty === Ty.V128 ? low : this.pair(low, this.fn.vector(half(2), half(3)));
  }

  words(v: Ins, order: int): Ins {
    return this.one(P | 0x70, v, Shape.Imm8, order);
  }

  spread(bits: int, v: Ins, ty: Ty = this.wide): Ins {
    if (v.isConst || v.op === Op.FConst || v.op === Op.Undef) return this.same(bits, v.imm, ty);
    if (this.isArm64 && v.isInt) return this.one(repeating(logOf(bits)), v, Shape.Repeats | (logOf(bits) << SHIFT_OF_LANE), 0, ty);
    if (v.ty === Ty.F64 && v.op === Op.Load && ty === Ty.V128) return this.one(Code.Sse | Code.X0f | Code.Pf2 | 0x12, v, 0, 0, ty);
    const first = this.as(Ty.V128, v.isInt ? this.as(v.ty + 2, v) : v);
    if (ty === Ty.V256) return this.one(P38 | [0x78, 0x79, 0x58, 0x59][logOf(bits)], first, Shape.InRegister, 0, ty);
    if (bits === 8) return this.two(P38, first, this.same(8, 0n, ty));
    if (bits === 16) return this.words(this.one(Code.Sse | Code.X0f | Code.Pf2 | 0x70, first, Shape.Imm8, 0), 0);
    return this.words(first, sizeOf(v.ty) === 8 && bits === 64 ? 0x44 : 0);
  }

  logic(op: Op, a: Ins, b: Ins): Ins {
    return this.two(P | (op === Op.And ? 0xdb : op === Op.Or ? 0xeb : 0xef), a, b, Shape.Commutes);
  }

  not(a: Ins): Ins {
    return this.logic(Op.Xor, a, this.same(8, -1n, a.ty));
  }

  /** For `Add`, `Sub`, and what goes bit by bit. */
  integers(op: Op, bits: int, a: Ins, b: Ins): Ins {
    return op === Op.Add
      ? this.two(ADD[logOf(bits)], a, b, Shape.Commutes)
      : op === Op.Sub
        ? this.two(SUB[logOf(bits)], a, b)
        : this.logic(op, a, b);
  }

  extreme(isLeast: boolean, isSigned: boolean, bits: int, a: Ins, b: Ins): Ins {
    return this.two((isLeast ? LEAST : MOST)[logOf(bits) + (isSigned ? 0 : 3)], a, b, Shape.Commutes);
  }

  /** `halves`: of the lower halves of lanes of 64 bits, with 1 for a sign. Otherwise -1. */
  product(bits: int, a: Ins, b: Ins, halves: int): Ins {
    this.price++;
    return this.two(halves >= 0 ? (halves === 1 ? P38 | 0x28 : P | 0xf4) : bits === 16 ? P | 0xd5 : P38 | 0x40, a, b, Shape.Commutes);
  }

  shift(op: Op, bits: int, a: Ins, by: int): Ins {
    const moved = this.one(
      P | (0x70 + Math.max(logOf(bits), this.isArm64 ? 0 : 1)),
      a,
      Shape.Shift,
      Math.min(by, 255) | ((op === Op.Shl ? 6 : op === Op.Shr ? 2 : 4) << 8),
    );
    return bits > 8 || this.isArm64
      ? moved
      : this.logic(Op.And, moved, this.same(8, i64(op === Op.Shl ? (255 << by) & 255 : 255 >> by), a.ty));
  }

  /** All by the same number, in lanes of 16 bits or more. */
  shiftBy(op: Op, bits: int, a: Ins, by: Ins): Ins {
    return this.two(P | ((op === Op.Shl ? 0xf0 : op === Op.Shr ? 0xd0 : 0xe0) + logOf(bits)), a, by);
  }

  /** Of the lowest lanes. */
  extend(isSigned: boolean, from: int, to: int, v: Ins, ty: Ty = this.wide): Ins {
    return this.one(P38 | ((isSigned ? 0x20 : 0x30) + (from === 8 ? logOf(to) - 1 : from === 16 ? logOf(to) + 1 : 5)), v, 0, 0, ty);
  }

  /** All ones where it holds, for `Eq`, `Gt` and `A`. */
  compare(cc: Cc, bits: int, a: Ins, b: Ins): Ins {
    if (cc === Cc.Eq) return this.two(EQUAL[logOf(bits)], a, b, Shape.Commutes);
    if (cc === Cc.Gt) return this.two(GREATER[logOf(bits)], a, b);
    if (this.isArm64) return this.native(U | exceeding(logOf(bits)), a, b);
    const flip = (v: Ins): Ins => {
      const sign = inEachLane(bits, wrapI64(i64(1) << i64(bits - 1)));
      return v.op === Op.FConst && v.x === 0 ? this.same(64, v.imm ^ sign, v.ty) : this.logic(Op.Xor, v, this.same(64, sign, v.ty));
    };
    return this.two(GREATER[logOf(bits)], flip(a), flip(b));
  }

  packed(ty: Ty, opcode: int): int {
    return Code.Sse | Code.X0f | opcode | (ty === Ty.F64 ? Code.P66 : 0);
  }

  compareNumbers(ty: Ty, cc: int, a: Ins, b: Ins, isOne: boolean = false): Ins {
    const plain = cc & 15;
    if (plain >= Cc.Alike && (this.fn.flags & FN_VEX) === 0) {
      const [one, other] = [this.compareNumbers(ty, cc & 1, a, b, isOne), this.compareNumbers(ty, cc - 2, a, b, isOne)];
      return this.logic(plain === Cc.Alike ? Op.Or : Op.And, one, other);
    }
    const swaps = plain === Cc.Gt || plain === Cc.Ge;
    const which = PREDICATES[plain];
    const code = !isOne ? this.packed(ty, 0xc2) : Code.Sse | Code.X0f | 0xc2 | (ty === Ty.F64 ? Code.Pf2 : Code.Pf3);
    return this.two(code, swaps ? b : a, swaps ? a : b, Shape.Imm8, cc >= Cc.Neg ? which + 4 : which);
  }

  numbers(op: Op, ty: Ty, a: Ins, b: Ins): Ins {
    const sign = wrapI64(i64(1) << i64(sizeOf(ty) * 8 - 1));
    if (op === Op.Neg) return this.two(this.packed(ty, 0x57), a, this.same(sizeOf(ty) * 8, sign, a.ty));
    if (op === Op.FAbs) return this.two(this.packed(ty, 0x54), a, this.same(sizeOf(ty) * 8, ~sign, a.ty));
    if (op === Op.Sqrt) return this.one(this.packed(ty, 0x51), a);
    const opcode = op === Op.Add ? 0x58 : op === Op.Mul ? 0x59 : op === Op.Sub ? 0x5c : op === Op.Div ? 0x5e : op === Op.FMin ? 0x5d : 0x5f;
    return this.two(this.packed(ty, opcode), a, b, op === Op.Add || op === Op.Mul ? Shape.Commutes : 0);
  }

  choose(mask: Ins, yes: Ins, no: Ins, isInt: boolean): Ins {
    if (no.op === Op.FConst && no.imm === 0n && no.x === 0) return this.logic(Op.And, mask, yes);
    if (yes.op === Op.FConst && yes.imm === 0n && yes.x === 0) return this.two(P | 0xdf, mask, no);
    const code = choosing(this.fn, isInt);
    return this.make(this.fn.make3(Op.Lanes, mask.ty, no, yes, mask), code, 0, 0);
  }

  /** A bit for each byte. */
  signs(v: Ins): Ins {
    return this.one(P | 0xd7, v, Shape.InRegister, 0, Ty.I32);
  }

  /** The lanes, joined in the first. */
  fold(bits: int, v: Ins, join: (a: Ins, b: Ins) => Ins): Ins {
    if (v.ty === Ty.V256) v = join(this.sixteen(v, 0), this.sixteen(v, 1));
    v = join(v, this.words(v, 0xee));
    if (bits <= 32) v = join(v, this.words(v, 0x55));
    if (bits <= 16) v = join(v, this.shift(Op.Shr, 32, v, 16));
    if (bits <= 8) v = join(v, this.shift(Op.Shr, 16, v, 8));
    return v;
  }

  /** Number `k` of those with 16 bytes. */
  sixteen(v: Ins, k: int): Ins {
    return k === 0 ? this.as(Ty.V128, v) : this.one(P3A | 0x39, v, Shape.Imm8 | Shape.Extracts, k, Ty.V128);
  }

  /** What a load would find there. The bits above those of a narrow integer are left open. */
  extract(v: Ins, mt: Ty, at: int): Ins {
    const [size, part] = [sizeOf(mt), this.sixteen(v, at >> 4)];
    const k = ((at & 15) / size) | 0;
    if (mt > Ty.I64 || k === 0) return this.lane(valueOf(mt), part, k);
    return this.one(extracting(size), part, Shape.Imm8 | Shape.Extracts, k, valueOf(mt));
  }

  /** What a store would leave. */
  insert(v: Ins, mt: Ty, at: int, value: Ins): Ins {
    const [size, part] = [sizeOf(mt), this.sixteen(v, at >> 4)];
    const k = ((at & 15) / size) | 0;
    const code = size === 2 ? P | 0xc4 : P3A | (size === 1 ? 0x20 : size === 4 ? 0x22 : Code.Wide | 0x22);
    let changed: Ins;
    if (mt <= Ty.I64) changed = this.two(code, part, value, Shape.Imm8 | Shape.Inserts, k);
    else if (mt === Ty.F32) changed = this.two(P3A | 0x21, part, this.as(Ty.V128, value), Shape.Imm8 | Shape.InRegister, k << 4);
    else if (k === 1) changed = this.two(P | 0x14, part, this.as(Ty.V128, value));
    else changed = this.two(P | 0xc6, this.as(Ty.V128, value), part, Shape.Imm8, 2);
    if (v.ty === Ty.V128) return changed;
    return this.make(this.fn.make2(Op.Lanes, v.ty, v, changed), P3A | 0x38, Shape.Imm8 | Shape.InRegister, at >> 4);
  }

  lane(ty: Ty, v: Ins, k: int): Ins {
    const moved = k === 0 ? v : this.words(v, sizeOf(ty) === 8 ? 0xee : int(k * 0x55));
    return ty <= Ty.I64 ? this.as(ty, this.as(ty + 2, moved)) : this.as(ty, moved);
  }
}

/** What is made goes ahead of an instruction. */
export class Ahead extends Lanes {
  constructor(
    fn: Fn,
    private readonly of: Ins,
  ) {
    super(fn);
  }

  put(i: Ins): Ins {
    return insertBefore(this.of, i);
  }
}
