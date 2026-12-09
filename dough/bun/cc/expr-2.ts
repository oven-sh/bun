// Made by tools/from-rust/cc.sh.
import { bitOf, ctz64, i64, int, rawEquals, rawOf, rawOf32, u64, wrapI64, wrapU64 } from "dough";
import { unreachable } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { zeros } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { isPowerOfTwoU64, maxI64, orderOfFloats, saturatingAddI64 } from "../rust/integers.ts";
import { ADD, AGG, ALIGNED, AND, ASM, CMP, CONST, COPY, C_EQ, C_GT, C_LT, C_NE, C_NEG, C_ORD, C_UNORD, DIV } from "./constants.ts";
import {
  EXACT,
  F32,
  F64,
  F80,
  FCONST,
  FENCE,
  FN_COMPARES_WORDS,
  F_CALL,
  F_SIDE,
  F_TRAP,
  F_VOL,
  GADDR,
  G_CONSTANT,
  G_HOLDS_ADDRESSES,
  G_WEAK,
  I16,
  I32,
  I64,
  I8,
  INHERITED,
  IR_ROR,
  IR_SHL,
  IR_SHR,
  IS_BOOL,
  KARRAY,
  KBOOL,
  KCOMPLEX,
  KFUNC,
  KI128,
  KPTR,
  KU128,
  KVLA,
  KVOID,
  LADDR,
} from "./constants-2.ts";
import { MUL, NEG, NOP, OR, Q_CONST, Q_VOL, READS_CONSTANT, ROL, SAR, SUB } from "./constants-3.ts";
import {
  TF_ATOMIC,
  TRUNC,
  T_INT,
  T_UINT,
  T_VOID,
  UDIV,
  UMOD,
  V128,
  VAR,
  VOID,
  XOR,
  X_BITFIELD,
  X_NO_LVALUE,
  X_TEMP,
  ZERO,
} from "./constants-4.ts";
import { Arch } from "./records.ts";
import { Ex, ExKind } from "./records-2.ts";
import { Format } from "./records-3.ts";
import { LongDouble, Node } from "./records-4.ts";
import { Tu } from "./records-7.ts";
import { BYTES___ATOMIC__LOAD__N } from "./literals-2.ts";
import { MT_SIZE } from "./tables.ts";
import { SWAPPED } from "./tables-2.ts";
import { loadWide } from "./wide.ts";
import { errAboutEx } from "./checks.ts";
import { exprScope, jmp, label, newVar, place, temp, tuEval } from "./stmt.ts";
import { alignUp, uVecAddNode } from "./util.ts";
import { nodeImm, vtOf } from "./ir.ts";
import { longDoubleAdd, longDoubleCompare, longDoubleDiv, longDoubleFromBytes, longDoubleMul, longDoubleSub } from "./float.ts";
import { knownLongDouble } from "./init.ts";
import { loadComplex } from "./complex.ts";
import { ofType, tagOf } from "./more.ts";
import {
  accessAtomic,
  addOff,
  comma,
  effectsOfComputing,
  escapes,
  fconst,
  fl2,
  fold,
  foldCmp,
  foldFloat,
  fval,
  gaddr,
  iconst,
  isConst,
  isExact,
  isStrict,
  laddr,
  load,
  loadAtomic,
  memx,
  mk,
  mk2,
  rvx,
  setVar,
  un,
  varNode,
} from "./expr.ts";
import { jumpIf, loadUnit } from "./expr-3.ts";
import { arm } from "./expr-4.ts";
import { longDouble } from "./expr-5.ts";
import { hasVolatileParts } from "./decl-4.ts";
import { targetLongDouble } from "./target.ts";
import { isUnsigned, ptrTo, withoutAtomic } from "./types.ts";
import { areaNear, linkRead } from "./link.ts";
import { addressAmong, defines, holdsLiterals, mayBeNull } from "./link-2.ts";

export function bin(tu: Tu, op: u8, ty: u8, a: u32, b: u32): u32 {
  const oa = tu.ir.nodes[a].op;
  const ob = tu.ir.nodes[b].op;
  if (oa === CONST) {
    if (ob === CONST) {
      const v: i64 | null = fold(tu, op, ty, nodeImm(tu.ir.nodes[a]), nodeImm(tu.ir.nodes[b]));
      if (v !== null) {
        return iconst(tu, ty, v);
      }
    } else {
      let x: boolean;
      switch (op) {
        case ADD:
        case MUL:
        case AND:
        case OR:
        case XOR: {
          x = true;
          break;
        }
        default: {
          x = false;
        }
      }
      if (x) {
        const old = a;
        a = b;
        b = old;
      }
    }
  } else {
    if (oa === FCONST && ob === FCONST && ty !== F80 && (!isStrict(tu) || isExact(op, ty, fval(tu, a), fval(tu, b))))
      return foldFloat(tu, op, ty, fval(tu, a), fval(tu, b));
    if (op === SUB && oa === ob && (oa === GADDR || oa === LADDR) && tu.ir.nodes[a].a === tu.ir.nodes[b].a) {
      const d: i64 =
        oa === GADDR ? wrapI64(nodeImm(tu.ir.nodes[a]) - nodeImm(tu.ir.nodes[b])) : i64(tu.ir.nodes[a].b | 0) - i64(tu.ir.nodes[b].b | 0);
      return iconst(tu, ty, d);
    }
  }
  if (isConst(tu, b)) {
    const c: i64 = nodeImm(tu.ir.nodes[b]);
    const u: u64 = ty === I32 ? u64(int(c & 0xffffffffn)) : wrapU64(c);
    matched: {
      arm2: {
        arm: {
          switch (op) {
            case ADD: {
              return addOff(tu, a, c);
            }
            case SUB: {
              return addOff(tu, a, ty === I32 ? i64(int(wrapI64(0n - c) & 0xffffffffn) | 0) : wrapI64(0n - c));
            }
            case MUL: {
              if (c === 1n) return a;
              if (isPowerOfTwoU64(u)) break arm;
              if (c === 0n) break arm2;
              break;
            }
            case DIV: {
              if (c === 1n) return a;
              break;
            }
            case UDIV: {
              if (c === 1n) return a;
              if (isPowerOfTwoU64(u)) break arm;
              break;
            }
            case UMOD: {
              if (isPowerOfTwoU64(u)) {
                op = AND;
                b = iconst(tu, ty, wrapI64(c - 1n));
                break matched;
              }
              break;
            }
            case OR:
            case XOR:
            case IR_SHL:
            case IR_SHR:
            case SAR: {
              if (c === 0n) return a;
              break;
            }
            case AND: {
              if (c === -1n) return a;
              if (c === 0n) break arm2;
              break;
            }
          }
          break matched;
        }
        op = op === MUL ? IR_SHL : IR_SHR;
        b = iconst(tu, I32, i64(ctz64(u)));
        break matched;
      }
      tu.f.folds = (tu.f.folds + 1) >>> 0;
      return comma(tu, a, b);
    }
  } else if (op === OR) {
    const x = tu.ir.nodes[a];
    const y = tu.ir.nodes[b];
    if ((x.op === IR_SHL && y.op === IR_SHR) || (x.op === IR_SHR && y.op === IR_SHL)) {
      const p = tu.ir.nodes[x.a];
      const q = tu.ir.nodes[y.a];
      if (p.op === VAR && q.op === VAR && p.a === q.a && p.fl === 0) {
        const bits: i64 = ty === I64 ? i64(64) : i64(32);
        const m = tu.ir.nodes[x.b];
        const n = tu.ir.nodes[y.b];
        const x2: Node | null =
          m.op === CONST && n.op === CONST ? (u64(m.b) + u64(n.b) === wrapU64(bits) ? x : null) : rotationByVariable(tu, x, y, bits);
        const x3: [Node, u8] = x2 !== null ? [x2, x2.op === IR_SHL ? ROL : IR_ROR] : [x, NOP];
        const kept2 = x3[0];
        const op2 = x3[1];
        if (op2 !== NOP) return mk2(tu, op2, ty, 0, 0, kept2.a, kept2.b, 0);
      }
    }
  }
  let trap: u8;
  if (op >= DIV && op <= UMOD && ty <= I64) {
    trap = F_TRAP;
  } else {
    if (ty === F80 && !isStrict(tu)) {
      const x: LongDouble | null = knownLongDouble(tu, a);
      const y: LongDouble | null = knownLongDouble(tu, b);
      if (x !== null && y !== null) {
        let x2: LongDouble;
        switch (op) {
          case ADD: {
            x2 = longDoubleAdd(x, y);
            break;
          }
          case SUB: {
            x2 = longDoubleSub(x, y);
            break;
          }
          case MUL: {
            x2 = longDoubleMul(x, y);
            break;
          }
          default: {
            x2 = longDoubleDiv(x, y);
          }
        }
        return longDouble(tu, x2);
      }
    }
    trap = effectsOfComputing(tu, ty);
  }
  const fl = fl2(tu, a, b) | trap;
  return mk(tu, op, ty, fl, 0, a, b, 0);
}

/** `x` tells the optimizer more. */
export function binWith(tu: Tu, op: u8, ty: u8, x: u8, a: u32, b: u32): u32 {
  "use inline";
  const first = tu.ir.nodes.length;
  const n = bin(tu, op, ty, a, b);
  if (tu.g.tier.isOptimizing && n >= first) describeArithmetic(tu, n, x, a, b);
  return n;
}

export function describeArithmetic(tu: Tu, n: u32, x: u8, a: u32, b: u32): void {
  const d = tu.ir.nodes[n];
  const least = (ty: u8): i64 => {
    if (ty === I32) return -0x80000000n;
    return -0x8000000000000000n;
  };
  const isLeast = (it: u32): boolean => isConst(tu, it) && nodeImm(tu.ir.nodes[it]) === least(d.ty);
  if ((d.op === ADD || d.op === SUB || d.op === MUL || d.op === IR_SHL) && !isLeast(a) && !isLeast(b)) {
    const it = d.a;
    let x2: u8;
    if (it === a) {
      x2 = x;
    } else {
      const it2 = d.a;
      if (it2 === b) {
        x2 = x & EXACT;
      } else {
        x2 = 0;
      }
    }
    tu.ir.nodes[n] = tu.ir.nodes[n].withX(x2);
    return;
  }
}

/** The one of two shifts whose direction and distance are to be kept. */
export function rotationByVariable(tu: Tu, x: Node, y: Node, bits: i64): Node | null {
  "use cold";
  const bare = (n: u32): Node => {
    for (;;) {
      const d = tu.ir.nodes[n];
      if (d.op === TRUNC) {
        n = d.a;
      } else if (d.op === AND && isConst(tu, d.b) && nodeImm(tu.ir.nodes[d.b]) === bits - 1n) {
        n = d.a;
      } else {
        return d;
      }
    }
  };
  const negates = (shift: Node, other: Node): boolean => {
    const d = bare(shift.b);
    const v = bare(other.b);
    let of: u32;
    if (d.op === NEG) {
      of = d.a;
    } else if (d.op === SUB && isConst(tu, d.a) && nodeImm(tu.ir.nodes[d.a]) % bits === 0n) {
      of = d.b;
    } else {
      return false;
    }
    return v.op === VAR && v.fl === 0 && bare(of).op === VAR && bare(of).a === v.a;
  };
  let plain: Node;
  let negated: Node;
  const x2 = negates(x, y);
  if (x2) {
    plain = y;
    negated = x;
  } else {
    plain = x;
    negated = y;
  }
  const hasToGoRight = tu.g.options.target === Arch.Arm64 && plain.op === IR_SHL;
  return negates(negated, plain) ? (hasToGoRight ? negated : plain) : null;
}

export function foldOrder(tu: Tu, cc: u8, order: int | null): u32 {
  let holds: boolean;
  if (order === null) {
    holds = cc === C_NE || cc === C_UNORD;
  } else if (order !== null && cc >= C_UNORD) {
    holds = cc === C_ORD;
  } else {
    if (order === null) unreachable();
    holds = foldCmp(cc, I64, i64(order), 0n);
  }
  return iconst(tu, I32, i64(bitOf(holds)));
}

export function cmp(tu: Tu, cc: u8, a: u32, b: u32): u32 {
  const x = tu.ir.nodes[a];
  const y = tu.ir.nodes[b];
  if (x.op === CONST) {
    if (y.op === CONST) return iconst(tu, I32, i64(bitOf(foldCmp(cc, x.ty, nodeImm(x), nodeImm(y)))));
    const old = a;
    a = b;
    b = old;
    cc = SWAPPED[cc];
  } else if (x.op === FCONST && y.op === FCONST) {
    const order: int | null = orderOfFloats(fval(tu, a), fval(tu, b));
    if (order !== null || !isStrict(tu)) {
      return foldOrder(tu, cc, order);
    }
  } else if (x.ty === F80) {
    const p: LongDouble | null = knownLongDouble(tu, a);
    const q: LongDouble | null = knownLongDouble(tu, b);
    if (p !== null && q !== null && (longDoubleCompare(p, q) !== null || !isStrict(tu))) {
      return foldOrder(tu, cc, longDoubleCompare(p, q));
    }
  } else {
    if (x.op === GADDR && y.op === GADDR && x.a === y.a) return iconst(tu, I32, i64(bitOf(foldCmp(cc, I64, nodeImm(x), nodeImm(y)))));
    if (cc <= C_NE && y.op === CONST && nodeImm(y) === 0n) {
      if (x.op === CMP) {
        if (cc === C_NE) return a;
        return negate(tu, a);
      }
      if (x.op === LADDR || (x.op === GADDR && !mayBeNull(tu.g.link, x.a))) {
        const isOpen = x.op === GADDR && x.a !== 0 && !defines(tu.g.link, x.a);
        tu.f.folds = (tu.f.folds + bitOf(isOpen)) >>> 0;
        return iconst(tu, I32, i64(cc));
      }
    }
  }
  if (cc <= C_NE && x.ty === I64 && tu.ir.nodes[b].op !== CONST) tu.f.flags = (tu.f.flags | FN_COMPARES_WORDS) >>> 0;
  const fl = fl2(tu, a, b) | effectsOfComputing(tu, x.ty);
  return mk(tu, CMP, I32, fl, cc, a, b, 0);
}

/** Not zero exactly where `n` is zero. */
export function negate(tu: Tu, n: u32): u32 {
  const d = tu.ir.nodes[n];
  if (d.op === CMP) {
    let holds = tu.ir.nodes[d.a].ty >= F32;
    if (holds) {
      const x = d.x & 15;
      holds = x >= C_LT && x <= C_GT;
    }
    const cc = holds ? d.x ^ C_NEG : d.x ^ 1;
    return mk(tu, CMP, I32, d.fl, cc, d.a, d.b, d.c);
  }
  const z = iconst(tu, d.ty, 0n);
  return cmp(tu, C_EQ, n, z);
}

export function tuCopy(tu: Tu, dst: u32, from: u32, size: i64): u32 {
  const call = size > 64n ? noteCall(tu) : 0;
  const fl = fl2(tu, dst, from);
  const fl3 = (fl & 15) | F_SIDE | F_TRAP | call | Math.max(fl & 240, 48);
  return mk(tu, COPY, VOID, fl3, 0, dst, from, int(size & 0xffffffffn));
}

/** The optimizer does not know what the address is. */
export function disguised(tu: Tu, address: u32): u32 {
  escapes(tu, address);
  const fl = (tu.ir.nodes[address].fl & (~F_VOL & 255)) | F_SIDE | 16;
  return mk(tu, ASM, I64, fl, 0, address, 0, 0);
}

export function copyHereAndNow(tu: Tu, to: u32, from: u32, size: i64): u32 {
  const copy_ = tuCopy(tu, to, from, size);
  const fence = mk(tu, FENCE, VOID, F_SIDE, 0, 0, 0, 0);
  return comma(tu, copy_, fence);
}

export function loadVolatileAggregate(tu: Tu, e: Ex): Ex {
  "use cold";
  const size = tu.types[e.ty >>> 2].size;
  if (size <= 0n || tu.inStatic !== 0) return e;
  const room = tempAgg(tu, e.ty);
  const from = disguised(tu, e.n);
  const to = laddr(tu, room, 0);
  const again = laddr(tu, room, 0);
  const copy_ = copyHereAndNow(tu, to, from, size);
  const base = memx(comma(tu, copy_, again), (e.ty & ~Q_VOL) >>> 0);
  return new Ex(base.n, base.ty, base.aux, base.path, base.k, X_TEMP, base.bfo, base.bfw);
}

export function zero(tu: Tu, dst: u32, size: i64): u32 {
  const call = size > 128n ? noteCall(tu) : 0;
  const fl = tu.ir.nodes[dst].fl;
  return mk(tu, ZERO, VOID, (fl & INHERITED) | F_SIDE | F_TRAP | call | Math.max(fl & 240, 16), 0, dst, 0, int(size & 0xffffffffn));
}

export function noteCall(tu: Tu): u8 {
  tu.ir.scopes[tu.f.scope].calls = 1;
  tu.f.exprCalls = true;
  tu.f.short = 0;
  return F_CALL;
}

/** The variable has just been set. It lives across no call if none is pending and none is to come. */
export function shortLived(tu: Tu, v: u32, pending: boolean): void {
  tu.f.short = pending ? 0 : v;
}

export function isSimple(tu: Tu, n: u32): boolean {
  const d = tu.ir.nodes[n];
  switch (d.op) {
    case CONST:
    case LADDR:
    case GADDR: {
      return true;
    }
    case VAR: {
      return d.fl === 0;
    }
    case ADD: {
      return isConst(tu, d.b) && tu.ir.nodes[d.a].op === VAR && (d.fl & INHERITED) === 0;
    }
    default: {
      return false;
    }
  }
}

/** A node for the first use of a value and one for any later use. */
export function twice(tu: Tu, n: u32): [u32, u32] {
  if (isSimple(tu, n)) return [n, n];
  const d = tu.ir.nodes[n];
  if (d.op === ADD && isConst(tu, d.b)) {
    const x: [u32, u32] = twice(tu, d.a);
    const first = x[0];
    const again = x[1];
    const c: i64 = nodeImm(tu.ir.nodes[d.b]);
    return [addOff(tu, first, c), addOff(tu, again, c)];
  }
  const t = temp(tu, d.ty);
  return [setVar(tu, t, n), varNode(tu, t)];
}

/** Evaluates now. */
export function stash(tu: Tu, n: u32): u32 {
  const x2 = tu.ir.nodes[n].op;
  if (x2 === CONST || x2 === LADDR || x2 === GADDR || x2 === FCONST) return n;
  const t = temp(tu, tu.ir.nodes[n].ty);
  const s = setVar(tu, t, n);
  tuEval(tu, s);
  return varNode(tu, t);
}

export function tempAgg(tu: Tu, ty: u32): u32 {
  exprScope(tu);
  const t = tu.types[ty >>> 2].copy();
  tu.f.bytesOfObjects = saturatingAddI64(tu.f.bytesOfObjects, maxI64(t.size, 0n));
  const v = newVar(tu, AGG, int(alignUp(wrapU64(maxI64(t.size, 1n)), 8n) & 0xffffffffn), Math.max(t.align, 8));
  return ofType(tu, v, ty);
}

export function addressOfTemp(tu: Tu, ty: u32): u32 {
  const v = tempAgg(tu, ty);
  return laddr(tu, v, 0);
}

export function rv(tu: Tu, e: Ex): Ex {
  "use inline";
  const x = e.k;
  if (x === ExKind.E_RV) return e;
  if (x === ExKind.E_VAR && e.aux === 0) return rvx(varNode(tu, e.n), (e.ty & 0xfffffffc) >>> 0);
  return rvSlow(tu, e);
}

export function rvSlow(tu: Tu, e: Ex): Ex {
  "use noinline";
  if (e.k === ExKind.E_MEM) {
    const t = tu.types[e.ty >>> 2];
    const mt = t.mt;
    const kind = t.kind;
    const base = t.base;
    if ((t.fl & TF_ATOMIC) !== 0 && (mt < AGG || (e.fl & X_TEMP) === 0)) {
      if (mt > F64) return accessAtomic(tu, BYTES___ATOMIC__LOAD__N, e, null);
      return rvx(loadAtomic(tu, mt, e.n), withoutAtomic(tu, e.ty));
    }
    if (mt < AGG) {
      const vol = (e.ty & Q_VOL) !== 0;
      if ((e.fl & X_BITFIELD) !== 0) {
        const known: u32 | null = (e.ty & 3) === Q_CONST ? constantAt(tu, e.aux & 255, e.n) : null;
        const n = known !== null ? known : loadUnit(tu, e.aux & 255, e.n, vol);
        return extractBits(tu, n, e, e.bfo);
      }
      if ((e.ty & 3) === Q_CONST || (tu.inStatic !== 0 && mayBeLiteral(tu, e.n))) {
        const n: u32 | null = constantAt(tu, mt, e.n);
        if (n !== null) {
          const more = bitOf(kind === KPTR) * READS_CONSTANT;
          tu.f.folds = (tu.f.folds + more) >>> 0;
          return rvx(n, (e.ty & 0xfffffffc) >>> 0);
        }
      }
      const t2 = tu.types[e.ty >>> 2];
      const isAligned = mt >= V128 && i64(t2.align) >= t2.size && !tu.g.misplacesVectors;
      const n = load(tu, mt, e.n, vol);
      if (isAligned) {
        tu.ir.nodes[n] = tu.ir.nodes[n].withC(ALIGNED);
      } else if (tu.g.tier.isOptimizing && !vol) {
        tu.ir.nodes[n] = tu.ir.nodes[n].withC((tagOf(tu, e) | (bitOf(kind === KBOOL) * IS_BOOL)) >>> 0);
      }
      return rvx(n, (e.ty & 0xfffffffc) >>> 0);
    }
    let x: Ex;
    matched: {
      switch (kind) {
        case KARRAY:
        case KVLA: {
          escapes(tu, e.n);
          x = rvx(e.n, ptrTo(tu, (base | (e.ty & 3)) >>> 0));
          break matched;
        }
        case KFUNC: {
          const base2 = rvx(e.n, ptrTo(tu, e.ty));
          x = new Ex(base2.n, base2.ty, base2.aux, base2.path, base2.k, e.fl, base2.bfo, base2.bfw);
          break matched;
        }
        case KI128:
        case KU128: {
          x = loadWide(tu, e);
          break matched;
        }
        case KCOMPLEX: {
          x = loadComplex(tu, e);
          break matched;
        }
        case KVOID: {
          const z = iconst(tu, I32, 0n);
          x = rvx(comma(tu, e.n, z), T_VOID);
          break matched;
        }
      }
      if (tu.types[e.ty >>> 2].size < 0n) return errAboutEx(tu, "incomplete type", e.ty);
      if ((e.fl & X_TEMP) === 0 && tu.depth !== 0 && hasVolatileParts(tu, e.ty)) {
        x = loadVolatileAggregate(tu, e);
        break matched;
      }
      x = new Ex(e.n, e.ty, e.aux, e.path, e.k, e.fl | X_NO_LVALUE, e.bfo, e.bfw);
    }
    return x;
  }
  if (e.k === ExKind.E_COND) {
    const t = temp(tu, I32);
    shortLived(tu, t, tu.f.exprCalls && ((tu.ir.nodes[e.n].fl & F_CALL) === 0 || (e.fl & X_TEMP) === 0));
    const lf = label(tu);
    const end = label(tu);
    jumpIf(tu, e, false, lf);
    const all: [i64, u32][] = [
      [1n, lf],
      [0n, end],
    ];
    for (const item of all) {
      const v = item[0];
      const l = item[1];
      const c = iconst(tu, I32, v);
      const s = setVar(tu, t, c);
      tuEval(tu, s);
      if (v === 1n) jmp(tu, end);
      place(tu, l);
    }
    return rvx(varNode(tu, t), T_INT);
  }
  if (e.k === ExKind.E_VAR) {
    const value = tu.ir.nodes[e.aux];
    if (value.op === FCONST && tu.inStatic === 0) return rvx(varNode(tu, e.n), (e.ty & 0xfffffffc) >>> 0);
    tu.f.folds = (tu.f.folds + READS_CONSTANT) >>> 0;
    return rvx(uVecAddNode(tu.ir.nodes, value), (e.ty & 0xfffffffc) >>> 0);
  }
  return e;
}

export function mayBeLiteral(tu: Tu, address: u32): boolean {
  const d = tu.ir.nodes[address];
  return d.op === GADDR && (tu.g.link.syms[d.a].fl & G_HOLDS_ADDRESSES) === 0;
}

export function constantAt(tu: Tu, mt: u8, address: u32): u32 | null {
  const d = tu.ir.nodes[address];
  const l = tu.g.link;
  if (d.op !== GADDR || mt > F80) return null;
  const size = MT_SIZE[mt];
  const object = l.syms[d.a].copy();
  const hasAddresses = (object.fl & G_CONSTANT) === 0 && d.a !== 0;
  if (hasAddresses && (tu.inStatic === 0 || (object.fl & (G_HOLDS_ADDRESSES | G_WEAK)) !== G_HOLDS_ADDRESSES)) return null;
  const x = nodeImm(d);
  if (!(x >= 0n && x <= 0xffffffffn)) return null;
  let at: u32 = int(x);
  if (d.a !== 0 && at + size <= object.size) {
    at += int((object.addr - l.base) & 0xffffffffn);
  } else if (d.a !== 0 || tu.inStatic === 0 || !holdsLiterals(l, at, size >>> 0)) {
    return null;
  }
  const bytes: Bytes = zeros(16);
  linkRead(l, at, bytes.subarray(0, size));
  const bits: i64 = wrapI64(Wide.load(bytes, 0).low);
  if (hasAddresses) {
    const inProgram: i64 = wrapI64(bits - wrapI64(l.base));
    const wasNoted = l.memory !== null && mt === I64 && areaNear(inProgram) !== null;
    const found: [u32, u32] | null = addressAmong(l, at, size >>> 0);
    const x2: [u32, u32] | null = found !== null ? found : wasNoted ? [at, 0] : null;
    if (x2 !== null) {
      const place = x2[0];
      const g = x2[1];
      const offset: i64 = g === 0 ? inProgram : bits;
      return place === at && mt === I64 && g !== 0xffffffff ? gaddr(tu, g, offset) : null;
    }
  }
  let number: raw64;
  switch (mt) {
    case F80: {
      const x2: Format | null = targetLongDouble(tu.g.options.target);
      if (x2 === null) return null;
      return longDouble(tu, longDoubleFromBytes(x2, bytes));
    }
    case F32: {
      number = +rawOf32(int(bits & 0xffffffffn));
      break;
    }
    case F64: {
      number = rawOf(wrapU64(bits));
      break;
    }
    case I8: {
      return iconst(tu, I32, i64((int(bits & 255n) << 24) >> 24));
    }
    case I16: {
      return iconst(tu, I32, i64((int(bits & 0xffffn) << 16) >> 16));
    }
    default: {
      return iconst(tu, vtOf(mt), bits);
    }
  }
  return rawEquals(number, number) ? fconst(tu, mt, number) : null;
}

export function extractBits(tu: Tu, n: u32, e: Ex, off: u8): Ex {
  const vt = tu.ir.nodes[n].ty;
  const bits: i64 = vt === I64 ? i64(64) : i64(32);
  const unsigned = isUnsigned(tu, e.ty);
  let n2: u32;
  if (unsigned && e.bfw < 32) {
    const s = iconst(tu, I32, i64(off));
    const n3 = bin(tu, IR_SHR, vt, n, s);
    const m = iconst(tu, vt, wrapI64(1n << i64(e.bfw)) - 1n);
    n2 = bin(tu, AND, vt, n3, m);
  } else {
    const s = iconst(tu, I32, bits - i64(e.bfw) - i64(off));
    const n3 = bin(tu, IR_SHL, vt, n, s);
    const s2 = iconst(tu, I32, bits - i64(e.bfw));
    n2 = bin(tu, unsigned ? IR_SHR : SAR, vt, n3, s2);
  }
  if (e.bfw <= 32) {
    const to = tu.types[e.ty >>> 2].mt < I32 ? (e.ty & 0xfffffffc) >>> 0 : e.bfw === 32 && unsigned ? T_UINT : T_INT;
    return rvx(vt === I64 ? un(tu, TRUNC, I32, 0, n2) : n2, to);
  }
  const base = rvx(n2, (e.ty & 0xfffffffc) >>> 0);
  return new Ex(base.n, base.ty, base.aux, base.path, base.k, X_BITFIELD, base.bfo, e.bfw);
}
