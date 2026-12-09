// Made by tools/from-rust/cc.sh.
import { bitOf, ctz64, i64, int, popcount64, u64, wrapI64, wrapU64 } from "dough";
import { unreachable } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { isPowerOfTwoU64, nextMultipleOf, trailingOnesI64, unsignedAbsI64 } from "../rust/integers.ts";
import {
  A64_EQ,
  A64_NE,
  ADD,
  ADD_REG,
  AND,
  ANDS_REG,
  ARM64_NONE,
  ASM,
  CALL,
  CBZ,
  CMP,
  COPY,
  CSEL,
  CSINC,
  CSINV,
  C_EQ,
  C_GE,
  C_GT,
  C_LE,
  C_LT,
  C_NE,
  C_ORD,
  C_UNORD,
  DIV,
} from "./constants.ts";
import {
  EXTENDS,
  EXTR,
  F64,
  F80,
  FCMP,
  FCONST,
  FENCE,
  FP,
  F_CALL,
  F_POST,
  F_SIDE,
  F_VOL,
  HAS_CODE,
  I32,
  I64,
  IR_COMMA,
  IR_ROR,
  IR_SHL,
  IR_SHR,
  LOAD,
  LSLV,
} from "./constants-2.ts";
import {
  MADD,
  MOD,
  NOREG,
  NO_OPERATION,
  ORDERED,
  POSTSET,
  PREFETCH,
  RMW,
  SAR,
  SBFM,
  SCALES,
  SDIV_REG,
  SELECT,
  SETS_FLAGS,
  SETVAR,
  SEXT,
  SP,
  SPRESTORE,
  STLR,
  STORE,
  SUB,
  SUBTRACTS_PRODUCT,
  SUB_REG,
} from "./constants-3.ts";
import { TRAP, UBFM, UDIV, UDIV_REG, V0, VS, V_SAME, V_ZEXT, WIDE, X0, X16, X17, ZERO, ZEXT, ZR } from "./constants-4.ts";
import { Arm64, Arm64Access } from "./records.ts";
import { Mem, Node } from "./records-4.ts";
import { A64_CC, CC_OF_FLOATS } from "./tables.ts";
import { LOG_OF_SIZE } from "./tables-3.ts";
import { labelsOfAsm, nodeImm, nodeNeed } from "./ir.ts";
import { codeOfStatement } from "./object-assembled.ts";
import { arm } from "./expr-4.ts";
import {
  arm64Access,
  arm64AddImm,
  arm64Bitfield,
  arm64CompareWith,
  arm64Dst,
  arm64Extend,
  arm64Here,
  arm64IfTemp,
  arm64Ins,
  arm64IsLeaf,
  arm64Jump,
  arm64JumpIf,
  arm64JumpOnBit,
  arm64Load,
  arm64LogicalImm,
  arm64Low,
  arm64Mem,
  arm64Mov,
  arm64N,
  arm64Narrow,
  arm64Release,
  arm64ReleaseAddress,
  arm64Resolve,
  arm64Rr,
  arm64Rrr,
  arm64Spare,
  arm64SpillReg,
  arm64Store,
  arm64Var,
  arm64WithinReach,
} from "./arm64.ts";
import {
  arm64Addr,
  arm64AddrOnce,
  arm64AddrVal,
  arm64Binary,
  arm64Bits,
  arm64Constant,
  arm64PassPair,
  arm64Second,
  arm64Two,
  arm64Val,
  arm64ValOrZero,
} from "./arm64-2.ts";
import { arm64CallHelper, arm64Copy, arm64Zero } from "./arm64-4.ts";
import { arm64Call } from "./arm64-5.ts";
import { a64AluCode, a64BitsOf, a64Wide, bitmask, double } from "./a64.ts";

export function arm64ApplyImm(arm64: Arm64, op: u8, ty: u8, d: u8, n: u8, c: i64): void {
  if (op === ADD) {
    arm64AddImm(arm64, ty, d, n, c);
    return;
  }
  if (op === SUB) {
    arm64AddImm(arm64, ty, d, n, wrapI64(0n - c));
    return;
  }
  arm64LogicalImm(arm64, a64AluCode(op), ty, d, n, c);
}

export function arm64Shift(arm64: Arm64, d: Node, hint: u8): u8 {
  const bits = a64BitsOf(d.ty);
  const ty = d.ty;
  const c: i64 | null = arm64Constant(arm64, d.b);
  if (c === null) {
    const ins = (a64Wide(ty) | LSLV | (Math.min(d.op - IR_SHL, 3) << 10)) >>> 0;
    return arm64Binary(arm64, ins, ty, arm64Low(arm64, d.a), arm64Low(arm64, d.b), hint);
  }
  const c2 = (int(c & 0xffffffffn) & (bits - 1)) >>> 0;
  const x = arm64N(arm64, d.a);
  if (d.op === IR_SHL) {
    let ins: u32;
    let a: u32;
    let width: u32;
    matched: {
      switch (x.op) {
        case SEXT: {
          ins = SBFM;
          a = x.a;
          width = 32;
          break matched;
        }
        case ZEXT: {
          ins = UBFM;
          a = x.a;
          width = 32;
          break matched;
        }
        case AND: {
          const mask: i64 | null = arm64Constant(arm64, x.b);
          if (mask !== null && mask >= 1n && trailingOnesI64(mask) === popcount64(wrapU64(mask))) {
            ins = UBFM;
            a = x.a;
            width = popcount64(wrapU64(mask));
            break matched;
          }
          break;
        }
      }
      ins = UBFM;
      a = d.a;
      width = bits;
    }
    const immr = ((0 - c2) & (bits - 1)) >>> 0;
    return arm64Bits(arm64, ins, ty, a, immr, Math.min(width, bits - c2) - 1, hint);
  }
  if (d.op === IR_SHR || d.op === SAR) {
    const ins = d.op === IR_SHR ? UBFM : SBFM;
    if (x.op === IR_SHL) {
      const up: i64 | null = arm64Constant(arm64, x.b);
      if (up !== null && wrapU64(up) <= u64(c2)) {
        const up2 = int(up & 0xffffffffn);
        return arm64Bits(arm64, ins, ty, x.a, c2 - up2, bits - 1 - up2, hint);
      }
    }
    return arm64Bits(arm64, ins, ty, d.a, c2, bits - 1, hint);
  }
  const by = ((d.op === IR_ROR ? c2 : (0 - c2) >>> 0) & (bits - 1)) >>> 0;
  const l = arm64Val(arm64, arm64Low(arm64, d.a), ARM64_NONE);
  arm64Release(arm64, l);
  const r = arm64Dst(arm64, ty, hint);
  arm64Rrr(arm64, (a64Wide(ty) | (a64Wide(ty) >>> 9) | EXTR | (by << 10)) >>> 0, r, l, l);
  return r;
}

export function arm64Divide(arm64: Arm64, d: Node, hint: u8): u8 {
  const w = a64Wide(d.ty);
  const bits = a64BitsOf(d.ty);
  if (d.op === DIV) {
    const c: i64 | null = arm64Constant(arm64, d.b);
    if (c !== null && c >= 2n && popcount64(wrapU64(c)) === 1) {
      const l = arm64Val(arm64, arm64Low(arm64, d.a), ARM64_NONE);
      const by = ctz64(wrapU64(c));
      arm64Release(arm64, l);
      const r = arm64Dst(arm64, d.ty, hint);
      arm64Bitfield(arm64, SBFM, d.ty, X17, l, bits - 1, bits - 1);
      arm64Rrr(arm64, (w | ADD_REG | 0x400000 | ((bits - by) << 10)) >>> 0, X17, l, X17);
      arm64Bitfield(arm64, SBFM, d.ty, r, X17, by, bits - 1);
      return r;
    }
  }
  const isSigned = d.op === DIV || d.op === MOD;
  const ins = (w | (isSigned ? SDIV_REG : UDIV_REG)) >>> 0;
  const x: [u8, u8] = arm64Two(arm64, arm64Low(arm64, d.a), arm64Low(arm64, d.b));
  const l = x[0];
  const r = x[1];
  arm64Release(arm64, l);
  arm64Release(arm64, r);
  const t = arm64Dst(arm64, d.ty, hint);
  if (d.op <= UDIV) {
    arm64Rrr(arm64, ins, t, l, r);
  } else {
    arm64Rrr(arm64, ins, X17, l, r);
    arm64Rrr(arm64, (w | MADD | SUBTRACTS_PRODUCT | (l << 10)) >>> 0, t, X17, r);
  }
  return t;
}

export function arm64SetVar(arm64: Arm64, d: Node, value: boolean, hint: u8): u8 {
  const v = arm64Var(arm64, d.a).copy();
  if (v.reg !== NOREG) {
    const r = arm64Val(arm64, d.b, v.reg);
    if (r !== v.reg) {
      arm64Mov(arm64, d.ty, v.reg, r);
      arm64Release(arm64, r);
    } else {
      let holds = d.ty === I32 && (v.fl & V_ZEXT) !== 0;
      if (holds) {
        const x2 = arm64N(arm64, d.b).op;
        holds = x2 === IR_COMMA || x2 === ASM || x2 === STORE || x2 === SETVAR;
      }
      if (holds) arm64Mov(arm64, I32, r, r);
    }
    return v.reg;
  }
  if ((v.fl & V_SAME) !== 0) return ARM64_NONE;
  if (value) {
    const r = arm64Val(arm64, d.b, arm64IfTemp(arm64, hint));
    arm64Store(arm64, d.x, arm64Mem(FP, v.off), r);
    return r;
  }
  const r = arm64ValOrZero(arm64, arm64Narrow(arm64, d.x, d.b));
  arm64Store(arm64, d.x, arm64Mem(FP, v.off), r);
  arm64Release(arm64, r);
  return ARM64_NONE;
}

export function arm64Update(arm64: Arm64, d: Node, value: boolean, hint: u8): u8 {
  const op = d.c & 255;
  const b = arm64Narrow(arm64, d.x, d.b);
  const fits = (given: i64): boolean => {
    if (op === ADD || op === SUB) return unsignedAbsI64(given) < 0x1000000n;
    return bitmask(d.ty, given) !== null;
  };
  const x: i64 | null = arm64Constant(arm64, b);
  const imm: i64 | null = x !== null && fits(x) ? x : null;
  let x2: Arm64Access;
  if (imm !== null) {
    const m = arm64Addr(arm64, d.a, d.x);
    x2 = new Arm64Access(m, ARM64_NONE);
  } else {
    x2 = arm64AddrVal(arm64, d.a, b, d.x, false);
  }
  const m = x2.m;
  const v = x2.v;
  const m2 = arm64WithinReach(arm64, m, LOG_OF_SIZE[d.x]);
  let m3: Mem = m2;
  if (m3.base !== m.base) arm64Release(arm64, m.base);
  const yieldsOld = value && (d.fl & F_POST) !== 0;
  let old: u8 = X17;
  if (yieldsOld) {
    if (m3.index !== ARM64_NONE) {
      const shift = bitOf((m3.how & SCALES) !== 0) * LOG_OF_SIZE[d.x];
      const how = EXTENDS | (m3.how & ~SCALES) | (shift << 10);
      arm64Rrr(arm64, (WIDE | ADD_REG | how) >>> 0, X16, m3.base, m3.index);
      arm64ReleaseAddress(arm64, m3);
      m3 = arm64Mem(X16, 0);
    }
    const isRead = hint === m3.base || hint === v;
    old = arm64Dst(arm64, d.ty, isRead ? ARM64_NONE : hint);
  }
  arm64Load(arm64, d.x, old, m3);
  if (imm !== null) {
    arm64ApplyImm(arm64, op, d.ty, X17, old, imm);
  } else {
    arm64Rrr(arm64, (a64Wide(d.ty) | a64AluCode(op)) >>> 0, X17, old, v);
  }
  arm64Store(arm64, d.x, m3, X17);
  arm64ReleaseAddress(arm64, m3);
  arm64Release(arm64, v);
  if (yieldsOld || !value) return old;
  const r = arm64Dst(arm64, d.ty, hint);
  if (d.x < I32) {
    arm64Extend(arm64, d.x, r, X17);
  } else {
    arm64Mov(arm64, d.ty, r, X17);
  }
  return r;
}

export function arm64Effect(arm64: Arm64, n: u32): void {
  const d = arm64N(arm64, n);
  {
    switch (d.op) {
      case SETVAR:
      case POSTSET: {
        arm64SetVar(arm64, d, false, ARM64_NONE);
        return;
      }
      case STORE: {
        if (d.c !== ORDERED) {
          const b = arm64Narrow(arm64, d.x, d.b);
          const y = arm64N(arm64, b);
          if (y.op === FCONST && nodeImm(y) === 0n && d.x <= F64) {
            const m = arm64AddrOnce(arm64, d.a, d.x);
            arm64Store(arm64, d.x - 2, m, ZR);
            arm64ReleaseAddress(arm64, m);
            return;
          }
          const x = arm64AddrVal(arm64, d.a, b, d.x, true);
          const m = x.m;
          const v = x.v;
          arm64Store(arm64, d.x, m, v);
          arm64ReleaseAddress(arm64, m);
          arm64Release(arm64, v);
          return;
        }
        const x: [u8, u8] = arm64Two(arm64, d.a, arm64Narrow(arm64, d.x, d.b));
        const p = x[0];
        const v = x[1];
        arm64Rr(arm64, (STLR | (LOG_OF_SIZE[d.x] << 30)) >>> 0, v, p);
        arm64Release(arm64, p);
        arm64Release(arm64, v);
        return;
      }
      case CALL: {
        const r = arm64Call(arm64, d);
        arm64Release(arm64, r);
        return;
      }
      case RMW: {
        arm64Update(arm64, d, false, ARM64_NONE);
        return;
      }
      case COPY: {
        arm64Copy(arm64, d);
        return;
      }
      case ZERO: {
        arm64Zero(arm64, d);
        return;
      }
    }
    if ((d.fl & F_SIDE) === 0) return;
    if (d.op >= 12 && d.op <= 47 && (d.fl & F_VOL) !== 0) {
      const r = arm64Val(arm64, n, ARM64_NONE);
      arm64Release(arm64, r);
      return;
    }
    switch (d.op) {
      case IR_COMMA:
      case 12:
      case 13:
      case 14:
      case 15:
      case 16:
      case 17:
      case 18:
      case 19:
      case 20:
      case 21:
      case 22:
      case 23:
      case 24:
      case 25:
      case 26:
      case 27:
      case 28:
      case CMP: {
        arm64Effect(arm64, d.a);
        arm64Effect(arm64, d.b);
        return;
      }
      case 29:
      case 30:
      case 31:
      case 32:
      case 33:
      case 34:
      case 35:
      case 36:
      case 38:
      case 39:
      case 40:
      case 41:
      case 42:
      case 43:
      case 44:
      case 45:
      case 46:
      case 47:
      case SELECT: {
        arm64Effect(arm64, d.a);
        return;
      }
      case LOAD: {
        if ((d.fl & F_VOL) === 0) {
          arm64Effect(arm64, d.a);
          return;
        }
        break;
      }
      case FENCE: {
        if (d.x !== 0) {
          arm64Ins(arm64, 0xd5033bbf);
          return;
        }
        return;
      }
      case TRAP: {
        if (d.x === 0) arm64Ins(arm64, 0xd4200020);
        arm64.live = false;
        return;
      }
      case PREFETCH: {
        const m = arm64Addr(arm64, d.a, I64);
        arm64Access(arm64, 0xf9800000, 3, 0, m);
        arm64ReleaseAddress(arm64, m);
        return;
      }
      case ASM: {
        if (d.x === HAS_CODE) {
          arm64Assembly(arm64, n);
          return;
        }
        break;
      }
      case SPRESTORE: {
        const r = arm64Val(arm64, d.a, ARM64_NONE);
        arm64AddImm(arm64, I64, SP, r, 0n);
        arm64Release(arm64, r);
        return;
      }
    }
    const r = arm64Val(arm64, n, ARM64_NONE);
    arm64Release(arm64, r);
    return;
  }
}

export function arm64Assembly(arm64: Arm64, n: u32): void {
  "use cold";
  const d = arm64N(arm64, n);
  while (!(arm64Here(arm64) % codeOfStatement(arm64.link, d.a)[1] === 0)) {
    arm64Ins(arm64, NO_OPERATION);
  }
  arm64.link.statementsPlaced.push([n, arm64Here(arm64)]);
  const bytes: Bytes = codeOfStatement(arm64.link, d.a)[0];
  const padded = arm64.pc + nextMultipleOf(bytes.length, 4);
  arm64.code.resize(Math.max(arm64.code.length, padded), 0);
  arm64.code.room.set(bytes, arm64.pc);
  arm64.pc = padded;
  const all = labelsOfAsm(arm64.extra, d);
  for (const l of all) {
    const l2 = arm64Resolve(arm64, l);
    arm64.s.labels[l2] = Math.max(arm64.s.labels[l2], 1);
  }
}

/** Sets the flags by whether it is zero. */
export function arm64Test(arm64: Arm64, n: u32): void {
  const d = arm64N(arm64, n);
  if (d.op !== AND) {
    const r = arm64Val(arm64, arm64Low(arm64, n), ARM64_NONE);
    arm64CompareWith(arm64, d.ty, r, 0n);
    arm64Release(arm64, r);
    return;
  }
  const c: i64 | null = arm64Constant(arm64, d.b);
  if (c !== null) {
    const l = arm64Val(arm64, arm64Low(arm64, d.a), ARM64_NONE);
    arm64LogicalImm(arm64, ANDS_REG, d.ty, ZR, l, c);
    arm64Release(arm64, l);
    return;
  }
  const x: [u32, u32] = arm64Second(arm64, d.ty, true, d.b);
  const b = x[0];
  const how = x[1];
  const x2: [u8, u8] = arm64Two(arm64, arm64Low(arm64, d.a), arm64Low(arm64, b));
  const l = x2[0];
  const r = x2[1];
  arm64Rrr(arm64, (a64Wide(d.ty) | ANDS_REG | how) >>> 0, ZR, l, r);
  arm64Release(arm64, l);
  arm64Release(arm64, r);
}

/** Sets the flags and returns the condition. */
export function arm64Compare(arm64: Arm64, d: Node): u8 {
  const ty = arm64N(arm64, d.a).ty;
  if (ty > I64) return arm64CompareFloat(arm64, d, ty);
  const c: i64 | null = arm64Constant(arm64, d.b);
  if (c !== null) {
    if (c === 0n && d.x <= C_NE) {
      arm64Test(arm64, d.a);
    } else {
      const l = arm64Val(arm64, arm64Low(arm64, d.a), ARM64_NONE);
      arm64CompareWith(arm64, ty, l, c);
      arm64Release(arm64, l);
    }
    return A64_CC[d.x];
  }
  const x: [u32, u32] = arm64Second(arm64, ty, false, d.b);
  const b = x[0];
  const how = x[1];
  const x2: [u8, u8] = arm64Two(arm64, arm64Low(arm64, d.a), arm64Low(arm64, b));
  const l = x2[0];
  const r = x2[1];
  arm64Rrr(arm64, (a64Wide(ty) | SUB_REG | SETS_FLAGS | how) >>> 0, ZR, l, r);
  arm64Release(arm64, l);
  arm64Release(arm64, r);
  return A64_CC[d.x];
}

export function arm64CompareFloat(arm64: Arm64, d: Node, ty: u8): u8 {
  "use noinline";
  const cc = d.x & 15;
  const negates = d.x >> 4;
  if (ty === F80) {
    arm64PassPair(arm64, d.a, d.b, V0);
    let x: string;
    switch (cc) {
      case C_EQ:
      case C_NE: {
        x = "__eqtf2";
        break;
      }
      case C_LT: {
        x = "__lttf2";
        break;
      }
      case C_GE: {
        x = "__getf2";
        break;
      }
      case C_LE: {
        x = "__letf2";
        break;
      }
      case C_GT: {
        x = "__gttf2";
        break;
      }
      default: {
        x = "__unordtf2";
      }
    }
    arm64CallHelper(arm64, x);
    arm64CompareWith(arm64, I32, X0, 0n);
    if (cc === C_UNORD) return A64_NE;
    if (cc === C_ORD) return A64_EQ;
    return A64_CC[cc] ^ negates;
  }
  const y = arm64N(arm64, d.b);
  if (y.op === FCONST && wrapI64(nodeImm(y) << 1n) === 0n) {
    const l = arm64Val(arm64, d.a, ARM64_NONE);
    arm64Rr(arm64, (FCMP | double(ty) | (d.c << 4)) >>> 0, 8, l);
    arm64Release(arm64, l);
  } else {
    const x: [u8, u8] = arm64Two(arm64, d.a, d.b);
    const l = x[0];
    const r = x[1];
    arm64Rrr(arm64, (FCMP | double(ty) | (d.c << 4)) >>> 0, 0, l, r);
    arm64Release(arm64, l);
    arm64Release(arm64, r);
  }
  if (cc === C_UNORD) return VS;
  if (cc === C_ORD) return VS ^ 1;
  return CC_OF_FLOATS[cc] ^ negates;
}

export function arm64Condition(arm64: Arm64, n: u32): u8 {
  if (arm64N(arm64, n).op === CMP) return arm64Compare(arm64, arm64N(arm64, n));
  arm64Test(arm64, n);
  return A64_NE;
}

export function arm64Branch(arm64: Arm64, n: u32, want: boolean, l: u32): void {
  const d = arm64N(arm64, n);
  {
    arm: {
      switch (d.op) {
        case CMP: {
          if (d.x <= C_GE && arm64Constant(arm64, d.b) === 0n) {
            if (d.x <= C_NE) {
              arm64Branch(arm64, d.a, want === (d.x === C_NE), l);
              return;
            }
            const r = arm64Val(arm64, arm64Low(arm64, d.a), ARM64_NONE);
            const sign = a64BitsOf(arm64N(arm64, d.a).ty) - 1;
            arm64JumpOnBit(arm64, r, sign, want === (d.x === C_LT), l);
            arm64Release(arm64, r);
            return;
          }
          break arm;
        }
        case IR_COMMA: {
          arm64Effect(arm64, d.a);
          arm64Branch(arm64, d.b, want, l);
          return;
        }
        case ZEXT:
        case SEXT: {
          arm64Branch(arm64, d.a, want, l);
          return;
        }
        case AND: {
          const c: i64 | null = arm64Constant(arm64, d.b);
          if (c !== null && isPowerOfTwoU64(wrapU64(c) & (0xffffffffffffffffn >> u64(64 - a64BitsOf(d.ty))))) {
            const r = arm64Val(arm64, arm64Low(arm64, d.a), ARM64_NONE);
            arm64JumpOnBit(arm64, r, ctz64(wrapU64(c)), want, l);
            arm64Release(arm64, r);
            return;
          }
          break arm;
        }
        default: {
          const r = arm64Val(arm64, arm64Low(arm64, n), ARM64_NONE);
          arm64Jump(arm64, (a64Wide(d.ty) | CBZ | (bitOf(want) << 24) | r) >>> 0, l);
          arm64Release(arm64, r);
          return;
        }
      }
      unreachable();
    }
    const cc = arm64Condition(arm64, n);
    arm64JumpIf(arm64, cc ^ bitOf(!want), l);
    return;
  }
}

export function arm64Select(arm64: Arm64, d: Node, hint: u8): u8 {
  const a = arm64Low(arm64, d.b);
  const b = arm64Low(arm64, d.c);
  let a2: u32 = a;
  let b2: u32 = b;
  let swapped: u8 = 0;
  const x2: i64 | null = arm64Constant(arm64, a2);
  if (x2 !== null && (x2 === 1n || x2 === -1n)) {
    const next = a2;
    a2 = b2;
    b2 = next;
    swapped = 1;
  }
  let ins: u32;
  let isMadeOfZero: boolean;
  const x: i64 | null = arm64Constant(arm64, b2);
  if (x !== null && x === 0n) {
    ins = CSEL;
    isMadeOfZero = true;
  } else if (x !== null && x === 1n) {
    ins = CSINC;
    isMadeOfZero = true;
  } else if (x !== null && x === -1n) {
    ins = CSINV;
    isMadeOfZero = true;
  } else {
    ins = CSEL;
    isMadeOfZero = false;
  }
  const arms = (g: Arm64): [u8, u8] => {
    if (isMadeOfZero) return [arm64ValOrZero(g, a2), ZR];
    if (arm64Constant(g, a2) === 0n) return [ZR, arm64Val(g, b2, ARM64_NONE)];
    return arm64Two(g, a2, b2);
  };
  const c = arm64N(arm64, d.a);
  let cc: u8;
  let x3: u8;
  let y: u8;
  if (arm64IsLeaf(arm64N(arm64, a2)) && arm64IsLeaf(arm64N(arm64, b2))) {
    cc = arm64Condition(arm64, d.a);
    const x4: [u8, u8] = arms(arm64);
    const lhs = x4[0];
    const lhs2 = x4[1];
    x3 = lhs;
    y = lhs2;
  } else if ((c.fl & (F_SIDE | F_CALL)) === 0 && arm64Spare(arm64) >= Math.min(nodeNeed(c) + 2, 4) + 2) {
    const x4: [u8, u8] = arms(arm64);
    const lhs = x4[0];
    const lhs2 = x4[1];
    x3 = lhs;
    y = lhs2;
    cc = arm64Condition(arm64, d.a);
  } else {
    const t = arm64Val(arm64, arm64Low(arm64, d.a), ARM64_NONE);
    const s = arm64SpillReg(arm64, c.ty, t);
    const x4: [u8, u8] = arms(arm64);
    const lhs = x4[0];
    const lhs2 = x4[1];
    x3 = lhs;
    y = lhs2;
    arm64Load(arm64, c.ty, X17, s);
    arm64CompareWith(arm64, c.ty, X17, 0n);
    cc = A64_NE;
  }
  arm64Release(arm64, x3);
  arm64Release(arm64, y);
  const r = arm64Dst(arm64, d.ty, hint);
  arm64Rrr(arm64, (a64Wide(d.ty) | ins | ((cc ^ swapped) << 12)) >>> 0, r, x3, y);
  return r;
}
