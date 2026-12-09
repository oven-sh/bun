// What instructions of arm64 are made of, beside what the baseline has (a64.ts).
import { i64, int, u64 } from "dough";
import { setToNumber } from "../../all.ts";
import { Ty } from "../ir.ts";
import { R } from "../machine.ts";

/** Those that are not allocated. */
export const enum X {
  /** The first of two that have what several addresses begin with. */
  Page = 14,
  // They hold nothing from one instruction of `Machine` to the next.
  Address = 16,
  Value,
  Frame = 29,
  Link,
  /** Or the stack pointer. */
  Zero,
}
export const FIRST_VECTOR = 24;
/** By number of the allocator. The context has the same as on x86-64. */
const REAL = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 20, 19, 13, 21, 22, 23, 24, 25, 26, 27, 28];

/** The number in an instruction. */
export const realOf = (r: int): int => (r < FIRST_VECTOR ? REAL[r] : r < R.X16 ? r - FIRST_VECTOR : r - 16);

/** Of a number of the front end, which counts vectors from 32 on: that of the allocator, or -1 if nothing can be bound to it. */
export const numberOf = (real: int): int => (real < 32 ? REAL.indexOf(real) : real < 40 ? real - 8 : -1);

export const enum When {
  Eq,
  Ne,
  Hs,
  Lo,
  Mi,
  Pl,
  Vs,
  Vc,
  Hi,
  Ls,
  Ge,
  Lt,
  Gt,
  Le,
}

/** What is done with the second operand of a sum, or with an index. */
export const enum Extend {
  U8,
  U16,
  U32,
  None,
  I8,
  I16,
  I32,
}

/** In `code` of an access. */
export const enum Access {
  Plain,
  /** It takes nothing but a register. */
  Bare,
  /** Two registers, each of half the size. */
  Pair,
  /** Registers that follow one another, and otherwise bare */
  Rows,
  /** The distance is added to the base afterwards. */
  ThenAdds = 4,
}

/** In `code` of a branch. `x` has the condition, or else the instruction. */
export const enum Test {
  Flags,
  Zero,
  Bit,
}

/** In `code` of `Form.Bytes`. */
export const enum Several {
  Change,
  Exchange,
  ExchangeIf,
  /** Of 32 bits each, and whether it has more. */
  Product,
}

/** In `mask` of `Form.Insn`: what it changes, and callers get back. */
export const enum Around {
  Link = 1,
  Halves,
}

/** So often `NARROWS`, beside a hole: what of the number goes into the instruction. */
export const enum Piece {
  /** Sixteen bits: the lowest, to begin with. Then the next or the lowest, for nothing if they are zero. */
  Low,
  High,
  LowAgain,
  /** The lowest, with the sign above them. Then the next, unless they are the same as that. */
  LowWithSign,
  HighWithSign,
  /** The same ahead of an instruction that takes the number from the register, unless it has room for it. Then that. */
  LowFor,
  HighFor,
  User,
  /** Twelve bits, for the next multiple of 16 */
  Frame,
  /** The user adds it to a sum that has just been made. If it is zero, the user takes the place of the sum. */
  UserOfSum,
  // By how much is shifted
  Up,
  Down,
  Around,
}
export const canBeLeftOut = (how: int): boolean => ((0b1001110110 >> ((how >> 8) & 15)) & 1) === 1;
/** Of woven code, only what touches far memory counts from it, or from `X.Value`. */
export const FAR = 14;

export const ADC = 0x1a000000;
export const SBC = 0x5a000000;
export const CSNEG = 0x5a800400;
export const CCMP = 0x7a400000;
export const BFM = 0x33000000;
export const FCSEL = 0x1e200c00;
export const MULH = 0x9b407c00;
export const PREFETCH = 0xf9800000;
export const ZEROS = 0x6f00e400;
export const ONES = 0x6f07e7e0;
export const MOVE_VECTOR = 0x4ea01c00;
export const TRAP = 0xd4200020;

export const wide = (ty: Ty): u32 => (ty === Ty.I64 ? 0x80000000 : 0);
export const bitsIn = (ty: Ty): int => (ty === Ty.I64 ? 64 : 32);
export const double = (ty: Ty): u32 => (ty === Ty.F64 ? 1 << 22 : 0);
export const logOf = (size: int): int => 31 - Math.clz32(size);
export const bitfield = (code: u32, ty: Ty, r: int, s: int): u32 => (code | wide(ty) | (wide(ty) >>> 9) | (r << 16) | (s << 10)) >>> 0;

/** The bits of a sum or a comparison that stand for a number without sign, or -1. */
export const twelveBits = (v: i64): int =>
  v >= 0n && v < 4096n ? int(v) << 10 : v > 0n && v < 0x1000000n && (v & 4095n) === 0n ? (1 << 22) | (int(v) >> 2) : -1;

/** One instruction gets that far from its base. */
export const reaches = (disp: int, log: int): boolean =>
  (disp >= -256 && disp < 256) || (disp >= 0 && (disp & ((1 << log) - 1)) === 0 && disp >> log < 4096);

export const reachesAsPair = (disp: int, log: int): boolean => (disp & ((1 << log) - 1)) === 0 && disp >> log >= -64 && disp >> log < 64;

export function stepsTo(ty: Ty, v: i64): int {
  let count = 0;
  setToNumber(ty, 0, v, () => void count++);
  return count;
}

/** The eight bits that stand for the number in `fmov`, or -1. */
export function eightBits(ty: Ty, bits: u64): int {
  const [zeros, same] = ty === Ty.F64 ? [48, 8] : [19, 5];
  const [top, all] = [int((bits >> u64(zeros)) & 0xffffn), (1 << same) - 1];
  const exponent = (top >> 6) & (all * 2 + 1);
  if ((bits & ((1n << u64(zeros)) - 1n)) !== 0n || (exponent !== all && exponent !== all + 1)) return -1;
  return (((top >> (7 + same)) & 1) << 7) | (top & 127);
}
