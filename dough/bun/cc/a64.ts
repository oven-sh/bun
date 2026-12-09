// Made by tools/from-rust/cc.sh.
import { bitOf, clz64, ctz64, i64, int, u64, wrapU64 } from "dough";
import { rotateRightU64, trailingOnesU64 } from "../rust/integers.ts";
import { ADD, ADD_REG, AND, AND_REG, B_IMM } from "./constants.ts";
import { EOR_REG, F64, I32, I64 } from "./constants-2.ts";
import { MOVK, MOVN, MOVZ, OR, ORR_REG, SUB, SUB_REG } from "./constants-3.ts";
import { TBZ, TO_IMM } from "./constants-4.ts";

export function a64Wide(ty: u8): u32 {
  "use inline";
  return (bitOf(ty === I64) << 31) >>> 0;
}

export function a64BitsOf(ty: u8): u32 {
  "use inline";
  if (ty === I64) return 64;
  return 32;
}

export function double(ty: u8): u32 {
  "use inline";
  return bitOf(ty === F64) << 22;
}

export function rrr(ins: u32, d: u8, n: u8, m: u8): u32 {
  "use inline";
  return (ins | ((m & 31) << 16) | ((n & 31) << 5) | (d & 31)) >>> 0;
}

export function a64AluCode(op: u8): u32 {
  switch (op) {
    case ADD: {
      return ADD_REG;
    }
    case SUB: {
      return SUB_REG;
    }
    case AND: {
      return AND_REG;
    }
    case OR: {
      return ORR_REG;
    }
    default: {
      return EOR_REG;
    }
  }
}

/** None if the branch does not get that far. */
export function aimed(ins: u32, at: u32, target: u32): u32 | null {
  "use inline";
  let bits: i32;
  let shift: i32;
  if ((ins & 0x7c000000) === B_IMM) {
    bits = 26;
    shift = 0;
  } else if ((ins & 0x7e000000) === TBZ) {
    bits = 14;
    shift = 5;
  } else {
    bits = 19;
    shift = 5;
  }
  const words = ((target - at) | 0) >> 2;
  const kept2 = words << (32 - bits);
  return kept2 >> (32 - bits) === words ? (ins | ((kept2 >>> (32 - bits)) << shift)) >>> 0 : null;
}

/** The immediate of a logical instruction: a run of ones that is rotated and repeated. */
export function bitmask(ty: u8, v: i64): u32 | null {
  const v2: u64 = ty === I64 ? wrapU64(v) : u64(int(v & 0xffffffffn)) * 0x100000001n;
  const rotation = ctz64(v2 & wrapU64(v2 + 1n));
  const normal: u64 = rotateRightU64(v2, rotation);
  const ones = trailingOnesU64(normal);
  const size = clz64(normal) + ones;
  let x: u32 | null;
  if (v2 !== 0n && v2 !== 0xffffffffffffffffn && rotateRightU64(v2, size) === v2) {
    const immr = ((0 - rotation) & (size - 1)) >>> 0;
    const imms = ((0 - ((size << 1) >>> 0)) | (ones - 1)) & 63;
    x = (((size >>> 6) << 22) | (immr << 16) | (imms << 10)) >>> 0;
  } else {
    x = null;
  }
  return x;
}

export function setToNumber(ty: u8, d: u8, v: i64, put: (a: u32) => void): void {
  const ty2 = i64(int(v & 0xffffffffn)) === v ? I32 : ty;
  const w = a64Wide(ty2);
  const halves = 0 + Math.trunc(a64BitsOf(ty2) / 16);
  const half = (i: u32): u32 => int((v >> i64(i * 16)) & 0xffffffffn) & 0xffff;
  const count = (of: u32): u32 => {
    let count = 0;
    for (let item = 0; item < halves; item++) {
      if (half(item) !== of) continue;
      count++;
    }
    return count >>> 0;
  };
  const zeros2 = count(0);
  const ones = count(0xffff);
  if (Math.max(zeros2, ones) + 1 < halves) {
    const mask: u32 | null = bitmask(ty2, v);
    if (mask !== null) {
      put(rrr((w | (ORR_REG ^ TO_IMM) | mask) >>> 0, d, 31, 0));
      return;
    }
  }
  let rest: u32;
  let ins: u32;
  if (ones > zeros2) {
    rest = 0xffff;
    ins = MOVN;
  } else {
    rest = 0;
    ins = MOVZ;
  }
  for (let i = 0; i < halves; i++) {
    if (half(i) === rest) continue;
    const imm = (half(i) ^ (ins === MOVN ? rest : 0)) >>> 0;
    put((w | ins | (i << 21) | (imm << 5) | d) >>> 0);
    ins = MOVK;
  }
  if (ins !== MOVK) {
    put((w | ins | d) >>> 0);
    return;
  }
}
