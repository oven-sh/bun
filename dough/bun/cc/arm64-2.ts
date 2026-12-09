// Made by tools/from-rust/cc.sh.
import { ctz64, i64, int, popcount64, u64, wrapI64, wrapU64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { twoBytes } from "../rust/buf.ts";
import { at5 } from "../rust/lists.ts";
import { trailingOnesI64, unsignedAbsI64 } from "../rust/integers.ts";
import { ADD, ADD_REG, AND, ARM64_NONE, ASIDE, BSWAP, CALL, CMP, CONST, CSINC } from "./constants.ts";
import {
  EXT,
  EXTENDS,
  FP,
  F_CALL,
  GADDR,
  G_FUNC,
  G_IMPORT,
  G_LOCAL,
  I32,
  I64,
  INVERTS,
  IR_COMMA,
  IR_NOT,
  IR_SHL,
  IR_SHR,
  LADDR,
  LOAD,
} from "./constants-2.ts";
import {
  MADD,
  MUL,
  NEG,
  NOREG,
  OR,
  ORDERED,
  POSTSET,
  SAR,
  SBFM,
  SCALES,
  SELECT,
  SETVAR,
  SEXT,
  SLOTS,
  SMADDL,
  STORE,
  SUB,
  SUBTRACTS_PRODUCT,
  SUB_REG,
  SXTW,
} from "./constants-3.ts";
import { THEN_ADDS, TRUNC, U16, U8, UBFM, UMADDL, UXTW, UXTX, VAR, WANTS_ADDRESS, WIDE, X17, XOR, ZEXT, ZR } from "./constants-4.ts";
import { Arm64, Arm64Access } from "./records.ts";
import { Mem, Node } from "./records-4.ts";
import { MT_SIZE } from "./tables.ts";
import { LOADS_TO_64_BITS, LOG_OF_SIZE } from "./tables-3.ts";
import { nodeImm, nodeNeed } from "./ir.ts";
import { arm } from "./expr-4.ts";
import {
  arm64Access,
  arm64AddImm,
  arm64Alloc,
  arm64Bitfield,
  arm64Crowds,
  arm64Dst,
  arm64Extend,
  arm64Here,
  arm64Ins,
  arm64IsLeaf,
  arm64Load,
  arm64LoadAny,
  arm64Low,
  arm64Mem,
  arm64Mov,
  arm64MovImm,
  arm64MoveAll,
  arm64N,
  arm64Narrow,
  arm64PageOf,
  arm64Release,
  arm64ReleaseAddress,
  arm64Rr,
  arm64Rrr,
  arm64SpillReg,
  arm64Store,
  arm64Var,
  bit,
  memPlus,
} from "./arm64.ts";
import { arm64ApplyImm, arm64Compare, arm64Effect, arm64SetVar, arm64Shift } from "./arm64-3.ts";
import { arm64ValRare } from "./arm64-4.ts";
import { arm64Call } from "./arm64-5.ts";
import { a64AluCode, a64BitsOf, a64Wide } from "./a64.ts";
import { areaOf, placeBeside } from "./link.ts";
import { bump, finalAddress, hasAddressToCome, linkSlot } from "./link-2.ts";

export function arm64Constant(arm64: Arm64, n: u32): i64 | null {
  "use inline";
  const d = arm64N(arm64, n);
  return d.op === CONST ? nodeImm(d) : null;
}

export function arm64ValOrZero(arm64: Arm64, n: u32): u8 {
  "use inline";
  if (arm64Constant(arm64, n) === 0n) return ZR;
  return arm64Val(arm64, n, ARM64_NONE);
}

export function arm64Two(arm64: Arm64, a: u32, b: u32): [u8, u8] {
  "use inline";
  return arm64TwoFor(arm64, a, b, ARM64_NONE, ARM64_NONE);
}

/** The hints are no variables. */
export function arm64TwoFor(arm64: Arm64, a: u32, b: u32, ahint: u8, bhint: u8): [u8, u8] {
  const x = arm64N(arm64, a);
  const y = arm64N(arm64, b);
  if (arm64IsLeaf(y)) {
    const l = arm64Val(arm64, a, ahint);
    return [l, arm64Val(arm64, b, bhint)];
  }
  if (!arm64IsLeaf(x) && ((x.fl & F_CALL) !== 0 || ((y.fl & F_CALL) === 0 && nodeNeed(x) >= nodeNeed(y))))
    return arm64OneAfterAnother(arm64, [a, ahint], [b, bhint]);
  const x2: [u8, u8] = arm64OneAfterAnother(arm64, [b, bhint], [a, ahint]);
  const r = x2[0];
  const l = x2[1];
  return [l, r];
}

export function arm64OneAfterAnother(arm64: Arm64, given: [u32, u8], given2: [u32, u8]): [u8, u8] {
  const a = given[0];
  const ahint = given[1];
  const b = given2[0];
  const bhint = given2[1];
  const l = arm64Val(arm64, a, ahint);
  if (!arm64Crowds(arm64, arm64N(arm64, b), l)) return [l, arm64Val(arm64, b, bhint)];
  const ty = arm64N(arm64, a).ty;
  const s = arm64SpillReg(arm64, ty, l);
  const r = arm64Val(arm64, b, bhint);
  return [arm64LoadAny(arm64, ty, ahint, s), r];
}

/** Computes both into the registers from `first` on, for a call. */
export function arm64PassPair(arm64: Arm64, a: u32, b: u32, first: u8): void {
  const x: [u8, u8] = arm64TwoFor(arm64, a, b, first, first + 1);
  const l = x[0];
  const r = x[1];
  const all: Bytes[] = [twoBytes(first, l), twoBytes(first + 1, r)];
  arm64MoveAll(arm64, arm64N(arm64, a).ty, all, 0, 2);
}

export function arm64Global(arm64: Arm64, d: Node, hint: u8): Mem {
  const off: i64 = nodeImm(d);
  const s = arm64.link.syms[d.a].copy();
  const base = arm64.link.base;
  const inside = s.addr !== 0n && (s.fl & G_IMPORT) === 0;
  const t = arm64Dst(arm64, I64, hint);
  if ((s.fl & G_FUNC) === 0 && inside) {
    const place: u32 | null = placeBeside(arm64.link, d.a, off);
    if (place !== null) return arm64PageOf(arm64, t, i64(place));
  }
  const l = arm64.link;
  let slot: u32 = 0;
  let address: u64 = s.addr;
  if (l.indirect && hasAddressToCome(l, d.a)) {
    slot = bump(l, SLOTS, 8n, 8n);
    l.pending.push([slot, d.a]);
  } else if (l.indirect) {
    address = finalAddress(l, d.a);
  } else if ((!inside || areaOf(int((s.addr - base) & 0xffffffffn)) === ASIDE) && (s.fl & (G_FUNC | G_LOCAL)) !== (G_FUNC | G_LOCAL)) {
    slot = linkSlot(l, d.a);
  }
  if (slot !== 0) {
    const m = arm64PageOf(arm64, t, i64(slot));
    arm64Load(arm64, I64, t, m);
  } else if (wrapU64(address - base) < 0x80000000n) {
    const m = arm64PageOf(arm64, t, wrapI64(address - base));
    arm64AddImm(arm64, I64, t, t, i64(m.disp));
  } else if (l.indirect) {
    arm64MovImm(arm64, I64, t, wrapI64(address));
  } else {
    arm64.s.awaited.push([(arm64Here(arm64) | WANTS_ADDRESS) >>> 0, d.a]);
    arm64Ins(arm64, 0);
    arm64Ins(arm64, t);
  }
  if (unsignedAbsI64(off) >= 0x20000000n) {
    arm64AddImm(arm64, I64, t, t, off);
    return arm64Mem(t, 0);
  }
  return arm64Mem(t, int(off & 0xffffffffn) | 0);
}

/** The register and the amount of `p++`. */
export function arm64Step(arm64: Arm64, d: Node): [u8, i64] | null {
  const y = arm64N(arm64, d.b);
  const r = arm64Var(arm64, d.a).reg;
  const x: i64 | null = arm64Constant(arm64, y.b);
  if (x === null) return null;
  return r !== NOREG && y.op === ADD && arm64N(arm64, y.a).op === VAR ? [r, x] : null;
}

/** A register and a displacement. */
export function arm64Flat(arm64: Arm64, n: u32): Mem {
  const d = arm64N(arm64, n);
  switch (d.op) {
    case LADDR: {
      return arm64Mem(FP, (arm64Var(arm64, d.a).off + (d.b | 0)) | 0);
    }
    case GADDR: {
      return arm64Global(arm64, d, ARM64_NONE);
    }
    case ADD: {
      const c: i64 | null = arm64Constant(arm64, d.b);
      if (c !== null && c >= -0x20000000n && c < 0x20000000n) return memPlus(arm64Flat(arm64, d.a), int(c & 0xffffffffn) | 0);
      break;
    }
    case POSTSET: {
      const x: [u8, i64] | null = arm64Step(arm64, d);
      if (x !== null && x[1] >= -255n && x[1] < 0x100n) {
        const r = x[0];
        const c: i64 = x[1];
        arm64AddImm(arm64, I64, r, r, c);
        return arm64Mem(r, int(-c & 0xffffffffn) | 0);
      }
      break;
    }
  }
  return arm64Mem(arm64Val(arm64, n, ARM64_NONE), 0);
}

/** For accesses of type `mt`. */
export function arm64Addr(arm64: Arm64, n: u32, mt: u8): Mem {
  "use inline";
  const d = arm64N(arm64, n);
  if (d.op === ADD && arm64N(arm64, d.b).op !== CONST) return arm64Indexed(arm64, d, LOG_OF_SIZE[mt]);
  return arm64Flat(arm64, n);
}

/** For one access. */
export function arm64AddrOnce(arm64: Arm64, n: u32, mt: u8): Mem {
  "use inline";
  const d = arm64N(arm64, n);
  if (d.op === POSTSET) {
    const x: [u8, i64] | null = arm64Step(arm64, d);
    if (x !== null && x[1] >= -0x100n && x[1] < 0x100n) {
      const r = x[0];
      const c: i64 = x[1];
      const base = arm64Mem(r, int(c & 0xffffffffn) | 0);
      return new Mem(base.base, base.index, THEN_ADDS, base.disp);
    }
  }
  return arm64Addr(arm64, n, mt);
}

/** The operand, how it is extended, and by how much it is shifted. */
export function arm64Scaled(arm64: Arm64, n: u32): [u32, u32, u32] {
  let n2: u32 = n;
  let shift: u32 = 0;
  if (arm64N(arm64, n2).op === IR_SHL) {
    const c: i64 | null = arm64Constant(arm64, arm64N(arm64, n2).b);
    if (c !== null) {
      n2 = arm64N(arm64, n2).a;
      shift = int(c & 0xffffffffn) & 63;
    }
  }
  const x = arm64N(arm64, n2).op;
  if (x === SEXT && shift <= 4) return [arm64Low(arm64, arm64N(arm64, n2).a), SXTW, shift];
  if (x === ZEXT && shift <= 4) return [arm64Low(arm64, arm64N(arm64, n2).a), UXTW, shift];
  return [n2, UXTX, shift];
}

export function arm64Indexed(arm64: Arm64, d: Node, log: u32): Mem {
  let a: u32 = d.a;
  let b: u32 = d.b;
  const isIndex = (n: u32): boolean => {
    const x = arm64N(arm64, n).op;
    if (x === IR_SHL || x === SEXT || x === ZEXT) return true;
    return false;
  };
  let holds = isIndex(a) && !isIndex(b);
  if (!holds) {
    const x2 = arm64N(arm64, b).op;
    holds = x2 === LADDR || x2 === GADDR;
  }
  if (holds) {
    const old = a;
    a = b;
    b = old;
  }
  const x: [u32, u32, u32] = arm64Scaled(arm64, b);
  const x2 = arm64N(arm64, a);
  const b2 = x[0];
  const extension = x[1];
  const shift = x[2];
  let m: Mem;
  let index: u8;
  if (x2.op === LADDR || x2.op === GADDR) {
    index = arm64Val(arm64, b2, ARM64_NONE);
    m = arm64Flat(arm64, a);
  } else {
    let disp: i32 = 0;
    if (x2.op === ADD) {
      const c: i64 | null = arm64Constant(arm64, x2.b);
      if (c !== null && c >= -0x20000000n && c < 0x20000000n) {
        a = x2.a;
        disp = int(c & 0xffffffffn) | 0;
      }
    }
    let base: u8;
    const x3: [u8, u8] = arm64Two(arm64, a, b2);
    const lhs = x3[0];
    const lhs2 = x3[1];
    base = lhs;
    index = lhs2;
    m = arm64Mem(base, disp);
  }
  if (m.disp === 0 && (shift === 0 || shift === log)) {
    const how = (extension | (shift !== 0 ? SCALES : 0)) & 0xffff;
    return new Mem(m.base, index, how, m.disp);
  }
  arm64Release(arm64, m.base);
  arm64Release(arm64, index);
  const t = arm64Alloc(arm64, I64);
  const how = extension === UXTX ? 0 : (EXTENDS | extension) >>> 0;
  arm64Rrr(arm64, (WIDE | ADD_REG | how | (shift << 10)) >>> 0, t, m.base, index);
  return arm64Mem(t, m.disp);
}

export function arm64AddrVal(arm64: Arm64, a: u32, b: u32, mt: u8, once: boolean): Arm64Access {
  const x = arm64N(arm64, a);
  const y = arm64N(arm64, b);
  const addr = (g: Arm64): Mem => {
    if (once) return arm64AddrOnce(g, a, mt);
    return arm64Addr(g, a, mt);
  };
  if (arm64IsLeaf(y)) {
    const m = addr(arm64);
    const v = arm64ValOrZero(arm64, b);
    return new Arm64Access(m, v);
  }
  if ((x.fl & F_CALL) !== 0) {
    const x2: [u8, u8] = arm64OneAfterAnother(arm64, [a, ARM64_NONE], [b, ARM64_NONE]);
    const p = x2[0];
    const v = x2[1];
    return new Arm64Access(arm64Mem(p, 0), v);
  }
  const v = arm64Val(arm64, b, ARM64_NONE);
  if (!arm64Crowds(arm64, x, v)) return new Arm64Access(addr(arm64), v);
  const s = arm64SpillReg(arm64, y.ty, v);
  const m = addr(arm64);
  const v2 = arm64LoadAny(arm64, y.ty, ARM64_NONE, s);
  return new Arm64Access(m, v2);
}

/** Where a value lies of which a part may be read in place of the whole. */
export function arm64InMemory(arm64: Arm64, x: Node, mt: u8): Mem | null {
  if (x.op === LOAD && x.c !== ORDERED) {
    const m = arm64AddrOnce(arm64, x.a, mt);
    arm64ReleaseAddress(arm64, m);
    return m;
  }
  return x.op === VAR && arm64Var(arm64, x.a).reg === NOREG ? arm64Mem(FP, arm64Var(arm64, x.a).off) : null;
}

export function arm64Val(arm64: Arm64, n: u32, hint: u8): u8 {
  "use inline";
  const d = arm64N(arm64, n);
  if (d.op === VAR && arm64Var(arm64, d.a).reg !== NOREG) return arm64Var(arm64, d.a).reg;
  return arm64Compute(arm64, n, hint);
}

export function arm64Unary(arm64: Arm64, ins: u32, ty: u8, a: u32, hint: u8): u8 {
  const l = arm64Val(arm64, a, ARM64_NONE);
  arm64Release(arm64, l);
  const r = arm64Dst(arm64, ty, hint);
  arm64Rr(arm64, ins, r, l);
  return r;
}

export function arm64Binary(arm64: Arm64, ins: u32, ty: u8, a: u32, b: u32, hint: u8): u8 {
  const x: [u8, u8] = arm64Two(arm64, a, b);
  const l = x[0];
  const r = x[1];
  arm64Release(arm64, l);
  arm64Release(arm64, r);
  const t = arm64Dst(arm64, ty, hint);
  arm64Rrr(arm64, ins, t, l, r);
  return t;
}

export function arm64Bits(arm64: Arm64, ins: u32, ty: u8, a: u32, immr: u32, imms: u32, hint: u8): u8 {
  const ins2 = (a64Wide(ty) | (a64Wide(ty) >>> 9) | ins | (immr << 16) | (imms << 10)) >>> 0;
  return arm64Unary(arm64, ins2, ty, arm64Low(arm64, a), hint);
}

export function arm64Compute(arm64: Arm64, n: u32, hint: u8): u8 {
  const d = arm64N(arm64, n);
  {
    arm: {
      switch (d.op) {
        case VAR: {
          return arm64LoadAny(arm64, d.x, hint, arm64Mem(FP, arm64Var(arm64, d.a).off));
        }
        case LOAD: {
          if (d.c !== ORDERED) {
            const m = arm64AddrOnce(arm64, d.a, d.x);
            arm64ReleaseAddress(arm64, m);
            return arm64LoadAny(arm64, d.x, hint, m);
          }
          break;
        }
        case CONST: {
          const r = arm64Dst(arm64, d.ty, hint);
          arm64MovImm(arm64, d.ty, r, nodeImm(d));
          return r;
        }
        case LADDR: {
          const r = arm64Dst(arm64, I64, hint);
          const m = arm64Flat(arm64, n);
          arm64AddImm(arm64, I64, r, FP, i64(m.disp));
          return r;
        }
        case GADDR: {
          const m = arm64Global(arm64, d, hint);
          if (m.disp !== 0) arm64AddImm(arm64, I64, m.base, m.base, i64(m.disp));
          return m.base;
        }
        case ADD:
        case SUB:
        case AND:
        case OR:
        case XOR: {
          if (d.ty <= I64) return arm64Arithmetic(arm64, d, hint);
          break;
        }
        case 22:
        case 23:
        case 24:
        case 25:
        case 26: {
          return arm64Shift(arm64, d, hint);
        }
        case CALL: {
          return arm64Call(arm64, d);
        }
        case SETVAR: {
          return arm64SetVar(arm64, d, true, hint);
        }
        case CMP: {
          const cc = arm64Compare(arm64, d);
          const r = arm64Dst(arm64, I32, hint);
          arm64Rrr(arm64, CSINC | ((cc ^ 1) << 12), r, ZR, ZR);
          return r;
        }
        case EXT: {
          const a = arm64Narrow(arm64, d.x, d.a);
          const x = arm64N(arm64, a);
          if (x.op <= LOAD && MT_SIZE[x.x] >= MT_SIZE[d.x]) {
            const m: Mem | null = arm64InMemory(arm64, x, d.x);
            if (m !== null) return arm64LoadAny(arm64, d.x, hint, m);
          }
          const l = arm64Val(arm64, a, ARM64_NONE);
          arm64Release(arm64, l);
          const r = arm64Dst(arm64, I32, hint);
          arm64Extend(arm64, d.x, r, l);
          return r;
        }
        case SEXT: {
          const x = arm64N(arm64, arm64Low(arm64, d.a));
          const mt = Math.min(x.x, I32);
          const m: Mem | null = arm64InMemory(arm64, x, mt);
          if (m !== null) {
            const r = arm64Dst(arm64, I64, hint);
            arm64Access(arm64, at5(LOADS_TO_64_BITS, mt), LOG_OF_SIZE[mt], r, m);
            return r;
          }
          return arm64Bits(arm64, SBFM, I64, d.a, 0, 31, hint);
        }
        case ZEXT: {
          const x2 = arm64N(arm64, d.a).op;
          let x: boolean;
          switch (x2) {
            case VAR:
            case LOAD:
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
            case NEG:
            case IR_NOT:
            case CMP:
            case EXT:
            case TRUNC:
            case SELECT:
            case BSWAP: {
              x = true;
              break;
            }
            default: {
              x = false;
            }
          }
          if (x) return arm64Val(arm64, d.a, hint);
          break arm;
        }
        case TRUNC: {
          break arm;
        }
        case STORE: {
          if (d.c !== ORDERED) {
            const x = arm64AddrVal(arm64, d.a, d.b, d.x, true);
            const m = x.m;
            const v = x.v;
            arm64Store(arm64, d.x, m, v);
            arm64ReleaseAddress(arm64, m);
            if (v === ZR) return arm64Val(arm64, d.b, hint);
            return v;
          }
          break;
        }
        case IR_COMMA: {
          arm64Effect(arm64, d.a);
          return arm64Val(arm64, d.b, hint);
        }
      }
      return arm64ValRare(arm64, n, d, hint);
    }
    const m: Mem | null = arm64InMemory(arm64, arm64N(arm64, d.a), I32);
    if (m !== null) return arm64LoadAny(arm64, I32, hint, m);
    const l = arm64Val(arm64, d.a, ARM64_NONE);
    arm64Release(arm64, l);
    const r = arm64Dst(arm64, I32, hint);
    arm64Mov(arm64, I32, r, l);
    return r;
  }
}

/** What an instruction can do to its second operand on the way: the node that is left, and the bits that say so. */
export function arm64Second(arm64: Arm64, ty: u8, isLogical: boolean, n: u32): [u32, u32] {
  const d = arm64N(arm64, n);
  if (ty === I64 && !isLogical) {
    const x: [u32, u32, u32] = arm64Scaled(arm64, n);
    const inner = x[0];
    const extension = x[1];
    const shift = x[2];
    if (extension !== UXTX) return [inner, (EXTENDS | extension | (shift << 10)) >>> 0];
  }
  if (d.op >= 22 && d.op <= 24) {
    const c: i64 | null = arm64Constant(arm64, d.b);
    if (c !== null) {
      const amount = (int(c & 0xffffffffn) & (a64BitsOf(ty) - 1)) >>> 0;
      return [arm64Low(arm64, d.a), (((d.op - IR_SHL) << 22) | (amount << 10)) >>> 0];
    }
  }
  if (d.op === IR_NOT && isLogical) return [arm64Low(arm64, d.a), INVERTS];
  return [n, 0];
}

/** The factors, and the instruction that adds their product to something. */
export function arm64Product(arm64: Arm64, d: Node): [[u32, u32], u32] {
  const x = arm64N(arm64, d.a);
  const y = arm64N(arm64, d.b);
  if (x.op === SEXT || x.op === ZEXT) {
    const ins = x.op === SEXT ? SMADDL : UMADDL;
    if (y.op === x.op) return [[arm64Low(arm64, x.a), arm64Low(arm64, y.a)], ins];
    const fits = (c: i64): boolean => c === (x.op === SEXT ? i64(int(c & 0xffffffffn) | 0) : i64(int(c & 0xffffffffn)));
    const x2: i64 | null = arm64Constant(arm64, d.b);
    if (x2 !== null && fits(x2)) return [[arm64Low(arm64, x.a), d.b], ins];
  }
  return [[arm64Low(arm64, d.a), arm64Low(arm64, d.b)], (a64Wide(d.ty) | MADD) >>> 0];
}

export function arm64Multiply(arm64: Arm64, d: Node, hint: u8): u8 {
  const c: i64 | null = arm64Constant(arm64, d.b);
  if (c !== null && c >= 3n && (popcount64(wrapU64(wrapI64(c - 1n))) === 1 || trailingOnesI64(c) === popcount64(wrapU64(c)))) {
    const l = arm64Val(arm64, arm64Low(arm64, d.a), ARM64_NONE);
    arm64Release(arm64, l);
    const r = arm64Dst(arm64, d.ty, hint);
    if (popcount64(wrapU64(wrapI64(c - 1n))) === 1) {
      const shift = ctz64(wrapU64(wrapI64(c - 1n)));
      arm64Rrr(arm64, (a64Wide(d.ty) | ADD_REG | (shift << 10)) >>> 0, r, l, l);
    } else {
      const shift = popcount64(wrapU64(c));
      const bits = a64BitsOf(d.ty);
      arm64Bitfield(arm64, UBFM, d.ty, X17, l, bits - shift, bits - 1 - shift);
      arm64Rrr(arm64, (a64Wide(d.ty) | SUB_REG) >>> 0, r, X17, l);
    }
    return r;
  }
  const x: [[u32, u32], u32] = arm64Product(arm64, d);
  const p = x[0][0];
  const q = x[0][1];
  const ins = x[1];
  return arm64Binary(arm64, (ins | (ZR << 10)) >>> 0, d.ty, p, q, hint);
}

export function arm64AddProduct(arm64: Arm64, d: Node, a: u32, product: Node, hint: u8): u8 | null {
  const x: [[u32, u32], u32] = arm64Product(arm64, product);
  const p = x[0][0];
  const q = x[0][1];
  const ins = x[1];
  let l: u8;
  let x2: u8;
  let y: u8;
  if (arm64IsLeaf(arm64N(arm64, a))) {
    const x3: [u8, u8] = arm64Two(arm64, p, q);
    const lhs = x3[0];
    const lhs2 = x3[1];
    x2 = lhs;
    y = lhs2;
    l = arm64Val(arm64, a, ARM64_NONE);
  } else if (arm64IsLeaf(arm64N(arm64, p)) && arm64IsLeaf(arm64N(arm64, q))) {
    l = arm64Val(arm64, a, ARM64_NONE);
    const x3: [u8, u8] = arm64Two(arm64, p, q);
    const lhs = x3[0];
    const lhs2 = x3[1];
    x2 = lhs;
    y = lhs2;
  } else {
    return null;
  }
  arm64.free |= (bit(l) | bit(x2) | bit(y)) & arm64.pool;
  const r = arm64Dst(arm64, d.ty, hint);
  const sign = d.op === SUB ? SUBTRACTS_PRODUCT : 0;
  arm64Rrr(arm64, (ins | sign | (l << 10)) >>> 0, r, x2, y);
  return r;
}

export function arm64Arithmetic(arm64: Arm64, d: Node, hint: u8): u8 {
  const a = arm64Low(arm64, d.a);
  const b = arm64Low(arm64, d.b);
  let a2: u32 = a;
  let b2: u32 = b;
  const ins = a64AluCode(d.op);
  const isLogical = d.op >= AND;
  const c: i64 | null = arm64Constant(arm64, b2);
  if (c !== null) {
    const x = arm64N(arm64, a2);
    if (d.op === AND && c > 0n && trailingOnesI64(c) === popcount64(wrapU64(c))) {
      const width = popcount64(wrapU64(c));
      if (x.op === IR_SHR || x.op === SAR) {
        const shift: i64 | null = arm64Constant(arm64, x.b);
        if (shift !== null && shift >= 0n && shift < 64n && int(shift & 0xffffffffn) + width <= a64BitsOf(x.ty)) {
          const shift2 = int(shift & 0xffffffffn);
          return arm64Bits(arm64, UBFM, x.ty, x.a, shift2, shift2 + width - 1, hint);
        }
      }
      const mt = width === 8 ? U8 : U16;
      if ((width === 8 || width === 16) && x.op <= LOAD && MT_SIZE[x.x] >= MT_SIZE[mt]) {
        const m: Mem | null = arm64InMemory(arm64, x, mt);
        if (m !== null) return arm64LoadAny(arm64, mt, hint, m);
      }
    }
    const l = arm64Val(arm64, a2, ARM64_NONE);
    arm64Release(arm64, l);
    const r = arm64Dst(arm64, d.ty, hint);
    arm64ApplyImm(arm64, d.op, d.ty, r, l, c);
    return r;
  }
  const isWhole = (n: u32, op: u8): boolean => arm64N(arm64, n).op === op && arm64N(arm64, n).ty === d.ty;
  if (!isLogical) {
    if (d.op === ADD && isWhole(a2, MUL) && !isWhole(b2, MUL)) {
      const old = a2;
      a2 = b2;
      b2 = old;
    }
    if (isWhole(b2, MUL)) {
      const r: u8 | null = arm64AddProduct(arm64, d, a2, arm64N(arm64, b2), hint);
      if (r !== null) return r;
    }
  }
  const second = (g: Arm64, n: u32): [u32, u32] => {
    if (arm64N(g, n).ty === d.ty) return arm64Second(g, d.ty, isLogical, n);
    return [n, 0];
  };
  let how: u32;
  const x: [u32, u32] = second(arm64, b2);
  const lhs = x[0];
  const lhs2 = x[1];
  b2 = lhs;
  how = lhs2;
  if (how === 0 && d.op !== SUB) {
    let other: u32;
    const x2: [u32, u32] = second(arm64, a2);
    const lhs3 = x2[0];
    const lhs4 = x2[1];
    other = lhs3;
    how = lhs4;
    if (how !== 0) {
      a2 = b2;
      b2 = other;
    } else {
      a2 = other;
    }
  }
  return arm64Binary(arm64, (a64Wide(d.ty) | ins | how) >>> 0, d.ty, a2, b2, hint);
}
