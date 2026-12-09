// Made by tools/from-rust/cc.sh.
import { bitOf, ch, i64, rawEquals, rawOf, wrapI64, wrapU64 } from "dough";
import { NOTHING, bytesOf, endsWith, endsWithText, isSame, isText, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { indexOfChar, lastIndexOfChar, memmem, stripPrefix, stripSuffix, utf8Of } from "../rust/buf.ts";
import { allFrom, positionFrom } from "../rust/lists.ts";
import {
  floatAbs,
  floatCeil,
  floatFloor,
  floatMax,
  floatMin,
  floatRound,
  floatRoundTiesEven,
  floatSqrt,
  floatTrunc,
  usizeOf,
} from "../rust/integers.ts";
import { ADD, AGG, AND, BITCAST, C_LT } from "./constants.ts";
import {
  F2I,
  F32,
  F64,
  F80,
  FABS,
  FAMILIES,
  FCONST,
  FMA,
  FN_FRAME,
  FRAMEADDR,
  GADDR,
  I32,
  I64,
  INHERITED,
  KFUNC,
  KPTR,
  LADDR,
  LEX_COMMA,
  LITERALS,
} from "./constants-2.ts";
import {
  L_ABS,
  L_ALLOCA,
  L_ALLOCA_OF_MICROSOFT,
  L_CEIL,
  L_CIMAG,
  L_CONJ,
  L_COPYSIGN,
  L_CREAL,
  L_EXCEPTION_CODE,
  L_EXCEPTION_INFO,
  L_FABS,
  L_FLOOR,
  L_FMA,
  L_FMAX,
  L_FMIN,
  L_LRINT,
  L_LROUND,
  L_MEMCPY,
  L_MEMMOVE,
  L_MEMPCPY,
  L_MEMSET,
  L_PLACE_OF_RETURN_ADDRESS,
  L_RETURN_ADDRESS,
  L_RINT,
  L_ROUND,
  L_ROUNDEVEN,
  L_SQRT,
  L_STRLEN,
  L_TRUNC,
  OR,
  RP,
  SELECT,
  SEMI,
  SF_STATIC,
  SIGNATURES,
  SQRT,
  SSE4_1,
  SUB,
  SY_BUILTIN,
} from "./constants-3.ts";
import {
  S_RELEASE,
  TF_VARIADIC,
  TILDE,
  T_CHAR,
  T_DOUBLE,
  T_FLOAT,
  T_HALF,
  T_INT,
  T_LDOUBLE,
  T_LLONG,
  T_LONG,
  T_ULONG,
  T_VOID,
  V_ADDR,
  V_VOLATILE,
  X_NORETURN,
  X_TWICE,
} from "./constants-4.ts";
import { Arch } from "./records.ts";
import { Ex, ExKind, Failed } from "./records-2.ts";
import { LongDouble } from "./records-4.ts";
import { Param } from "./records-5.ts";
import { Tu } from "./records-7.ts";
import { BYTES_20, BYTES_3A, BYTES_F, BYTES_L } from "./literals.ts";
import { BYTES__N } from "./literals-2.ts";
import { FOR_OTHER_TYPE_TABLE, FOR_OTHER_TYPE_TABLE_2, LIBC_CALL_TABLE, MATH_IN_PLACE_TABLE, UNITS_OF_TABLE } from "./tables.ts";
import { tuInsn } from "./vector-lanes.ts";
import { isHalf } from "./half.ts";
import { tokK } from "./lex.ts";
import { internStr, name } from "./lex-2.ts";
import { allocaUntilReturn } from "./stmt.ts";
import { callOfGeneric, isGeneric } from "./intrinsic-generic.ts";
import { nodeImm } from "./ir.ts";
import { integerOfSize, tuFeaturesWith } from "./vector.ts";
import { fromBits, rawBits } from "./sroa.ts";
import { isIntrinsic } from "./intrinsic.ts";
import { longDoubleAbs } from "./float.ts";
import { knownLongDouble, literalAt } from "./init.ts";
import { complexOf, partOfNumber, unopOfComplex } from "./complex.ts";
import { err, isDefined } from "./pp.ts";
import {
  addOff,
  comma,
  convert,
  fconst,
  fval,
  gaddr,
  iconst,
  isConst,
  isStrict,
  load,
  memx,
  mk,
  rvx,
  setVar,
  store,
  un,
  varNode,
} from "./expr.ts";
import { bin, cmp, rv, stash, tuCopy, twice, zero } from "./expr-2.ts";
import { cast, conv, tuExt } from "./expr-3.ts";
import { assignment } from "./expr-4.ts";
import { longDouble } from "./expr-5.ts";
import { call, callRuntime } from "./expr-6.ts";
import { adjustParameter, gsymOf } from "./decl-3.ts";
import { compatible, isFloat, isInt, kind, newType, ptrTo } from "./types.ts";
import { descriptionOfThreadLocal, linkGlobal, readArray1 } from "./link.ts";
import { builtin, mayLeaveErrno } from "./builtin-2.ts";
import { atomicBuiltin } from "./builtin-4.ts";
import { expect, lookup, next } from "./unit.ts";

export function isBuiltin(tu: Tu, id: u32): boolean {
  const x: [u32, u32] | null = forOtherType(tu, id);
  if (x !== null) {
    const other = x[0];
    return isBuiltin(tu, other);
  }
  const name2: Bytes | null = stripPrefix(name(tu, id), "__builtin_");
  return (
    tu.syms[tu.idents[id].sym].kind === SY_BUILTIN ||
    (name2 !== null && signature(withoutChecks(name2)[0]) !== null) ||
    (name2 !== null && isDefined(tu, id)) ||
    isGeneric(tu, id) ||
    isIntrinsic(tu, id)
  );
}

/** What `__builtin_sqrtf32` and `__atomic_load_4` come to, and the type that the name has told. */
export function forOtherType(tu: Tu, id: u32): [u32, u32] | null {
  const name2: Bytes = name(tu, id);
  let stem: Bytes;
  let suffix: Bytes;
  let ty: u32;
  if (startsWithText(name2, "__builtin_")) {
    const x: usize | null = lastIndexOfChar(name2, ch("f"));
    if (x === null) return null;
    const stem2 = name2.subarray(0, x);
    const suffix2 = name2.subarray(x);
    const stem3 = stem2;
    const suffix3 = suffix2;
    if (isText(suffix3, "f16") && (isText(stem3, "__builtin_modf") || isText(stem3, "__builtin_sincos"))) return null;
    if (isText(suffix3, "f16")) {
      stem = stem3;
      suffix = BYTES_F;
      ty = T_HALF;
    } else if (isText(suffix3, "f32")) {
      stem = stem3;
      suffix = BYTES_F;
      ty = T_FLOAT;
    } else if (isText(suffix3, "f64") || isText(suffix3, "f32x")) {
      stem = stem3;
      suffix = NOTHING;
      ty = T_DOUBLE;
    } else if (isText(suffix3, "f64x")) {
      stem = stem3;
      suffix = BYTES_L;
      ty = T_LDOUBLE;
    } else {
      return null;
    }
  } else if (startsWithText(name2, "__atomic_") || startsWithText(name2, "__sync_")) {
    const x: usize | null = lastIndexOfChar(name2, ch("_"));
    if (x === null) return null;
    const stem2 = name2.subarray(0, x);
    const suffix2 = name2.subarray(x);
    const stem3 = stem2;
    const suffix3 = suffix2;
    const x2: usize | null = positionFrom(0, 5, i => isSame(FOR_OTHER_TYPE_TABLE[i], suffix3));
    if (x2 === null) return null;
    const size: i64 = wrapI64(1n << i64(x2));
    const moves = FOR_OTHER_TYPE_TABLE_2.some(x3 => endsWith(stem3, x3));
    const ty2 = integerOfSize(tu, size) + 4;
    stem = stem3;
    suffix = moves ? BYTES__N : NOTHING;
    ty = ty2;
  } else {
    return null;
  }
  const name3 = concat(stem, suffix);
  const other = internStr(tu, name3.bytes());
  const s = tu.syms[tu.idents[other].sym];
  const hasNoSize = isInt(tu, ty) && s.kind === SY_BUILTIN && s.v > S_RELEASE;
  return !hasNoSize ? [other, ty] : null;
}

/** The name has been read, and the parenthesis comes next. */
export function rareBuiltin(tu: Tu, id: u32): Ex | null {
  "use cold";
  if (isGeneric(tu, id)) {
    next(tu);
    const e = callOfGeneric(tu, id, []);
    expect(tu, RP);
    return e;
  }
  const x: [u32, u32] | null = forOtherType(tu, id);
  if (x === null) return null;
  const other = x[0];
  const ty = x[1];
  const s = tu.syms[lookup(tu, other)].copy();
  if (!isFloat(tu, ty) && !isHalf(tu, ty)) {
    next(tu);
    const p = rvx(keptPointerArg(tu).n, ptrTo(tu, ty));
    const e2 = s.kind === SY_BUILTIN ? atomicBuiltin(tu, other, s.v, p) : callOfGeneric(tu, other, [p]);
    expect(tu, RP);
    return e2;
  }
  let e: Ex;
  if (s.kind === SY_BUILTIN) {
    e = builtin(tu, other, s.v);
  } else {
    const function_: Ex | null = libraryFunction(tu, other);
    if (function_ !== null) {
      e = call(tu, function_);
    } else {
      return rareBuiltin(tu, other);
    }
  }
  const x2 = e.k === ExKind.E_RV && e.ty === T_FLOAT;
  if (x2) {
    const x3 = cast(tu, e, ty);
    return x3;
  }
  return e;
}

/** What `__memcpy_chk` and the like come to, and where the arguments are that it does without. Zero for the last one. */
export function withoutChecks(name: Bytes): [Bytes, i64 | null] {
  const checked: Bytes | null = stripPrefix(name, "__");
  const plain: Bytes | null = checked !== null ? stripSuffix(checked, "_chk") : null;
  if (plain === null) return [name, null];
  const x: Bytes = stripPrefix(plain, "v") ?? plain;
  const dropped: i64 = isText(x, "printf")
    ? i64(1)
    : isText(x, "fprintf")
      ? i64(2)
      : isText(x, "sprintf")
        ? i64(6)
        : isText(x, "snprintf")
          ? i64(12)
          : i64(0);
  return [plain, dropped];
}

/** And what `d` stands for. */
export function signature(name: Bytes): [Bytes, u32] | null {
  const find = (table: string, name2: Bytes): Bytes | null => {
    const key = concat(BYTES_20, name2, BYTES_3A);
    const x: usize | null = memmem(bytesOf(table), key.bytes());
    if (x === null) return null;
    const rest: Bytes = bytesOf(table.slice(x + key.length, table.length));
    return rest.subarray(0, indexOfChar(rest, ch(" ")) ?? rest.length);
  };
  const x: Bytes | null = find(SIGNATURES, name);
  const it: Bytes | null = x !== null ? x : find(FAMILIES, name);
  if (it !== null) return [it, T_DOUBLE];
  if (name.length >= 1 && name[name.length - 1] === ch("f")) {
    const stem: Bytes = name.subarray(0, name.length - 1);
    const x2: Bytes | null = find(FAMILIES, stem);
    if (x2 === null) return null;
    return [x2, T_FLOAT];
  }
  if (name.length >= 1 && name[name.length - 1] === ch("l")) {
    const stem: Bytes = name.subarray(0, name.length - 1);
    const x2: Bytes | null = find(FAMILIES, stem);
    if (x2 === null) return null;
    return [x2, T_LDOUBLE];
  }
  return null;
}

export function libraryFunction(tu: Tu, id: u32): Ex | null {
  "use cold";
  const full = Buf.of(name(tu, id));
  const name2: Bytes = stripPrefix(full.bytes(), "__builtin_") ?? full.bytes();
  const x: [Bytes, i64 | null] = withoutChecks(name2);
  let name3: Bytes = x[0];
  const dropped: i64 | null = x[1];
  const x2: [Bytes, u32] | null = signature(name3);
  if (x2 === null) return null;
  const sig: Bytes = x2[0];
  const real = x2[1];
  const plain = name3.length === full.length ? id : internStr(tu, name3);
  const charp = ptrTo(tu, T_CHAR);
  const list = adjustParameter(tu, tu.tValist);
  const x3 = ptrTo(tu, tu.tWchar);
  let result: u32 | null;
  try {
    result = complexOf(tu, real);
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    result = null;
  }
  if (result === null) return null;
  const complex = result;
  const of = (s: Tu, c: u8): u32 => {
    switch (c) {
      case ch("v"): {
        return T_VOID;
      }
      case ch("i"): {
        return T_INT;
      }
      case ch("l"): {
        return T_LONG;
      }
      case ch("L"): {
        return T_LLONG;
      }
      case ch("z"): {
        return s.tSize;
      }
      case ch("p"): {
        return s.tVoidp;
      }
      case ch("c"): {
        return charp;
      }
      case ch("V"): {
        return list;
      }
      case ch("w"): {
        return x3;
      }
      case ch("d"): {
        return real;
      }
      case ch("x"): {
        return complex;
      }
      default: {
        return T_LDOUBLE;
      }
    }
  };
  const ty = newType(tu, KFUNC, AGG, 1n, 1, of(tu, sig[0]));
  const first = tu.params.length;
  for (let i = 1; i < sig.length; i++) {
    const item = sig[i];
    if (item === ch(".")) continue;
    const v = new Param(of(tu, item), 0, 0, 0);
    tu.params.push(v);
  }
  const n = tu.params.length - first;
  const t = tu.types[ty >>> 2];
  t.len = dropped !== null ? (dropped === 0n ? wrapI64(1n << i64(n)) : dropped) : i64(0);
  const next = endsWithText(sig, ".") ? TF_VARIADIC : 0;
  t.first = first;
  t.n = n;
  t.nall = n;
  t.fl = next;
  const g = linkGlobal(tu.g.link, name3, true);
  const fl =
    isText(name3, "abort") || isText(name3, "exit") || isText(name3, "_exit") || isText(name3, "_Exit") || isText(name3, "longjmp")
      ? X_NORETURN
      : isText(name3, "setjmp")
        ? X_TWICE
        : 0;
  const base = memx(gaddr(tu, g, 0n), ty);
  return new Ex(base.n, base.ty, plain, base.path, base.k, fl, base.bfo, base.bfw);
}

export function threadLocal(tu: Tu, s: u32): Ex {
  const g = gsymOf(tu, s);
  const ty = tu.syms[s].ty;
  const description = descriptionOfThreadLocal(tu.g.link, g);
  const word = gaddr(tu, 0, i64(description));
  if (tu.g.link.memory !== null) {
    const args = gaddr(tu, g, 0n);
    return memx(callRuntime(tu, "__bun_cc_thread_local", I64, [args, word]), ty);
  }
  if (tu.g.options.asksForThreadLocals) return memx(callRuntime(tu, "__tls_get_addr", I64, [word]), ty);
  const distance = load(tu, I64, word, false);
  const x = tu.g.options.target;
  let thread: u32;
  if (x === Arch.X64) {
    const all: u32[] = [];
    thread = tuInsn(tu, I64, "= movq %%fs:0,%0", all, 0, 0);
  } else {
    const all: u32[] = [];
    thread = tuInsn(tu, I64, "= mrs %0,tpidr_el0", all, 0, 0);
  }
  return memx(bin(tu, ADD, I64, thread, distance), ty);
}

export function isLikeAnyFunction(tu: Tu, id: u32): boolean {
  let holds = (tu.syms[lookup(tu, id)].fl & SF_STATIC) !== 0;
  if (!holds) {
    const x2 = tu.idents[id].special;
    holds = x2 < 136 ? tu.g.options.noBuiltin : true;
  }
  return holds;
}

/** The same for a function whose only parameter is complex. */
export function libcCallWithComplex(tu: Tu, id: u32, a: Ex, result: u32): Ex | null {
  "use cold";
  const k = tu.idents[id].special;
  if (isLikeAnyFunction(tu, id)) return null;
  let e: Ex;
  if (k === L_CREAL || k === L_CIMAG) {
    e = partOfNumber(tu, a, k === L_CIMAG);
  } else if (k === L_CONJ) {
    e = unopOfComplex(tu, TILDE, a);
  } else {
    return null;
  }
  return compatible(tu, e.ty, result) ? e : null;
}

/** A call that is better done in place. */
export function libcCall(tu: Tu, id: u32, base: u32, result: u8): Ex | null {
  "use noinline";
  if (isLikeAnyFunction(tu, id)) return null;
  const n = 0 + Math.trunc((tu.args.length - base) / 2);
  const arg = (s: Tu, i: u32): u32 => s.args[base + i * 2];
  const k = tu.idents[id].special;
  let x: Ex | null;
  if ((k === L_MEMCPY || k === L_MEMMOVE || k === L_MEMSET) && n === 3 && isConst(tu, arg(tu, 2))) {
    const size: i64 = nodeImm(tu.ir.nodes[arg(tu, 2)]);
    const d = arg(tu, 0);
    const s = arg(tu, 1);
    let holds = !(size >= 0n && size <= 64n);
    if (!holds) {
      let holds2 = k === L_MEMMOVE;
      if (holds2) {
        let x2: boolean;
        switch (size) {
          case 1n:
          case 2n:
          case 4n:
          case 8n:
          case 16n: {
            x2 = true;
            break;
          }
          default: {
            x2 = false;
          }
        }
        holds2 = !x2;
      }
      holds = holds2;
    }
    if (holds || (k === L_MEMSET && !isConst(tu, s)) || tu.ir.nodes[d].ty !== I64 || (k !== L_MEMSET && tu.ir.nodes[s].ty !== I64))
      return null;
    if (k !== L_MEMSET && tokK(tu.tok) === SEMI && tu.f.atStatement) {
      const n2: u32 | null = moveVariable(tu, d, s, size);
      if (n2 !== null) return rvx(n2, T_VOID);
    }
    const x2: [u32, u32] = twice(tu, d);
    const first = x2[0];
    const again = x2[1];
    let c: u32;
    if (k === L_MEMSET) {
      const z = zero(tu, first, size);
      tu.ir.nodes[z] = tu.ir.nodes[z].withB(tu.ir.nodes[s].b & 255);
      c = z;
    } else if (size === 1n || size === 2n || size === 4n || size === 8n) {
      const mt = UNITS_OF_TABLE[usizeOf(wrapU64(size)) - 1];
      const v = load(tu, mt, s, false);
      c = store(tu, mt, first, v, false);
    } else {
      c = tuCopy(tu, first, s, size);
    }
    x = rvx(comma(tu, c, again), tu.tVoidp);
  } else if (k === L_MEMPCPY && n === 3 && allFrom(0, 3, i => tu.ir.nodes[arg(tu, i)].ty === I64)) {
    const x2: [u32, u32] = twice(tu, arg(tu, 2));
    const size = x2[0];
    const sizeAgain = x2[1];
    const call = callRuntime(tu, "memcpy", I64, [arg(tu, 0), arg(tu, 1), size]);
    const x3: [u32, u32] = twice(tu, call);
    const first = x3[0];
    const again = x3[1];
    const end = bin(tu, ADD, I64, again, sizeAgain);
    x = rvx(comma(tu, first, end), tu.tVoidp);
  } else if (k === L_STRLEN && n === 1) {
    const d = tu.ir.nodes[arg(tu, 0)];
    if (d.op !== GADDR || d.a !== 0) return null;
    const end = tu.g.link.top[LITERALS];
    const x2: u32 | null = literalAt(tu, arg(tu, 0), 1);
    const x3: usize | null = x2 !== null ? positionFrom(x2, end, i => isSame(readArray1(tu.g.link, i), LIBC_CALL_TABLE)) : null;
    x = x3 !== null ? rvx(iconst(tu, I64, i64(x3)), tu.tSize) : null;
  } else if (k === L_ABS && n === 1 && tu.ir.nodes[arg(tu, 0)].ty <= I64) {
    const vt = tu.ir.nodes[arg(tu, 0)].ty;
    const x2: [u32, u32] = twice(tu, arg(tu, 0));
    const first = x2[0];
    const again = x2[1];
    const z = iconst(tu, vt, 0n);
    const c = cmp(tu, C_LT, again, z);
    const neg = bin(tu, SUB, vt, z, again);
    const r = select(tu, c, neg, again);
    x = rvx(comma(tu, first, r), vt === I32 ? T_INT : tu.tPtrdiff);
  } else if (
    (k === L_FABS || k === L_SQRT) &&
    n === 1 &&
    tu.ir.nodes[arg(tu, 0)].ty >= F32 &&
    (k === L_FABS || (mayLeaveErrno(tu) && tu.ir.nodes[arg(tu, 0)].ty !== F80 && tu.ir.nodes[arg(tu, 0)].op !== FCONST))
  ) {
    const a = arg(tu, 0);
    const vt = tu.ir.nodes[a].ty;
    let r: u32;
    if (k === L_FABS && tu.ir.nodes[a].op === FCONST) {
      r = fconst(tu, vt, floatAbs(fval(tu, a)));
    } else {
      const known: LongDouble | null = knownLongDouble(tu, a);
      if (known !== null) {
        r = longDouble(tu, longDoubleAbs(known));
      } else if (k === L_FABS) {
        r = un(tu, FABS, vt, 0, a);
      } else {
        r = convert(tu, SQRT, vt, a);
      }
    }
    x = rvx(r, T_FLOAT + (vt - F32) * 4);
  } else if ((k === L_SQRT || (k >= 119 && k <= 129)) && n >= 1 && n <= 3) {
    const args = arg(tu, Math.min(0, n - 1));
    const args2 = arg(tu, Math.min(1, n - 1));
    const args3 = arg(tu, Math.min(2, n - 1));
    const vt = F64 - bitOf(endsWithText(name(tu, id), "f"));
    let holds = result === vt;
    if (holds) {
      const all: u32[] = [args, args2, args3];
      holds = all.every(x2 => tu.ir.nodes[x2].ty === vt);
    }
    const x2: u32 | null | undefined = holds ? mathInPlace(tu, k, vt, [args, args2, args3], 0, n) : undefined;
    const x3: u32 | null = x2 !== undefined ? x2 : null;
    x = x3 !== null ? rvx(x3, T_FLOAT + (vt - F32) * 4) : null;
  } else if ((k === L_LRINT || k === L_LROUND) && n === 1) {
    const vt = F64 - bitOf(endsWithText(name(tu, id), "f"));
    const how = k === L_LRINT ? L_RINT : L_ROUND;
    const ty = startsWithText(name(tu, id), "ll") ? T_LLONG : T_LONG;
    let x2: u32 | null | undefined;
    if (result === tu.types[ty >>> 2].mt && tu.ir.nodes[arg(tu, 0)].ty === vt && tu.ir.nodes[arg(tu, 0)].op !== FCONST) {
      const all: u32[] = [arg(tu, 0)];
      x2 = mathInPlace(tu, how, vt, all, 0, 1);
    } else {
      x2 = undefined;
    }
    const x3: u32 | null = x2 !== undefined ? x2 : null;
    x = x3 !== null ? rvx(convert(tu, F2I, result, x3), ty) : null;
  } else if ((k === L_RETURN_ADDRESS || k === L_PLACE_OF_RETURN_ADDRESS) && n === 0) {
    tu.f.flags = (tu.f.flags | FN_FRAME) >>> 0;
    const frame = mk(tu, FRAMEADDR, I64, 16, 0, 0, 0, 0);
    let n2: u32 = addOff(tu, frame, 8n);
    if (k === L_RETURN_ADDRESS) n2 = load(tu, I64, n2, false);
    x = rvx(n2, tu.tVoidp);
  } else if (k >= 139 && k <= 141 && n === 0) {
    const x2 = tu.f.ofException;
    const information = x2[0];
    const code = x2[1];
    const isAbnormal = x2[2];
    let v: u32;
    let ty: u32;
    if (k === L_EXCEPTION_INFO) {
      v = information;
      ty = tu.tVoidp;
    } else if (k === L_EXCEPTION_CODE) {
      v = code;
      ty = T_ULONG;
    } else {
      v = isAbnormal;
      ty = T_INT;
    }
    if (v === 0) return err(tu, "there is no exception to ask about here");
    x = rvx(varNode(tu, v), ty);
  } else if ((k === L_ALLOCA || k === L_ALLOCA_OF_MICROSOFT) && n === 1) {
    const size = conv(tu, rvx(arg(tu, 0), tu.ir.nodes[arg(tu, 0)].ty === I32 ? T_INT : T_LLONG), T_LLONG);
    x = rvx(allocaUntilReturn(tu, size), tu.tVoidp);
  } else {
    x = null;
  }
  return x;
}

export function mathInPlace(tu: Tu, k: u8, vt: u8, args: u32[], argsFrom: usize, argsTo: usize): u32 | null {
  if (k === L_COPYSIGN && argsTo - argsFrom === 2) {
    const a = args[argsFrom];
    const b = args[argsFrom + 1];
    const sign: i64 = vt === F32 ? -0x80000000n : -0x8000000000000000n;
    const rest = iconst(tu, vt - 2, ~sign);
    const sign2 = iconst(tu, vt - 2, sign);
    const a2 = rawBits(tu, a);
    const b2 = rawBits(tu, b);
    const a3 = bin(tu, AND, vt - 2, a2, rest);
    const b3 = bin(tu, AND, vt - 2, b2, sign2);
    const bits = bin(tu, OR, vt - 2, a3, b3);
    return fromBits(tu, bits, vt);
  }
  const isNumber = (given: u32): boolean => {
    let holds = tu.ir.nodes[given].op === FCONST;
    if (holds) {
      const x = fval(tu, given);
      holds = rawEquals(x, x);
    }
    return holds;
  };
  if (allFrom(argsFrom, argsTo, i => isNumber(args[i]))) {
    const x: raw64 = fval(tu, args[argsFrom]);
    const last: raw64 = fval(tu, args[argsFrom + (argsTo - argsFrom - 1)]);
    const x2 = argsTo - argsFrom;
    const v: raw64 =
      k === L_SQRT && x2 === 1 && x >= 0 && !isStrict(tu)
        ? floatSqrt(x)
        : k === L_FLOOR && x2 === 1
          ? floatFloor(x)
          : k === L_CEIL && x2 === 1
            ? floatCeil(x)
            : k === L_TRUNC && x2 === 1
              ? floatTrunc(x)
              : k === L_ROUNDEVEN && x2 === 1
                ? floatRoundTiesEven(x)
                : k === L_ROUND && x2 === 1
                  ? floatRound(x)
                  : k === L_FMAX && x2 === 2 && !rawEquals(x, last)
                    ? floatMax(x, last)
                    : k === L_FMIN && x2 === 2 && !rawEquals(x, last)
                      ? floatMin(x, last)
                      : rawOf(0x7ff8000000000000n);
    if (rawEquals(v, v)) return fconst(tu, vt, v);
  }
  const features = tuFeaturesWith(tu, vt);
  const r = vt === F32 ? ch("s") : ch("d");
  const u = (k - L_FLOOR) & 255;
  const x = tu.g.options.target;
  const x2 = argsTo - argsFrom;
  let text: string;
  if (x === Arch.X64 && k >= 119 && k <= 124 && x2 === 1 && !features.and(SSE4_1).isZero()) {
    const how = MATH_IN_PLACE_TABLE[k - L_FLOOR];
    text = `=0u${u} ~rounds${utf8Of(r)} $${how},%1,[%1,]%0`;
  } else if (x === Arch.X64 && k === L_FMA && x2 === 3 && !features.and(FMA).isZero()) {
    text = `=trru${u} vfmadd213s${utf8Of(r)} %3,%2,%0`;
  } else if (x === Arch.Arm64 && k >= 119 && k <= 125 && x2 === 1) {
    const how = "mpzxina".charCodeAt(k - L_FLOOR);
    text = `=ru${u} frint${utf8Of(how)} %${utf8Of(r)}0,%${utf8Of(r)}1`;
  } else if (x === Arch.Arm64 && k === L_FMAX && x2 === 2) {
    text = `=rru${u} fmaxnm %${utf8Of(r)}0,%${utf8Of(r)}1,%${utf8Of(r)}2`;
  } else if (x === Arch.Arm64 && k === L_FMIN && x2 === 2) {
    text = `=rru${u} fminnm %${utf8Of(r)}0,%${utf8Of(r)}1,%${utf8Of(r)}2`;
  } else if (x === Arch.Arm64 && k === L_FMA && x2 === 3) {
    text = `=rrru${u} fmadd %${utf8Of(r)}0,%${utf8Of(r)}1,%${utf8Of(r)}2,%${utf8Of(r)}3`;
  } else {
    return null;
  }
  return tuInsn(tu, vt, text, args, argsFrom, argsTo);
}

/** A variable whose bytes are copied as a whole can stay in a register. */
export function moveVariable(tu: Tu, d: u32, s: u32, size: i64): u32 | null {
  const whole = (me: Tu, n: u32): u32 | null => {
    const x = me.ir.nodes[n];
    const v = me.ir.vars[x.op === LADDR && x.b === 0 ? x.a : 0];
    return v.mt <= F64 && i64(v.size) === size && (v.fl & V_VOLATILE) === 0 ? x.a : null;
  };
  const to: u32 | null = whole(tu, d);
  const from: u32 | null = whole(tu, s);
  const x: u32 | null = to ?? from;
  if (x === null) return null;
  const mt = tu.ir.vars[x].mt;
  for (const v of [to, from] as const) {
    if (v === null) continue;
    tu.ir.vars[v].addrs--;
    if (tu.ir.vars[v].addrs === 0) tu.ir.vars[v].fl &= ~V_ADDR & 255;
  }
  let value: u32;
  if (from === null) {
    value = load(tu, mt, s, false);
  } else {
    const n = varNode(tu, from);
    const other = tu.ir.vars[from].mt;
    if (other === mt) {
      value = n;
    } else if (mt < I32) {
      value = tuExt(tu, mt, n);
    } else {
      value = un(tu, BITCAST, mt, 0, n);
    }
  }
  return to !== null ? setVar(tu, to, value) : store(tu, mt, d, value, false);
}

export function select(tu: Tu, c: u32, x: u32, y: u32): u32 {
  if (isConst(tu, c)) {
    if (nodeImm(tu.ir.nodes[c]) !== 0n) return x;
    return y;
  }
  const fc = tu.ir.nodes[c].fl;
  const need = Math.min(Math.max(fc >> 4, 1) + 2, 15);
  return mk(tu, SELECT, tu.ir.nodes[x].ty, (fc & INHERITED) | (need << 4), 0, c, x, y);
}

export function arg(tu: Tu): Ex {
  const e = assignment(tu);
  const e2 = rv(tu, e);
  endOfArg(tu);
  return e2;
}

export function endOfArg(tu: Tu): void {
  if (tokK(tu.tok) !== RP) {
    expect(tu, LEX_COMMA);
    if (tokK(tu.tok) === RP) return err(tu, "expression expected");
  }
}

export function keptArg(tu: Tu): Ex {
  let e: Ex = arg(tu);
  if (e.k === ExKind.E_RV) {
    const next = stash(tu, e.n);
    e = e.withN(next);
  }
  return e;
}

export function pointer(tu: Tu, e: Ex): Ex {
  if (kind(tu, e.ty) !== KPTR) return err(tu, "pointer required");
  return e;
}

export function pointerArg(tu: Tu): Ex {
  const e = arg(tu);
  return pointer(tu, e);
}

export function keptPointerArg(tu: Tu): Ex {
  const e = keptArg(tu);
  return pointer(tu, e);
}
