// Made by tools/from-rust/cc.sh.
import { bitOf, bitsOf, bitsOf32, i64, int, rawOf, u64, wrapU64 } from "dough";
import { filled, truncate } from "../rust/core.ts";
import { bytesOf } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { bytesOf32, bytesOf64 } from "../rust/buf.ts";
import { at5 } from "../rust/lists.ts";
import { log32, popcount32 } from "../rust/integers.ts";
import {
  A64_NE,
  ADD,
  ALLOCA,
  AND_REG,
  ARM64_NONE,
  ASM,
  ATOMIC,
  A_BYTE,
  A_COPY,
  A_OFFSET,
  A_STACK,
  BITCAST,
  BL,
  BLR,
  BSWAP,
  B_COND,
  B_MEMORY,
  B_NUMBER,
  B_REGISTER,
  CBZ,
  CLZ,
  CLZ_REG,
  CMPXCHG,
  CONST,
  CTZ,
  DIV,
} from "./constants.ts";
import {
  EOR_REG,
  ESTABLISHER_FRAME,
  EXTENDS,
  F2F,
  F2I,
  F2U,
  F32,
  F64,
  F80,
  FABS,
  FCONST,
  FMOV,
  FMOV_FROM_GPR,
  FMOV_TO_GPR,
  FOR_32_BITS,
  FP,
  FRAMEADDR,
  F_CALL,
  G_DEFINED,
  HAS_TO_BE_CONSTANT,
  H_APART,
  H_CONTINUES,
  H_MEMORY,
  H_NUMBER,
  H_OR_REGISTER,
  I16,
  I2F,
  I32,
  I64,
  I8,
  IF_NOT_ZERO,
  INSN,
  INVERTS,
  IR_NOT,
  IR_OPAQUE,
  IS_THERE,
  LABELADDR,
  LADDR,
  LDAR,
  LDAXR,
  LOAD,
  LOADS_IT,
} from "./constants-2.ts";
import {
  MUL,
  MULHI,
  NEG,
  NOP,
  NOREG,
  ORR_REG,
  POPCNT,
  POSTSET,
  P_KEEPS_BITS,
  RBIT,
  RMW,
  SELECT,
  SETS_FLAGS,
  SP,
  SPSAVE,
  SQRT,
  STLXR,
  STP_Q,
  STP_X,
  SUB,
  SUB_REG,
} from "./constants-3.ts";
import { U16, U2F, U8, UMULHI, V0, V128, V30, V31, VAR, VOID, V_SAME, WANTS_ADDRESS, X0, X16, X17, ZR } from "./constants-4.ts";
import { Arm64 } from "./records.ts";
import { Bound } from "./records-2.ts";
import { Manner, Mem, Node } from "./records-4.ts";
import { ThrownDiagnostic } from "./records-8.ts";
import { VAL_RARE_TABLE } from "./tables.ts";
import { FORMAT_QUADRUPLE } from "./tables-2.ts";
import { LOG_OF_SIZE, STORES_OF_VECTORS } from "./tables-3.ts";
import { nodeImm, nodeNeed, operandsInOrder } from "./ir.ts";
import { longDoubleFromF64, longDoubleToBytes } from "./float.ts";
import { boundDefault, encode, patternsAt, patternsHow } from "./asm-pattern.ts";
import { arm } from "./expr-4.ts";
import {
  argReg,
  arm64Access,
  arm64AddImm,
  arm64AddressOfCode,
  arm64Alloc,
  arm64Crowds,
  arm64Dst,
  arm64Extend,
  arm64Here,
  arm64IfTemp,
  arm64Ins,
  arm64Into,
  arm64IsLeaf,
  arm64IsTemp,
  arm64Load,
  arm64LoadAny,
  arm64LogicalImm,
  arm64Low,
  arm64Mem,
  arm64Mov,
  arm64MovImm,
  arm64N,
  arm64Narrow,
  arm64PageOf,
  arm64Pair,
  arm64Release,
  arm64Rr,
  arm64Rrr,
  arm64Spare,
  arm64SpillReg,
  arm64Store,
  arm64Take,
  arm64Var,
  arm64X,
  bit,
  memPlus,
} from "./arm64.ts";
import {
  arm64Binary,
  arm64Constant,
  arm64Flat,
  arm64Multiply,
  arm64PassPair,
  arm64Two,
  arm64Unary,
  arm64Val,
  arm64ValOrZero,
} from "./arm64-2.ts";
import { arm64Divide, arm64Effect, arm64Select, arm64SetVar, arm64Update } from "./arm64-3.ts";
import { arm64LowerStackPointerByX16 } from "./arm64-5.ts";
import { a64AluCode, a64Wide, aimed, double } from "./a64.ts";
import { fail, linkGlobal } from "./link.ts";
import { callSlot, linkLiteral } from "./link-2.ts";

export function arm64FloatConstant(arm64: Arm64, d: Node, hint: u8): u8 {
  const r = arm64Dst(arm64, d.ty, hint);
  const bits: u64 = wrapU64(nodeImm(d));
  if (bits === 0n) {
    arm64Rr(arm64, 0x2f00e400, r, 0);
  } else if (d.ty === V128) {
    arm64Rr(arm64, 0x6f07e7e0, r, 0);
  } else {
    let holds = d.ty !== F80 && wrapU64(bits << 16n) === 0n;
    if (holds) {
      const x2: u64 = (bits >> 54n) & 0x1ffn;
      holds = x2 === 255n || x2 === 0x100n;
    }
    if (holds) {
      const imm = int(((bits >> 56n) & 128n) | ((bits >> 48n) & 127n));
      arm64Rr(arm64, (0x1e201000 | double(d.ty) | (imm << 13)) >>> 0, r, 0);
    } else {
      const v: raw64 = rawOf(bits);
      const l = arm64.link;
      const at =
        d.ty === F32
          ? linkLiteral(l, bytesOf32(bitsOf32(Math.fround(v))), 4n)
          : d.ty === F64
            ? linkLiteral(l, bytesOf64(bitsOf(v)), 8n)
            : linkLiteral(l, longDoubleToBytes(longDoubleFromF64(FORMAT_QUADRUPLE, v)), 16n);
      const m = arm64PageOf(arm64, X16, i64(at));
      arm64Load(arm64, d.ty, r, m);
    }
  }
  return r;
}

export function arm64ValRare(arm64: Arm64, n: u32, d: Node, hint: u8): u8 {
  "use noinline";
  const from = d.op >= NEG && d.op <= BITCAST ? arm64N(arm64, d.a).ty : VOID;
  if (d.op >= ADD && d.op <= F2F && (d.ty === F80 || from === F80)) return arm64LongDouble(arm64, d, from, hint);
  {
    arm5: {
      arm4: {
        arm3: {
          arm2: {
            arm: {
              switch (d.op) {
                case MUL: {
                  if (d.ty <= I64) return arm64Multiply(arm64, d, hint);
                  break arm2;
                }
                case 15: {
                  if (d.ty <= I64) break arm;
                  break arm2;
                }
                case 16:
                case 17:
                case 18: {
                  if (d.ty <= I64) break arm;
                  break;
                }
                case MULHI: {
                  return arm64Binary(arm64, 0x9b407c00, I64, d.a, d.b, hint);
                }
                case UMULHI: {
                  return arm64Binary(arm64, 0x9bc07c00, I64, d.a, d.b, hint);
                }
                case ADD:
                case SUB: {
                  break arm2;
                }
                case FCONST: {
                  return arm64FloatConstant(arm64, d, hint);
                }
                case POSTSET: {
                  const v = arm64Var(arm64, d.a).copy();
                  if (v.reg !== NOREG) {
                    const r = arm64Dst(arm64, d.ty, hint === v.reg ? ARM64_NONE : hint);
                    arm64Mov(arm64, d.ty, r, v.reg);
                    arm64SetVar(arm64, d, false, ARM64_NONE);
                    return r;
                  }
                  const m = arm64Mem(FP, v.off);
                  const y = arm64N(arm64, arm64Narrow(arm64, d.x, d.b));
                  if (y.op === ADD && arm64N(arm64, y.a).op === VAR) {
                    const c: i64 | null = arm64Constant(arm64, y.b);
                    if (c !== null) {
                      const r = arm64LoadAny(arm64, d.x, hint, m);
                      arm64AddImm(arm64, y.ty, X17, r, c);
                      arm64Store(arm64, d.x, m, X17);
                      return r;
                    }
                  }
                  const r = arm64LoadAny(arm64, d.x, ARM64_NONE, m);
                  if (!arm64Crowds(arm64, y, r)) {
                    arm64SetVar(arm64, d, false, ARM64_NONE);
                    return r;
                  }
                  const s = arm64SpillReg(arm64, d.ty, r);
                  arm64SetVar(arm64, d, false, ARM64_NONE);
                  return arm64LoadAny(arm64, d.ty, hint, s);
                }
                case RMW: {
                  return arm64Update(arm64, d, true, hint);
                }
                case SELECT: {
                  return arm64Select(arm64, d, hint);
                }
                case NEG: {
                  if (d.ty <= I64) break arm3;
                  return arm64Unary(arm64, (FMOV | double(d.ty) | 0x10000) >>> 0, d.ty, d.a, hint);
                }
                case IR_NOT: {
                  if (d.ty <= I64) break arm3;
                  break;
                }
                case FABS: {
                  return arm64Unary(arm64, (FMOV | double(d.ty) | 0x8000) >>> 0, d.ty, d.a, hint);
                }
                case SQRT: {
                  return arm64Unary(arm64, (FMOV | double(d.ty) | 0x18000) >>> 0, d.ty, d.a, hint);
                }
                case F2F: {
                  const ins = (FMOV | double(from) | 0x20000 | (double(d.ty) >>> 7)) >>> 0;
                  return arm64Unary(arm64, ins, d.ty, d.a, hint);
                }
                case I2F:
                case U2F: {
                  const ins = 0x1e220000 | (bitOf(d.op === U2F) << 16);
                  return arm64Unary(arm64, (a64Wide(from) | double(d.ty) | ins) >>> 0, d.ty, arm64Low(arm64, d.a), hint);
                }
                case F2I: {
                  if ((d.x & FOR_32_BITS) !== 0) return arm64Unary(arm64, (double(from) | 0x1e390000) >>> 0, d.ty, d.a, hint);
                  break arm4;
                }
                case F2U: {
                  break arm4;
                }
                case BITCAST: {
                  if (d.ty <= I64) return arm64Unary(arm64, (a64Wide(d.ty) | double(from) | FMOV_TO_GPR) >>> 0, d.ty, d.a, hint);
                  return arm64Unary(arm64, (a64Wide(from) | double(d.ty) | FMOV_FROM_GPR) >>> 0, d.ty, d.a, hint);
                }
                case CLZ: {
                  return arm64Unary(arm64, (a64Wide(from) | CLZ_REG) >>> 0, I32, arm64Low(arm64, d.a), hint);
                }
                case CTZ: {
                  const r = arm64Unary(arm64, (a64Wide(from) | RBIT) >>> 0, I32, arm64Low(arm64, d.a), hint);
                  arm64Rr(arm64, (a64Wide(from) | CLZ_REG) >>> 0, r, r);
                  return r;
                }
                case POPCNT: {
                  const l = arm64Val(arm64, arm64Low(arm64, d.a), ARM64_NONE);
                  arm64Release(arm64, l);
                  const r = arm64Dst(arm64, I32, hint);
                  arm64Rr(arm64, (a64Wide(from) | (a64Wide(from) >>> 9) | FMOV_FROM_GPR) >>> 0, V31, l);
                  arm64Rr(arm64, 0xe205800, V31, V31);
                  arm64Rr(arm64, 0xe31b800, V31, V31);
                  arm64Rr(arm64, FMOV_TO_GPR, r, V31);
                  return r;
                }
                case BSWAP: {
                  const code = LOG_OF_SIZE[d.x];
                  return arm64Unary(arm64, (a64Wide(d.ty) | RBIT | (code << 10)) >>> 0, d.ty, arm64Low(arm64, d.a), hint);
                }
                case LABELADDR: {
                  const r = arm64Dst(arm64, I64, hint);
                  const at = arm64AddressOfCode(arm64, r);
                  arm64.s.addresses.push([at, d.a]);
                  return r;
                }
                case ALLOCA: {
                  const size = arm64Val(arm64, d.a, ARM64_NONE);
                  arm64AddImm(arm64, I64, X16, size, 15n);
                  arm64LogicalImm(arm64, AND_REG, I64, X16, X16, -16n);
                  arm64LowerStackPointerByX16(arm64);
                  arm64Release(arm64, size);
                  const r = arm64Dst(arm64, I64, hint);
                  arm64AddImm(arm64, I64, r, SP, i64(arm64.out));
                  return r;
                }
                case FRAMEADDR: {
                  if (d.x === ESTABLISHER_FRAME) {
                    const r = arm64Dst(arm64, I64, hint);
                    arm64AddImm(arm64, I64, r, FP, 16n + i64(0));
                    return r;
                  }
                  break arm5;
                }
                case SPSAVE: {
                  break arm5;
                }
                case ASM: {
                  return arm64Val(arm64, d.a, hint);
                }
                case INSN: {
                  return arm64Arm64Instruction(arm64, d, hint);
                }
                case LOAD: {
                  const size = (LOG_OF_SIZE[d.x] << 30) >>> 0;
                  const r = arm64Unary(arm64, (LDAR | size) >>> 0, d.ty, d.a, hint);
                  arm64ExtendSign(arm64, d.x, r);
                  return r;
                }
                case ATOMIC:
                case CMPXCHG: {
                  return arm64Atomic(arm64, d);
                }
                case NOP: {
                  return ARM64_NONE;
                }
              }
              arm64Effect(arm64, n);
              return ARM64_NONE;
            }
            return arm64Divide(arm64, d, hint);
          }
          const code = VAL_RARE_TABLE[d.op - ADD];
          return arm64Binary(arm64, (0x1e200800 | double(d.ty) | (code << 12)) >>> 0, d.ty, d.a, d.b, hint);
        }
        const ins = d.op === NEG ? SUB_REG : ORR_REG | INVERTS;
        const l = arm64Val(arm64, arm64Low(arm64, d.a), ARM64_NONE);
        arm64Release(arm64, l);
        const r = arm64Dst(arm64, d.ty, hint);
        arm64Rrr(arm64, (a64Wide(d.ty) | ins) >>> 0, r, ZR, l);
        return r;
      }
      const ins = 0x1e380000 | (bitOf(d.op === F2U) << 16);
      return arm64Unary(arm64, (a64Wide(d.ty) | double(from) | ins) >>> 0, d.ty, d.a, hint);
    }
    const r = arm64Dst(arm64, I64, hint);
    arm64AddImm(arm64, I64, r, d.op === SPSAVE ? SP : FP, 0n);
    return r;
  }
}

export function arm64Arm64Instruction(arm64: Arm64, d: Node, hint: u8): u8 {
  "use noinline";
  const p = patternsAt(arm64.link.patterns, d.a);
  const count = d.c;
  if ((p.effects & P_KEEPS_BITS) !== 0) return arm64Val(arm64, arm64X(arm64, d.b), hint);
  const bound: Gc<Bound[]> = filled<Bound>(8, boundDefault());
  const kept2: Gc<(Mem | null)[]> = filled<Mem | null>(7, null);
  let isTied: boolean = false;
  let isApart: boolean = false;
  const all = operandsInOrder(arm64.nodes, arm64.extra, d);
  for (const item of all) {
    const n = arm64X(arm64, d.b + (item >>> 0));
    const x = arm64N(arm64, n);
    const how = patternsHow(arm64.link.patterns, p, p.results + (item >>> 0));
    isTied ||= (how & H_CONTINUES) !== 0;
    isApart ||= (how & H_APART) !== 0;
    if ((how & H_NUMBER) !== 0 && x.op === CONST) {
      const next: i64 = nodeImm(x);
      bound[1 + item] = bound[1 + item].withKind(B_NUMBER);
      bound[1 + item] = bound[1 + item].withValue(next);
      continue;
    }
    if ((how & (H_NUMBER | H_OR_REGISTER)) === H_NUMBER) {
      fail(arm64.link, HAS_TO_BE_CONSTANT);
      return ARM64_NONE;
    }
    for (let i = 0; i < 7; i++) {
      const it = bound[1 + i];
      if (it.ty !== 0 && kept2[i] === null && !arm64IsLeaf(x) && arm64Crowds(arm64, x, it.register)) {
        const next = arm64SpillReg(arm64, it.ty, it.register);
        kept2[i] = next;
      }
    }
    const continues = (how & H_CONTINUES) !== 0;
    const base = boundDefault();
    const next = new Bound(
      (how & H_MEMORY) !== 0 ? B_MEMORY : B_REGISTER,
      x.ty,
      arm64Val(arm64, n, continues ? arm64IfTemp(arm64, hint) : ARM64_NONE),
      base.index,
      base.scale,
      base.value,
    );
    bound[1 + item] = next;
  }
  for (let i = 0; i < 7; i++) {
    const kept3 = kept2[i];
    if (kept3 !== null) {
      const next = arm64LoadAny(arm64, bound[1 + i].ty, ARM64_NONE, kept3);
      bound[1 + i] = bound[1 + i].withRegister(next);
    }
  }
  const registers = (among: Bound[]): u64 => {
    let sum: u64 = 0n;
    for (const item of among) {
      if (item.ty === 0) continue;
      sum = sum | bit(item.register);
    }
    return sum;
  };
  const others: u64 = registers(bound.slice(1 + bitOf(isTied), 8));
  let r: u8 = ARM64_NONE;
  const ifUnused = (others & bit(hint)) !== 0n ? ARM64_NONE : hint;
  if (isTied) {
    r = bound[1].register;
    if (!arm64IsTemp(arm64, r) && r !== (isApart ? ifUnused : hint)) {
      r = arm64Dst(arm64, d.ty, ifUnused);
      arm64Mov(arm64, bound[1].ty, r, bound[1].register);
      bound[1] = bound[1].withRegister(r);
    }
  } else if (p.results !== 0 && (isApart || (patternsHow(arm64.link.patterns, p, 0) & H_APART) !== 0)) {
    r = arm64Dst(arm64, d.ty, ifUnused);
  }
  arm64.free |= others & arm64.pool;
  if (p.results !== 0 && r === ARM64_NONE) r = arm64Dst(arm64, d.ty, hint);
  bound[0] = bound[0].withTy(d.ty);
  bound[0] = bound[0].withRegister(r);
  const manner = new Manner(false, V31, X16);
  const from = 1 - p.results;
  const to = 1 + count;
  let result: [Bytes, u32] | ThrownDiagnostic;
  try {
    result = encode(arm64.link, d.a, bound, from, to, manner);
  } catch (e) {
    if (!(e instanceof ThrownDiagnostic)) throw e;
    result = e;
  }
  if (!(result instanceof ThrownDiagnostic)) {
    const bytes: Bytes = result[0];
    const end = arm64.pc + bytes.length;
    if (end > arm64.code.length) arm64.code.resize(end + 0x4000, 0);
    arm64.code.room.set(bytes, arm64.pc);
    arm64.pc = end;
  } else {
    const error = result.error;
    fail(arm64.link, error.message);
  }
  return r;
}

export function arm64ExtendSign(arm64: Arm64, mt: u8, r: u8): void {
  if (mt === I8 || mt === I16) {
    arm64Extend(arm64, mt, r, r);
    return;
  }
}

export function arm64Atomic(arm64: Arm64, d: Node): u8 {
  const log = LOG_OF_SIZE[d.x];
  const w = a64Wide(d.ty);
  const x: [u8, u8] = arm64Two(arm64, d.a, d.b);
  const p = x[0];
  const v = x[1];
  const new_ = d.op === CMPXCHG ? arm64Val(arm64, d.c, ARM64_NONE) : (d.c & 255) === NOP ? v : X16;
  const old = arm64Alloc(arm64, d.ty);
  const top = arm64Here(arm64);
  arm64Rr(arm64, (LDAXR | (log << 30)) >>> 0, old, p);
  if (d.op === CMPXCHG) {
    arm64Rrr(arm64, (w | SUB_REG | SETS_FLAGS | EXTENDS | (log << 13)) >>> 0, ZR, old, v);
    arm64Ins(arm64, B_COND | A64_NE | 96);
  } else if (new_ === X16) {
    arm64Rrr(arm64, (w | a64AluCode(d.c & 255)) >>> 0, X16, old, v);
  }
  arm64Rrr(arm64, (STLXR | (log << 30)) >>> 0, new_, p, X17);
  const again: u32 | null = aimed(CBZ | IF_NOT_ZERO | X17, arm64Here(arm64), top);
  arm64Ins(arm64, again!);
  arm64.free |= (bit(p) | bit(v) | bit(new_)) & arm64.pool;
  arm64ExtendSign(arm64, d.x, old);
  return old;
}

export function arm64LongDouble(arm64: Arm64, d: Node, from: u8, hint: u8): u8 {
  "use noinline";
  if (d.op === NEG || d.op === FABS) {
    const l = arm64Val(arm64, d.a, ARM64_NONE);
    arm64Release(arm64, l);
    const r = arm64Dst(arm64, F80, hint);
    arm64Mov(arm64, F80, r, l);
    arm64Rr(arm64, 0x9eae0000, X16, r);
    if (d.op === NEG) {
      arm64LogicalImm(arm64, EOR_REG, I64, X16, X16, -0x8000000000000000n);
    } else {
      arm64LogicalImm(arm64, AND_REG, I64, X16, X16, 0x7fffffffffffffffn);
    }
    arm64Rr(arm64, 0x9eaf0000, r, X16);
    return r;
  }
  if (d.op <= DIV) {
    arm64PassPair(arm64, d.a, d.b, V0);
  } else {
    arm64Into(arm64, arm64Low(arm64, d.a), from <= I64 ? X0 : V0);
  }
  const x2 = Math.min(d.ty, from);
  arm64CallHelper(
    arm64,
    d.op === ADD
      ? "__addtf3"
      : d.op === SUB
        ? "__subtf3"
        : d.op === MUL
          ? "__multf3"
          : d.op === DIV
            ? "__divtf3"
            : d.op === I2F && x2 === I32
              ? "__floatsitf"
              : d.op === I2F
                ? "__floatditf"
                : d.op === U2F
                  ? "__floatunditf"
                  : d.op === F2I && x2 === I32
                    ? "__fixtfsi"
                    : d.op === F2I
                      ? "__fixtfdi"
                      : d.op === F2U
                        ? "__fixunstfdi"
                        : x2 === F32 && from === F80
                          ? "__trunctfsf2"
                          : x2 === F32
                            ? "__extendsftf2"
                            : from === F80
                              ? "__trunctfdf2"
                              : "__extenddftf2",
  );
  const r = d.ty <= I64 ? X0 : V0;
  arm64Take(arm64, r);
  return r;
}

export function arm64CallSymbol(arm64: Arm64, g: u32): void {
  const l = arm64.link;
  const s = l.syms[g];
  if (l.indirect) {
    const slot = callSlot(l, g);
    const m = arm64PageOf(arm64, X16, i64(slot));
    arm64Load(arm64, I64, X16, m);
    arm64Rr(arm64, BLR, 0, X16);
    return;
  }
  if ((s.fl & G_DEFINED) !== 0 && s.addr !== 0n) {
    const to = int((s.addr - l.base) & 0xffffffffn);
    const call: u32 | null = aimed(BL, arm64Here(arm64), to);
    if (call !== null) {
      arm64Ins(arm64, call);
      return;
    }
    const m = arm64PageOf(arm64, X16, i64(to));
    arm64AddImm(arm64, I64, X16, X16, i64(m.disp));
    arm64Rr(arm64, BLR, 0, X16);
    return;
  }
  if (l.callsFar) {
    arm64.s.awaited.push([(arm64Here(arm64) | WANTS_ADDRESS) >>> 0, g]);
    arm64Ins(arm64, 0);
    arm64Ins(arm64, X16);
    arm64Rr(arm64, BLR, 0, X16);
    return;
  }
  arm64.s.awaited.push([arm64Here(arm64), g]);
  arm64Ins(arm64, 0);
}

export function arm64CallHelper(arm64: Arm64, name: string): void {
  const g = linkGlobal(arm64.link, bytesOf(name), true);
  arm64CallSymbol(arm64, g);
  arm64.free = arm64.pool;
}

/** From which any part of `size` bytes is within reach. */
export function arm64Near(arm64: Arm64, m: Mem, size: i32, byWayOf: u8): Mem {
  if (m.disp >= -0x100 && m.disp <= 0x100 - size) return m;
  arm64AddImm(arm64, I64, byWayOf, m.base, i64(m.disp));
  return arm64Mem(byWayOf, 0);
}

export function arm64MoveBytes(arm64: Arm64, to: Mem, from: Mem | null, size: i32, fill: u8): void {
  if (popcount32(size >>> 0) !== 1 || size > (from !== null ? 16 : 8)) {
    const x: Mem | null = from;
    from = x !== null ? arm64Near(arm64, x, size, X16) : null;
    to = arm64Near(arm64, to, size, X17);
  }
  const isZero = from === null && fill === 0 && size <= 32 && (size < 16 || (to.disp & 7) === 0);
  if (from === null && !isZero) arm64Rr(arm64, 0x4f00e400 | ((fill >> 5) << 16) | ((fill & 31) << 5), V31, 0);
  let at: i32 = 0;
  while (at < size) {
    const left = size - at;
    let holds = !isZero && left >= 32;
    if (holds) {
      const x: Mem | null = from;
      holds = ((to.disp | (x !== null ? x.disp : 0)) & 15) === 0;
    }
    if (holds) {
      const from2 = from;
      if (from2 !== null) arm64Pair(arm64, (STP_Q | LOADS_IT) >>> 0, 4, V30, V31, memPlus(from2, at));
      const first = from !== null ? V30 : V31;
      arm64Pair(arm64, STP_Q, 4, first, V31, memPlus(to, at));
      at += 32;
      continue;
    }
    if (isZero && left >= 16) {
      arm64Pair(arm64, STP_X, 3, ZR, ZR, memPlus(to, at));
      at += 16;
      continue;
    }
    const widest = isZero ? 3 : 4;
    let log: u32 = Math.min(log32(left >>> 0), widest);
    if (log < widest && at !== 0 && popcount32(left >>> 0) !== 1) {
      log++;
      at = size - (1 << log);
    }
    const ins = at5(STORES_OF_VECTORS, log);
    if (isZero) {
      arm64Access(arm64, (ins & 0xfbffffff) >>> 0, log & 255, ZR, memPlus(to, at));
    } else {
      const from2 = from;
      if (from2 !== null) arm64Access(arm64, (ins | LOADS_IT) >>> 0, log & 255, V31, memPlus(from2, at));
      arm64Access(arm64, ins, log & 255, V31, memPlus(to, at));
    }
    at += 1 << log;
  }
}

export function arm64Copy(arm64: Arm64, d: Node): void {
  const x = arm64N(arm64, d.a);
  const y = arm64N(arm64, d.b);
  if (x.op === LADDR && (arm64Var(arm64, x.a).fl & V_SAME) !== 0) return;
  if (d.c > 64) {
    arm64PassPair(arm64, d.a, d.b, X0);
    arm64MovImm(arm64, I32, X0 + 2, i64(d.c));
    arm64CallHelper(arm64, "memcpy");
    return;
  }
  let to: Mem;
  let from: Mem;
  if (arm64IsLeaf(x)) {
    from = arm64Flat(arm64, d.b);
    to = arm64Flat(arm64, d.a);
  } else if (arm64IsLeaf(y) || (((x.fl | y.fl) & F_CALL) === 0 && arm64Spare(arm64) > Math.min(nodeNeed(y) + 2, 4))) {
    to = arm64Flat(arm64, d.a);
    from = arm64Flat(arm64, d.b);
  } else {
    const x2: [u8, u8] = arm64Two(arm64, d.a, d.b);
    const l = x2[0];
    const r = x2[1];
    const next = arm64Mem(r, 0);
    to = arm64Mem(l, 0);
    from = next;
  }
  arm64MoveBytes(arm64, to, from, d.c | 0, 0);
  arm64Release(arm64, to.base);
  arm64Release(arm64, from.base);
}

export function arm64Zero(arm64: Arm64, d: Node): void {
  if (d.c > 128) {
    arm64Into(arm64, d.a, X0);
    arm64MovImm(arm64, I32, X0 + 1, 0n);
    arm64MovImm(arm64, I32, X0 + 2, i64(d.c));
    arm64CallHelper(arm64, "memset");
    return;
  }
  const m = arm64Flat(arm64, d.a);
  arm64MoveBytes(arm64, m, null, d.c | 0, d.b & 255);
  arm64Release(arm64, m.base);
}

export function arm64PassOnStack(arm64: Arm64, n: u32, place: u32, kept2: i32): void {
  "use noinline";
  const to = arm64Mem(SP, place & A_OFFSET);
  const d = arm64N(arm64, n);
  if (place >= A_COPY) {
    const from = kept2 !== 0 ? arm64Mem(arm64LoadAny(arm64, I64, ARM64_NONE, arm64Mem(FP, kept2)), 0) : arm64Flat(arm64, d.a);
    arm64MoveBytes(arm64, to, from, arm64N(arm64, d.b).b | 0, 0);
    arm64Release(arm64, from.base);
    return;
  }
  const v = kept2 !== 0 ? arm64LoadAny(arm64, d.ty, ARM64_NONE, arm64Mem(FP, kept2)) : arm64ValOrZero(arm64, n);
  arm64Store(arm64, [d.ty, U8, U16, 0][(0 + Math.trunc(place / A_BYTE)) & 3], to, v);
  arm64Release(arm64, v);
}

export function arm64PassInTurns(arm64: Arm64, first: u32, count: u32, calls: u32, onStack: boolean): void {
  const base = arm64.s.order.length;
  for (let i = 0; i < count; i++) {
    const n = arm64X(arm64, first + i * 2);
    const place = arm64X(arm64, first + i * 2 + 1);
    const x = arm64N(arm64, n);
    let kept2: i32 = 0;
    if ((x.fl & F_CALL) !== 0) {
      calls--;
      if (calls === 0 && place < A_STACK && !onStack) {
        arm64Into(arm64, n, argReg(place));
        kept2 = IS_THERE;
      } else {
        const r = arm64Val(arm64, x.op === IR_OPAQUE ? x.a : n, ARM64_NONE);
        kept2 = arm64SpillReg(arm64, x.ty, r).disp;
      }
    }
    arm64.s.order.push(u64(kept2 >>> 0));
  }
  for (let turn = 0; turn < 3; turn++) {
    for (let i = 0; i < count; i++) {
      const n = arm64X(arm64, first + i * 2);
      const place = arm64X(arm64, first + i * 2 + 1);
      const x = arm64N(arm64, n);
      const kept2 = int(arm64.s.order[base + i] & 0xffffffffn) | 0;
      if (place >= A_STACK) {
        if (turn === 0) {
          arm64PassOnStack(arm64, n, place, kept2);
        }
      } else if (kept2 === 0 && turn === 2 - bitOf(x.fl >= 32)) {
        arm64Into(arm64, arm64Low(arm64, n), argReg(place));
      } else if (kept2 !== 0 && kept2 !== IS_THERE && turn === 2) {
        arm64LoadAny(arm64, x.ty, argReg(place), arm64Mem(FP, kept2));
      }
    }
  }
  truncate(arm64.s.order, base);
}
