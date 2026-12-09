// What instructions for vectors are made of. A size is the logarithm of the bytes in a lane.
import { i64, int, u64, wrapU64 } from "dough";
import { Ins, Op, Ty } from "../ir.ts";
import { Shape } from "../lanes.ts";
import { eightBits } from "./words.ts";

/** All sixteen bytes, or else the upper half for the lower one */
export const Q = 1 << 30;
export const U = 1 << 29;
export const SIZE = 3 << 22;
/** In place of the upper bit of the size */
const OTHER = 1 << 23;

export const ofTwo = (opcode: int, size: int): int => Q | 0x0e200400 | (size << 22) | (opcode << 11);
export const ofOne = (opcode: int, size: int): int => Q | 0x0e200800 | (size << 22) | (opcode << 12);
export const mixing = (opcode: int, size: int): int => Q | 0x0e000800 | (size << 22) | (opcode << 12);
export const across = (opcode: int, size: int): int => Q | 0x0e300800 | (size << 22) | (opcode << 12);
export const shifting = (opcode: int, by: int): int => 0x0f000400 | (by << 16) | (opcode << 11);
/** Where an instruction names a lane */
export const laneAt = (size: int, k: int): int => ((k * 2 + 1) << size) << 16;

export const adding = (size: int): int => ofTwo(16, size);
export const equal = (size: int): int => U | ofTwo(17, size);
export const exceeding = (size: int): int => ofTwo(6, size);
export const multiplying = (size: int): int => ofTwo(19, size);
export const shiftingBy = (size: int): int => ofTwo(8, size);
export const unzipping = (size: int, half: int): int => mixing(1 + half * 4, size);
export const zipping = (size: int, half: int): int => mixing(3 + half * 4, size);
/** Of the lower halves, to twice the size */
export const longProduct = (size: int): int => 0x0e20c000 | (size << 22);
export const extending = (size: int): int => shifting(20, 8 << size);
export const addingPairs = (size: int): int => U | ofOne(2, size);
// To that size, in the lower half
export const cutting = (size: int): int => ofOne(18, size) ^ Q;
export const limiting = (size: int): int => ofOne(20, size) ^ Q;
// Of numbers: 0 for 32 bits, 1 for 64
export const toNumbers = (size: int): int => ofOne(29, size);
export const toIntegers = (size: int): int => OTHER | ofOne(27, size);
export const numbersEqual = (size: int): int => ofTwo(28, size);
export const numbersAtLeast = (size: int): int => U | ofTwo(28, size);
export const numbersExceed = (size: int): int => U | OTHER | ofTwo(28, size);
export const magnitude = (size: int): int => OTHER | ofOne(15, size);

export const negative = (size: int): int => ofOne(10, size);
export const left = (bits: int, by: int): int => Q | shifting(10, bits + by);
export const right = (bits: int, by: int): int => Q | shifting(0, bits * 2 - by);
export const extracting = (size: int, k: int): int => EXTRACT | (size === 3 ? Q : 0) | laneAt(size, k);

/** All that computes in registers for vectors has these bits. */
export const KIND = 0x0e000000;
/** `fjcvtzs` */
export const SETS_FLAGS = 0x1e7e0000;
export const AND = ofTwo(3, 0);
export const AND_NOT = ofTwo(3, 1);
export const OR = ofTwo(3, 2);
export const XOR = U | ofTwo(3, 0);
// By the bits of the result, of the last operand, and of its opposite
export const CHOOSE = U | ofTwo(3, 1);
export const PUT_IF = U | ofTwo(3, 2);
export const PUT_UNLESS = U | ofTwo(3, 3);
export const SUM_OF_PAIRS = across(27, 1);
export const SUM_OF_TWO = 0x5ef1b800;
export const ONE_IN_EACH: i64 = -0x7fbfdfeff7fbfdffn;
export const COUNT = ofOne(5, 0);
export const NOT = U | ofOne(5, 0);
export const SLIDE = 0x6e000000;
/** Away from zero if it is half way */
export const ROUND = 0x6e218800;
export const LOOK_UP = 0x4e000000;
export const OR_KEEP = 1 << 12;
export const REPEAT_LANE = 0x4e000400;
export const REPEAT = 0x4e000c00;
export const INSERT = 0x4e001c00;
export const INSERT_LANE = 0x6e000400;
export const EXTRACT = 0x0e003c00;
export const LANE_ALONE = 0x5e000400;

export const codeOf = (v: Ins): int => (v.op === Op.Lanes && (v.y & (Shape.Native | Shape.InMemory)) === Shape.Native ? v.x : 0);
/** `ld2` to `ld4`, `st2` to `st4` */
export const inRows = (many: int, size: int, bytes: int, loads: boolean): int =>
  0x0c000000 | (bytes === 16 ? Q : 0) | (loads ? 1 << 22 : 0) | ((4 - many) << 14) | (size << 10);
export const isInRows = (v: Ins): boolean => v.op === Op.Lanes && v.y === (Shape.Native | Shape.InMemory);
export const rowsIn = (code: int): int => 4 - ((code >> 14) & 3);
export const isAll = (v: Ins, bits: i64): boolean => v.op === Op.FConst && v.x === 0 && v.imm === bits && v.ty === Ty.V128;

/** Of a power of two, which may be in all lanes, or 0. It is out of range if there is a sign. */
export function exponentOf(v: Ins, lane: Ty): int {
  if (v.op !== Op.FConst || v.x !== 0) return 0;
  if (lane === Ty.F64) return (v.imm & 0xfffffffffffffn) === 0n ? int((v.imm >> 52n) & 0xfffn) - 1023 : 0;
  const isSame = v.ty !== Ty.V128 || v.imm >> 32n === (v.imm & 0xffffffffn);
  return isSame && (v.imm & 0x7fffffn) === 0n ? int((v.imm >> 23n) & 0x1ffn) - 127 : 0;
}

const COMPARISONS = [6, 7, 17, 28].map(it => ofTwo(it, 0)).concat([8, 9, 10, 12, 13, 14].map(it => ofOne(it, 0)));
/** Of the lanes of which each is all zeros or all ones, or less than zero */
export function sizeOfMask(v: Ins, depth: int = 4): int {
  const [code, size] = [codeOf(v), (v.x >> 22) & 3];
  if (depth === 0) return -1;
  if (code === NOT) return sizeOfMask(v.a, depth - 1);
  if ([AND, AND_NOT, OR, XOR].includes(code)) return Math.min(sizeOfMask(v.a, depth - 1), sizeOfMask(v.b, depth - 1));
  if ((code & ~SIZE) === unzipping(0, 0)) return Math.min(sizeOfMask(v.a, depth - 1), sizeOfMask(v.b, depth - 1)) > size ? size : -1;
  if (!COMPARISONS.includes(code & ~(SIZE | U)) || code === ofTwo(28, 2) || code === ofTwo(28, 3) || (code & ~SIZE) === (U | negative(0))) return -1;
  return (code & 0xc000) === 0xc000 ? size | 2 : size;
}
export const isMask = (v: Ins): boolean => sizeOfMask(v) >= 0;

/** The instruction that puts these 64 bits into both halves, or 0. */
export function settingTo(v: i64): int {
  const [low, high] = [int(v & 0xffffffffn), int((v >> 32n) & 0xffffffffn)];
  const holding = (code: int, eight: int): int => Q | 0x0f000400 | code | ((eight >> 5) << 16) | ((eight & 31) << 5);
  let bytes = 0;
  for (let k = 0; k < 8 && bytes >= 0; k++) {
    const it = int((v >> i64(k * 8)) & 255n);
    bytes = it === 255 ? bytes | (1 << k) : it === 0 ? bytes : -1;
  }
  if (bytes >= 0) return holding(U | (14 << 12), bytes);
  if (low !== high) return eightBits(Ty.F64, wrapU64(v)) < 0 ? 0 : holding(U | (15 << 12), eightBits(Ty.F64, wrapU64(v)));
  if (low === Math.imul(low & 255, 0x01010101) >>> 0) return holding(14 << 12, low & 255);
  for (const inverts of [0, U]) {
    const it = (inverts === 0 ? low : ~low) >>> 0;
    for (let k = 0; k < 4; k++) if ((it & ~(255 << (k * 8))) === 0) return holding(inverts | (k << 13), it >>> (k * 8));
    for (let k = 0; k < 2 && it >>> 16 === (it & 0xffff); k++)
      if ((it & (0xff00 >> (k * 8))) === 0) return holding(inverts | (8 << 12) | (k << 13), (it >>> (k * 8)) & 255);
  }
  const short = eightBits(Ty.F32, u64(low));
  return short < 0 ? 0 : holding(15 << 12, short);
}
