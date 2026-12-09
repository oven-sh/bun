// Made by tools/from-rust/cc.sh.
import { bitOf, bitsOf, i64, int, rawEquals, rawOf, u64, wrapI64, wrapU64 } from "dough";
import { bytesOf, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Wide } from "../rust/wide.ts";
import { floatAbs, unsignedAbsI64, wrappingDivI64, wrappingRemI64 } from "../rust/integers.ts";
import { ADD, AND, ATOMIC, BITCAST, CMP, CONST, C_AE, C_B, C_BE, C_EQ, C_GE, C_GT, C_LE, C_LT, C_NE, DIV } from "./constants.ts";
import {
  F2F,
  F32,
  F80,
  FCONST,
  FN_STRICT,
  F_SIDE,
  F_TRAP,
  F_VOL,
  GADDR,
  HIDES,
  I32,
  I64,
  INHERITED,
  IR_COMMA,
  IR_SHL,
  IR_SHR,
  LADDR,
  LOAD,
} from "./constants-2.ts";
import { MOD, MUL, MULHI, NOP, OR, ORDERED, READS_CONSTANT, SAR, SETVAR, STORE, SUB } from "./constants-3.ts";
import {
  T_INT,
  UDIV,
  UMOD,
  UMULHI,
  VAR,
  V_ADDR,
  V_ESCAPES,
  V_VOLATILE,
  XOR,
  X_BITFIELD,
  X_MADE_HERE,
  X_NO_LVALUE,
  X_TEMP,
} from "./constants-4.ts";
import { Arch } from "./records.ts";
import { Convention, Ex, ExKind } from "./records-2.ts";
import { LongDouble, Node } from "./records-4.ts";
import { Tu, TypesMember } from "./records-7.ts";
import { BYTES___ATOMIC__STORE__N, BYTES___BUN__CC__FETCH__UPDATE, BYTES___BUN__CC__UPDATE__FETCH } from "./literals-2.ts";
import { MT_SIZE } from "./tables.ts";
import { FORMAT_QUADRUPLE, SPELL } from "./tables-2.ts";
import { PREC } from "./tables-3.ts";
import { isOutsideOfCode } from "./stmt.ts";
import { applyGeneric, keptValue } from "./intrinsic-generic.ts";
import { uVecAddNode } from "./util.ts";
import { nodeImm, vtOf } from "./ir.ts";
import {
  longDoubleFormat,
  longDoubleFromF64,
  longDoubleMul,
  longDoubleToBytes,
  longDoubleToF32,
  longDoubleToF64,
  longDoubleToInteger,
} from "./float.ts";
import { knownLongDouble } from "./init.ts";
import { noteCall, stash } from "./expr-2.ts";
import { cast, discard } from "./expr-3.ts";
import { addressOf } from "./expr-4.ts";
import { targetDefaultNanIsNegative } from "./target.ts";
import { withoutAtomic } from "./types.ts";
import { areaNear, symbolAt } from "./link.ts";
import { mayBeNull } from "./link-2.ts";

export function rvx(n: u32, ty: u32): Ex {
  "use inline";
  return new Ex(n, ty, 0, 0, ExKind.E_RV, 0, 0, 0);
}

export function memx(n: u32, ty: u32): Ex {
  "use inline";
  return new Ex(n, ty, 0, 0, ExKind.E_MEM, 0, 0, 0);
}

/** With a sign or without. */
export function has64Bits(v: Wide): boolean {
  return !v.isLess(new Wide(0x8000000000000000n, 0xffffffffffffffffn)) && !new Wide(0xffffffffffffffffn, 0n).isLess(v);
}

/** The result is the same however numbers are rounded, and raises nothing. */
export function isExact(op: u8, ty: u8, x: raw64, y: raw64): boolean {
  const isProduct = (a: raw64, b: raw64, ofBoth: raw64): boolean => {
    const a2 = longDoubleFromF64(FORMAT_QUADRUPLE, a);
    const b2 = longDoubleFromF64(FORMAT_QUADRUPLE, b);
    const ofBoth2 = longDoubleFromF64(FORMAT_QUADRUPLE, ofBoth);
    return isSame(longDoubleToBytes(longDoubleMul(a2, b2)), longDoubleToBytes(ofBoth2));
  };
  let v: raw64;
  let isExact: boolean;
  switch (op) {
    case ADD: {
      v = x + y;
      isExact = rawEquals(x + y - x, y) && rawEquals(x + y - y, x) && !rawEquals(x, -y);
      break;
    }
    case SUB: {
      v = x - y;
      isExact = rawEquals(x - y - x, -y) && rawEquals(x - y + y, x) && !rawEquals(x, y);
      break;
    }
    case MUL: {
      v = x * y;
      isExact = isProduct(x, y, x * y);
      break;
    }
    default: {
      v = x / y;
      isExact = isProduct(x / y, y, x);
    }
  }
  return isExact && floatAbs(v) < Infinity && floatAbs(y) < Infinity && (ty !== F32 || rawEquals(+Math.fround(v), v));
}

export function pair(n: u32, aux: u32, ty: u32): Ex {
  const base = rvx(n, (ty & 0xfffffffc) >>> 0);
  return new Ex(base.n, base.ty, aux, base.path, ExKind.E_PAIR, base.fl, base.bfo, base.bfw);
}

export function hasOnlyReadConstants(folds: u32, before: u32): boolean {
  return folds % READS_CONSTANT === before % READS_CONSTANT;
}

export function exIsOnlyValue(ex: Ex): boolean {
  "use inline";
  return (ex.fl & X_NO_LVALUE) !== 0 || (ex.fl & (X_TEMP | X_MADE_HERE)) === X_TEMP;
}

export function exprMemberAt(n: u32, ty: u32, m: TypesMember): Ex {
  "use inline";
  return new Ex(n, ty, m.unit, HIDES, ExKind.E_MEM, m.isBf ? X_BITFIELD : 0, m.bfo, m.bfw);
}

export function prec(k: u8): u8 {
  "use inline";
  return PREC[k];
}

/** Of the same size. */
export function asInteger(mt: u8): u8 {
  if (mt >= F32) return mt - 2;
  return mt;
}

export function foldCmp(cc: u8, ty: u8, a: i64, b: i64): boolean {
  let ua: u64;
  let ub: u64;
  if (ty === I32) {
    ua = u64(int(a & 0xffffffffn));
    ub = u64(int(b & 0xffffffffn));
  } else {
    ua = wrapU64(a);
    ub = wrapU64(b);
  }
  switch (cc) {
    case C_EQ: {
      return a === b;
    }
    case C_NE: {
      return a !== b;
    }
    case C_LT: {
      return a < b;
    }
    case C_GE: {
      return a >= b;
    }
    case C_LE: {
      return a <= b;
    }
    case C_GT: {
      return a > b;
    }
    case C_B: {
      return ua < ub;
    }
    case C_AE: {
      return ua >= ub;
    }
    case C_BE: {
      return ua <= ub;
    }
    default: {
      return ua > ub;
    }
  }
}

export function mk(tu: Tu, op: u8, ty: u8, fl: u8, x: u8, a: u32, b: u32, c: u32): u32 {
  "use inline";
  return uVecAddNode(tu.ir.nodes, new Node(op, ty, fl, x, a, b, c));
}

export function iconst(tu: Tu, ty: u8, v: i64): u32 {
  "use inline";
  const v2: i64 = ty === I32 ? i64(int(v & 0xffffffffn) | 0) : v;
  return mk(tu, CONST, ty, 0, 0, 0, int(v2 & 0xffffffffn), int((v2 >> 32n) & 0xffffffffn));
}

export function fconst(tu: Tu, ty: u8, v: raw64): u32 {
  const v2: raw64 = ty === F32 ? +Math.fround(v) : v;
  const b: u64 = bitsOf(v2);
  return mk(tu, FCONST, ty, 16, 0, 0, int(b & 0xffffffffn), int(b >> 32n));
}

export function fval(tu: Tu, n: u32): raw64 {
  return rawOf(wrapU64(nodeImm(tu.ir.nodes[n])));
}

export function isConst(tu: Tu, n: u32): boolean {
  "use inline";
  return tu.ir.nodes[n].op === CONST;
}

export function un(tu: Tu, op: u8, ty: u8, x: u8, a: u32): u32 {
  "use inline";
  const fl = tu.ir.nodes[a].fl;
  return mk(tu, op, ty, (fl & INHERITED) | Math.max(fl & 240, 16), x, a, 0, 0);
}

export function fl2(tu: Tu, a: u32, b: u32): u8 {
  "use inline";
  const fa = tu.ir.nodes[a].fl;
  const fb = tu.ir.nodes[b].fl;
  const na = fa >> 4;
  const nb = fb >> 4;
  const need = na === nb ? Math.min(na + 1, 15) : Math.max(na, nb);
  return ((fa | fb) & INHERITED) | ((need << 4) & 255);
}

export function mk2(tu: Tu, op: u8, ty: u8, fl: u8, x: u8, a: u32, b: u32, c: u32): u32 {
  const fl3 = fl2(tu, a, b) | fl;
  return mk(tu, op, ty, fl3, x, a, b, c);
}

export function varNode(tu: Tu, v: u32): u32 {
  "use inline";
  const w = tu.f.weight;
  const d = tu.ir.vars[v];
  d.weight += w;
  const vol = d.fl & V_VOLATILE;
  const mt = d.mt;
  return mk(tu, VAR, vtOf(mt), vol !== 0 ? F_SIDE : 0, mt, v, 0, 0);
}

export function setVar(tu: Tu, v: u32, val: u32): u32 {
  "use inline";
  const w = tu.f.weight;
  tu.ir.vars[v].weight += w;
  const d = tu.ir.nodes[val];
  const mt = tu.ir.vars[v].mt;
  return mk(tu, SETVAR, d.ty, (d.fl & INHERITED) | F_SIDE | Math.max(d.fl & 240, 16), mt, v, val, 0);
}

export function laddr(tu: Tu, v: u32, off: i32): u32 {
  tu.ir.vars[v].fl |= V_ADDR;
  tu.ir.vars[v].addrs++;
  return mk(tu, LADDR, I64, 0, 0, v, off >>> 0, 0);
}

export function escapes(tu: Tu, n: u32): void {
  "use inline";
  if (tu.ir.nodes[n].op === LADDR) {
    const v = tu.ir.nodes[n].a;
    tu.ir.vars[v].fl |= V_ESCAPES;
    return;
  }
}

export function gaddr(tu: Tu, g: u32, off: i64): u32 {
  return mk(tu, GADDR, I64, 0, 0, g, int(off & 0xffffffffn), int((off >> 32n) & 0xffffffffn));
}

export function load(tu: Tu, mt: u8, addr: u32, vol: boolean): u32 {
  "use inline";
  const d = tu.ir.nodes[addr];
  const isThere =
    d.op === LADDR ? d.b < tu.ir.vars[d.a].size : d.op === GADDR && wrapU64(nodeImm(d)) < 0x1000n && !mayBeNull(tu.g.link, d.a);
  const trap = isThere ? 0 : F_TRAP;
  const fl = (d.fl & INHERITED) | Math.max(d.fl & 240, 16) | trap | (vol ? F_SIDE | F_VOL : 0);
  return mk(tu, LOAD, vtOf(mt), fl, mt, addr, 0, 0);
}

/** With acquire or sequentially consistent order. */
export function loadAtomic(tu: Tu, mt: u8, addr: u32): u32 {
  const n = load(tu, asInteger(mt), addr, true);
  tu.ir.nodes[n] = tu.ir.nodes[n].withC(ORDERED);
  return bitsAs(tu, mt, n);
}

/** With release or sequentially consistent order. The node has no value. */
export function storeAtomic(tu: Tu, mt: u8, addr: u32, v: u32, onlyReleases: boolean): u32 {
  const mt2 = asInteger(mt);
  const v2 = bitsAs(tu, mt2, v);
  if (!onlyReleases && tu.g.options.target === Arch.X64) {
    const fl = F_SIDE | F_TRAP | 48;
    return mk2(tu, ATOMIC, vtOf(mt2), fl, mt2, addr, v2, NOP);
  }
  const n = store(tu, mt2, addr, v2, true);
  tu.ir.nodes[n] = tu.ir.nodes[n].withC(ORDERED);
  return n;
}

export function bitsAs(tu: Tu, mt: u8, n: u32): u32 {
  if (tu.ir.nodes[n].ty === vtOf(mt)) return n;
  return un(tu, BITCAST, mt, 0, n);
}

/** With the strongest order. */
export function accessAtomic(tu: Tu, name: Bytes, l: Ex, value: Ex | null): Ex {
  "use cold";
  const p = addressOf(tu, l);
  const order = rvx(iconst(tu, I32, 5n), T_INT);
  const args = keptValue(tu, p);
  const all2: Gc<Ex[]> = [];
  for (const item of [args, value, order] as const) {
    if (item === null) continue;
    all2.push(item);
  }
  return applyGeneric(tu, name, null, all2);
}

export function storeLargeAtomic(tu: Tu, l: Ex, r: Ex): Ex {
  "use cold";
  const l2 = memx(stash(tu, l.n), l.ty);
  const r2 = cast(tu, r, withoutAtomic(tu, l2.ty));
  const r3 = keptValue(tu, r2);
  const s = accessAtomic(tu, BYTES___ATOMIC__STORE__N, l2, r3);
  discard(tu, s);
  return new Ex(r3.n, r3.ty, r3.aux, r3.path, r3.k, X_TEMP, r3.bfo, r3.bfw);
}

/** For what no instruction does. */
export function updateAtomic(tu: Tu, l: Ex, k: u8, r: Ex, post: boolean): Ex {
  "use cold";
  const p = addressOf(tu, l);
  const args: Gc<Ex[]> = [keptValue(tu, p), keptValue(tu, r)];
  const new_ = `o.y${SPELL[k]}b`;
  const name = post ? BYTES___BUN__CC__FETCH__UPDATE : BYTES___BUN__CC__UPDATE__FETCH;
  return applyGeneric(tu, name, bytesOf(new_), args);
}

export function store(tu: Tu, mt: u8, addr: u32, val: u32, vol: boolean): u32 {
  const ty = tu.ir.nodes[val].ty;
  return mk2(tu, STORE, ty, F_SIDE | F_TRAP | (vol ? F_VOL : 0), mt, addr, val, 0);
}

export function comma(tu: Tu, a: u32, b: u32): u32 {
  if ((tu.ir.nodes[a].fl & F_SIDE) === 0) return b;
  const fa = tu.ir.nodes[a].fl;
  const d = tu.ir.nodes[b];
  return mk(tu, IR_COMMA, d.ty, ((fa | d.fl) & INHERITED) | Math.max(Math.max(fa & 240, d.fl & 240), 16), 0, a, b, 0);
}

export function addOff(tu: Tu, a: u32, off: i64): u32 {
  "use inline";
  if (off === 0n) return a;
  const d = tu.ir.nodes[a];
  {
    switch (d.op) {
      case LADDR: {
        if (unsignedAbsI64(wrapI64(off + i64(d.b | 0))) < 0x40000000n)
          return mk(tu, LADDR, I64, 0, 0, d.a, (d.b + int(off & 0xffffffffn)) >>> 0, 0);
        break;
      }
      case GADDR: {
        if (d.a === 0 && !(areaNear(wrapI64(nodeImm(d) + off)) === areaNear(nodeImm(d)))) {
          const g = symbolAt(tu.g.link, int(nodeImm(d) & 0xffffffffn));
          return gaddr(tu, g, off);
        }
        return gaddr(tu, d.a, wrapI64(nodeImm(d) + off));
      }
      case CONST: {
        return iconst(tu, d.ty, wrapI64(nodeImm(d) + off));
      }
      case ADD: {
        if (isConst(tu, d.b)) {
          const c: i64 = wrapI64(nodeImm(tu.ir.nodes[d.b]) + off);
          return addOff(tu, d.a, d.ty === I32 ? i64(int(c & 0xffffffffn) | 0) : c);
        }
        break;
      }
    }
    const c = iconst(tu, d.ty, off);
    return mk(tu, ADD, d.ty, (d.fl & INHERITED) | Math.max(d.fl & 240, 16), 0, a, c, 0);
  }
}

export function fold(tu: Tu, op: u8, ty: u8, a: i64, b: i64): i64 | null {
  "use noinline";
  const w = ty === I64;
  let ua: u64;
  let ub: u64;
  if (w) {
    ua = wrapU64(a);
    ub = wrapU64(b);
  } else {
    ua = u64(int(a & 0xffffffffn));
    ub = u64(int(b & 0xffffffffn));
  }
  const s = int(b & (w ? i64(63) : i64(31)));
  let x: i64;
  switch (op) {
    case ADD: {
      x = wrapI64(a + b);
      break;
    }
    case SUB: {
      x = wrapI64(a - b);
      break;
    }
    case MUL: {
      x = wrapI64(a * b);
      break;
    }
    case AND: {
      x = a & b;
      break;
    }
    case OR: {
      x = a | b;
      break;
    }
    case XOR: {
      x = a ^ b;
      break;
    }
    case DIV: {
      if (b === 0n) return null;
      x = wrappingDivI64(a, b);
      break;
    }
    case MOD: {
      if (b === 0n) return null;
      x = wrappingRemI64(a, b);
      break;
    }
    case UDIV: {
      if (b === 0n) return null;
      x = wrapI64(ua / ub);
      break;
    }
    case UMOD: {
      if (b === 0n) return null;
      x = wrapI64(ua % ub);
      break;
    }
    case IR_SHL: {
      x = wrapI64(a << i64(s));
      break;
    }
    case IR_SHR: {
      x = wrapI64(ua >> u64(s));
      break;
    }
    case SAR: {
      x = a >> i64(s);
      break;
    }
    case MULHI: {
      x = wrapI64(Wide.signed(a).mul(Wide.signed(b)).sar(64).low);
      break;
    }
    case UMULHI: {
      x = wrapI64(new Wide(ua, 0n).mul(new Wide(ub, 0n)).high);
      break;
    }
    default: {
      return null;
    }
  }
  return x;
}

export function foldFloat(tu: Tu, op: u8, ty: u8, x: raw64, y: raw64): u32 {
  let x2: raw64;
  switch (op) {
    case ADD: {
      x2 = x + y;
      break;
    }
    case SUB: {
      x2 = x - y;
      break;
    }
    case MUL: {
      x2 = x * y;
      break;
    }
    default: {
      x2 = x / y;
    }
  }
  let v: raw64 = x2;
  if (!rawEquals(v, v) && rawEquals(x, x) && rawEquals(y, y)) {
    const sign: u64 = u64(bitOf(targetDefaultNanIsNegative(tu.g.options.target)));
    v = rawOf(wrapU64(sign << 63n) | 0x7ff8000000000000n);
  }
  return fconst(tu, ty, v);
}

/** The rounding mode is not known, and the program may look at the exceptions. */
export function isStrict(tu: Tu): boolean {
  "use inline";
  return (tu.f.flags & FN_STRICT) !== 0 && !isOutsideOfCode(tu);
}

/** ARM64 has no instructions for `long double`. */
export function effectsOfComputing(tu: Tu, ty: u8): u8 {
  "use inline";
  if (ty <= I64) return 0;
  const stays = bitOf(isStrict(tu)) * (F_SIDE | F_VOL);
  const x = ty === F80 && tu.convention === Convention.Aapcs;
  if (x) return stays | noteCall(tu);
  return stays;
}

/** Of a tree that takes one register, so that it goes on at one side only. */
export function mayRaiseException(tu: Tu, n: u32): boolean {
  const computes = (n2: u32): boolean => {
    const x = tu.ir.nodes[n2].op;
    return x >= ADD && x <= BITCAST;
  };
  while (tu.ir.nodes[n].ty <= I64 && computes(n)) {
    const d = tu.ir.nodes[n];
    let hasTwo: boolean;
    switch (d.op) {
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
        hasTwo = true;
        break;
      }
      default: {
        hasTwo = false;
      }
    }
    n = hasTwo && computes(d.b) ? d.b : d.a;
  }
  return tu.ir.nodes[n].ty > I64;
}

export function mayFoldToInteger(tu: Tu, ty: u8, v: raw64): boolean {
  return !isStrict(tu) || floatAbs(v) < Number(wrapU64(1n << u64(MT_SIZE[ty] * 8 - 1)));
}

/** From or to a floating point number. */
export function convert(tu: Tu, op: u8, ty: u8, a: u32): u32 {
  const known: LongDouble | null = knownLongDouble(tu, a);
  if (known !== null) {
    const v: raw64 = ty === F32 ? +longDoubleToF32(known) : longDoubleToF64(known);
    const back = longDoubleFromF64(longDoubleFormat(known), v);
    if (op !== F2F && mayFoldToInteger(tu, ty, v)) return iconst(tu, ty, wrapI64(longDoubleToInteger(known, 64).low));
    if (op === F2F && (!isStrict(tu) || isSame(longDoubleToBytes(back), longDoubleToBytes(known)))) return fconst(tu, ty, v);
  }
  const effects = effectsOfComputing(tu, Math.max(ty, tu.ir.nodes[a].ty));
  const n = un(tu, op, ty, 0, a);
  tu.ir.nodes[n] = tu.ir.nodes[n].withFl(tu.ir.nodes[n].fl | effects);
  return n;
}
