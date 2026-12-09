// Made by tools/from-rust/cc.sh.
import { bitOf, ch, rawEquals } from "dough";
import { unreachable } from "../rust/core.ts";
import { chars } from "./own/buf.ts";
import { utf8Of } from "../rust/buf.ts";
import { at2 } from "../rust/lists.ts";
import { AGG, AMP, BAR, CONST, C_ORD, C_UNORD } from "./constants.ts";
import { F32, F80, FCONST, I32, KBOOL, KCOMPLEX, KFLOAT, KHALF, KVOID, LC, LEX_COMMA, LEX_EQ, LEX_NE } from "./constants-2.ts";
import { MINUS, OR, PLUS, PRODUCT, QUOTIENT, RC, SLASH, STAR } from "./constants-3.ts";
import { S_BRT, TF_ATOMIC, T_BOOL, T_FLOAT, T_INT, VOID, X_TEMP } from "./constants-4.ts";
import { Arch } from "./records.ts";
import { Ex, ExKind } from "./records-2.ts";
import { LongDouble } from "./records-4.ts";
import { Parts } from "./records-5.ts";
import { Tu } from "./records-7.ts";
import { COMPUTED_BY_TABLE } from "./tables.ts";
import { FORMAT_QUADRUPLE } from "./tables-2.ts";
import { isHalf } from "./half.ts";
import { tokK } from "./lex.ts";
import { isOutsideOfCode, label, place, stmt, temp, tuEval } from "./stmt.ts";
import { nodeImm } from "./ir.ts";
import { defineUnlessDefined } from "./intrinsic.ts";
import {
  longDoubleAdd,
  longDoubleDiv,
  longDoubleFromF64,
  longDoubleMul,
  longDoubleSub,
  longDoubleToF32,
  longDoubleToF64,
} from "./float.ts";
import { knownLongDouble } from "./init.ts";
import { err } from "./pp.ts";
import { addOff, comma, fconst, fval, iconst, isConst, isStrict, memx, pair, rvx, setVar, varNode } from "./expr.ts";
import { addressOfTemp, bin, cmp, isSimple, rv, stash } from "./expr-2.ts";
import { binop, cast, commonType, conv, discard, truth } from "./expr-3.ts";
import { assign, assignment } from "./expr-4.ts";
import { unop } from "./expr-5.ts";
import { callRuntime } from "./expr-6.ts";
import { isFloat, kind, newType } from "./types.ts";
import { eat, expect } from "./unit.ts";

export function isComplex(tu: Tu, ty: u32): boolean {
  return kind(tu, ty) === KCOMPLEX;
}

export function complexOf(tu: Tu, real: u32): u32 {
  const t = tu.types[real >>> 2].copy();
  const real2 = t.kind === KHALF ? t.base >>> 2 : t.kind;
  let x: boolean;
  switch (t.kind) {
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
    case 7:
    case 8:
    case 9:
    case 10:
    case 11:
    case 12:
    case 15:
    case 16:
    case 17:
    case KHALF: {
      x = true;
      break;
    }
    default: {
      x = false;
    }
  }
  if (!x) return err(tu, "unsupported: complex numbers of this type");
  if (tu.complexTypes[real2] === 0) {
    const t2 = tu.types[(real2 << 2) >>> 2].copy();
    const next = newType(tu, KCOMPLEX, AGG, t2.size * 2n, t2.align, (real2 << 2) >>> 0);
    tu.complexTypes[real2] = next;
  }
  return tu.complexTypes[real2];
}

export function realType(tu: Tu, ty: u32): u32 {
  const t = tu.types[ty >>> 2];
  if (t.kind === KCOMPLEX) return t.base;
  return ty;
}

export function commonComplexType(tu: Tu, a: u32, b: u32): u32 {
  "use cold";
  const x = realType(tu, a);
  const y = realType(tu, b);
  const p = kind(tu, x);
  const q = kind(tu, y);
  const real = p >= 2 && p < 7 && q >= 2 && q < 7 && isComplex(tu, a) && isComplex(tu, b) ? Math.max(p, q) << 2 : commonType(tu, x, y);
  return complexOf(tu, real);
}

export function isKnown(tu: Tu, n: u32): boolean {
  const x2 = tu.ir.nodes[n].op;
  return x2 === CONST || x2 === FCONST || knownLongDouble(tu, n) !== null;
}

/** In this type, for any number of uses. */
export function keptAs(tu: Tu, e: Ex, ty: u32): Ex {
  const n = conv(tu, e, ty);
  return rvx(isKnown(tu, n) ? n : stash(tu, n), ty);
}

export function complexFrom(tu: Tu, real: Ex, imaginary: Ex, ty: u32): Ex {
  const base = tu.types[ty >>> 2].base;
  const real2 = keptAs(tu, real, base);
  const imaginary2 = keptAs(tu, imaginary, base);
  return pair(real2.n, imaginary2.n, ty);
}

/** Of a value. */
export function partsOf(tu: Tu, e: Ex): Parts {
  const base = realType(tu, e.ty);
  const x = isComplex(tu, e.ty);
  if (x) return new Parts(rvx(e.n, base), rvx(e.aux, base));
  return new Parts(e, null);
}

export function zeroOf(tu: Tu, ty: u32): Ex {
  const zero = rvx(iconst(tu, I32, 0n), T_INT);
  return cast(tu, zero, ty);
}

/** The address is simple. */
export function placesOfParts(tu: Tu, e: Ex): [Ex, Ex] {
  const t = tu.types[e.ty >>> 2].copy();
  const x = memx(e.n, (t.base | (e.ty & 3)) >>> 0);
  const at = addOff(tu, e.n, t.size / 2n);
  const x2 = memx(at, (t.base | (e.ty & 3)) >>> 0);
  return [x, x2];
}

export function loadComplex(tu: Tu, e: Ex): Ex {
  "use cold";
  if (!isSimple(tu, e.n)) {
    const next = stash(tu, e.n);
    e = e.withN(next);
  }
  const x: [Ex, Ex] = placesOfParts(tu, e);
  const real = x[0];
  const imaginary = x[1];
  return complexFrom(tu, real, imaginary, e.ty);
}

export function storeComplex(tu: Tu, l: Ex, r: Ex): Ex {
  "use cold";
  if (!isSimple(tu, l.n)) {
    const next = stash(tu, l.n);
    l = l.withN(next);
  }
  const r2 = toComplex(tu, r, l.ty);
  const parts: [Ex, Ex] = placesOfParts(tu, l);
  const all: Ex[] = [parts[0], parts[1]];
  const all2: u32[] = [r2.n, r2.aux];
  for (let i = 0; i < 2; i++) {
    const place = all[i];
    const n = all2[i];
    const s = assign(tu, place, rvx(n, (place.ty & 0xfffffffc) >>> 0));
    discard(tu, s);
  }
  return r2;
}

export function complexInMemory(tu: Tu, e: Ex): Ex {
  const room = memx(addressOfTemp(tu, e.ty), e.ty);
  storeComplex(tu, room, e);
  return new Ex(room.n, room.ty, room.aux, room.path, room.k, X_TEMP, room.bfo, room.bfw);
}

export function toComplex(tu: Tu, e: Ex, to: u32): Ex {
  "use cold";
  const e2 = rv(tu, e);
  const x = partsOf(tu, e2);
  const real = x.real;
  const imaginary: Ex | null = x.imaginary;
  if (imaginary !== null && real.ty === tu.types[to >>> 2].base) return pair(e2.n, e2.aux, to);
  const x3 = kind(tu, real.ty);
  let x2: boolean;
  switch (x3) {
    case KVOID:
    case 18:
    case 19:
    case 20:
    case 21:
    case 22:
    case 23:
    case 24: {
      x2 = true;
      break;
    }
    default: {
      x2 = false;
    }
  }
  if (x2) return err(tu, "bad conversion");
  const imaginary2 = imaginary !== null ? imaginary : zeroOf(tu, T_INT);
  return complexFrom(tu, real, imaginary2, to);
}

export function realPart(tu: Tu, e: Ex): Ex {
  return partsOf(tu, e).real;
}

export function convFromComplex(tu: Tu, e: Ex, to: u32): u32 {
  "use cold";
  const x = kind(tu, to);
  switch (x) {
    case KBOOL: {
      return truth(tu, e);
    }
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
    case 7:
    case 8:
    case 9:
    case 10:
    case 11:
    case 12:
    case 13:
    case 14:
    case 15:
    case 16:
    case 17:
    case KHALF: {
      return conv(tu, realPart(tu, e), to);
    }
    default: {
      return err(tu, "bad conversion");
    }
  }
}

/** One or zero. */
export function truthOfComplex(tu: Tu, e: Ex): u32 {
  "use cold";
  const base = tu.types[e.ty >>> 2].base;
  const a = conv(tu, rvx(e.n, base), T_BOOL);
  const b = conv(tu, rvx(e.aux, base), T_BOOL);
  return bin(tu, OR, I32, a, b);
}

/** One node that converts a value and puts it into two variables. */
export function setParts(tu: Tu, variables: [u32, u32], e: Ex, ty: u32): u32 {
  const x = partsOf(tu, e);
  const real = x.real;
  const imaginary: Ex | null = x.imaginary;
  const base = tu.types[ty >>> 2].base;
  const imaginary2 = imaginary !== null ? imaginary : zeroOf(tu, T_INT);
  const a = conv(tu, real, base);
  const b = conv(tu, imaginary2, base);
  const a2 = setVar(tu, variables[0], a);
  const b2 = setVar(tu, variables[1], b);
  return comma(tu, a2, b2);
}

/** `__real__` and `__imag__`. */
export function partOfNumber(tu: Tu, e: Ex, isImaginary: boolean): Ex {
  if (e.k === ExKind.E_MEM && isComplex(tu, e.ty) && (tu.types[e.ty >>> 2].fl & TF_ATOMIC) === 0)
    return at2(placesOfParts(tu, e), bitOf(isImaginary));
  const value = rv(tu, e);
  const x = partsOf(tu, value);
  const real = x.real;
  const imaginary: Ex | null = x.imaginary;
  const x3 = kind(tu, real.ty);
  let x2: boolean;
  switch (x3) {
    case KVOID:
    case 18:
    case 19:
    case 20:
    case 21:
    case 22:
    case 23:
    case 24: {
      x2 = true;
      break;
    }
    default: {
      x2 = false;
    }
  }
  if (x2) return err(tu, "invalid operand");
  if (imaginary !== null && isImaginary) return imaginary;
  if (imaginary !== null && !isImaginary) return real;
  if (imaginary === null && isImaginary) {
    discard(tu, real);
    return zeroOf(tu, real.ty);
  }
  return e.k === ExKind.E_COND ? value : e;
}

/** The tilde gives the conjugate. */
export function unopOfComplex(tu: Tu, k: u8, e: Ex): Ex {
  const base = tu.types[e.ty >>> 2].base;
  const real = rvx(e.n, base);
  const imaginary = rvx(e.aux, base);
  let real2: Ex = real;
  let imaginary2: Ex = imaginary;
  if (k === MINUS) real2 = unop(tu, MINUS, real2);
  if (k !== PLUS) imaginary2 = unop(tu, MINUS, imaginary2);
  return complexFrom(tu, real2, imaginary2, e.ty);
}

export function partsIn(tu: Tu, e: Ex, ty: u32): Parts {
  const x = partsOf(tu, e);
  const real = x.real;
  const imaginary: Ex | null = x.imaginary;
  return new Parts(keptAs(tu, real, ty), imaginary !== null ? keptAs(tu, imaginary, ty) : null);
}

/** `a * b + c * d`, or the difference. */
export function twoProducts(tu: Tu, given: [Ex, Ex], k: u8, given2: [Ex, Ex]): Ex {
  const a = given[0];
  const b = given[1];
  const c = given2[0];
  const d = given2[1];
  const first = binop(tu, STAR, a, b);
  const second = binop(tu, STAR, c, d);
  return binop(tu, k, first, second);
}

export function binopOfComplex(tu: Tu, k: u8, l: Ex, r: Ex): Ex {
  "use cold";
  const ty = commonComplexType(tu, l.ty, r.ty);
  const base = tu.types[ty >>> 2].base;
  const wider = isHalf(tu, base) ? T_FLOAT : base;
  const l2 = partsIn(tu, l, wider);
  const r2 = partsIn(tu, r, wider);
  const a = l2.real;
  const c = r2.real;
  const zero = zeroOf(tu, wider);
  let real: Ex;
  let imaginary: Ex;
  const b = l2.imaginary;
  const d = r2.imaginary;
  if (k === LEX_EQ || k === LEX_NE) {
    const b2 = b ?? zero;
    const d2 = d ?? zero;
    const real2 = binop(tu, k, a, c);
    const imaginary2 = binop(tu, k, b2, d2);
    return binop(tu, k === LEX_EQ ? AMP : BAR, real2, imaginary2);
  }
  if ((k === PLUS || k === MINUS) && b !== null && d !== null) {
    real = binop(tu, k, a, c);
    imaginary = binop(tu, k, b, d);
  } else if (
    (k === PLUS && b !== null && d === null) ||
    (k === PLUS && b === null && d !== null) ||
    (k === MINUS && b !== null && d === null)
  ) {
    const it =
      k === PLUS && b !== null && d === null
        ? b
        : k === PLUS && b === null && d !== null
          ? d
          : k === MINUS && b !== null && d === null
            ? b
            : unreachable();
    real = binop(tu, k, a, c);
    imaginary = it;
  } else if (k === MINUS && b === null && d !== null) {
    real = binop(tu, k, a, c);
    imaginary = unop(tu, MINUS, d);
  } else if ((k === STAR || k === SLASH) && b !== null && d === null) {
    real = binop(tu, k, a, c);
    imaginary = binop(tu, k, b, c);
  } else if (k === STAR && b === null && d !== null) {
    real = binop(tu, k, a, c);
    imaginary = binop(tu, k, a, d);
  } else if (k === STAR && b !== null && d !== null) {
    const pair: [Ex, Ex] = product(tu, [a, b, c, d]);
    real = pair[0];
    imaginary = pair[1];
  } else if (k === SLASH && d !== null) {
    const pair: [Ex, Ex] = quotient(tu, [a, b ?? zero, c, d]);
    real = pair[0];
    imaginary = pair[1];
  } else {
    return err(tu, "invalid operands");
  }
  return complexFrom(tu, real, imaginary, ty);
}

export function product(tu: Tu, parts: [Ex, Ex, Ex, Ex]): [Ex, Ex] {
  const a = parts[0];
  const b = parts[1];
  const c = parts[2];
  const d = parts[3];
  const ty = parts[0].ty;
  const real = twoProducts(tu, [a, c], MINUS, [b, d]);
  const imaginary = twoProducts(tu, [a, d], PLUS, [b, c]);
  const x = isFloat(tu, ty);
  const isUnordered = x ? cmp(tu, C_UNORD, real.n, imaginary.n) : 0;
  const isKnown = isConst(tu, isUnordered);
  if (isUnordered === 0 || (isKnown && (nodeImm(tu.ir.nodes[isUnordered]) === 0n || isOutsideOfCode(tu)))) return [real, imaginary];
  const mt = tu.types[ty >>> 2].mt;
  const variables = temp(tu, mt);
  const variables2 = temp(tu, mt);
  const done = label(tu);
  const set = (me: Tu, values: [Ex, Ex]): void => {
    const all: u32[] = [variables, variables2];
    const all2: Ex[] = [values[0], values[1]];
    for (let i = 0; i < 2; i++) {
      const v = all[i];
      const value = all2[i];
      const n = setVar(me, v, value.n);
      tuEval(me, n);
    }
  };
  set(tu, [real, imaginary]);
  const x2 = varNode(tu, variables);
  const y = varNode(tu, variables2);
  const isOrdered = cmp(tu, C_ORD, x2, y);
  stmt(tu, S_BRT, 1, isOrdered, done);
  const again: [Ex, Ex] = computedBy(tu, "product", PRODUCT, parts);
  set(tu, again);
  place(tu, done);
  return [rvx(x2, ty), rvx(y, ty)];
}

export function quotient(tu: Tu, parts: [Ex, Ex, Ex, Ex]): [Ex, Ex] {
  const a = parts[0];
  const b = parts[1];
  const c = parts[2];
  const d = parts[3];
  const ty = parts[0].ty;
  const mt = tu.types[ty >>> 2].mt;
  const all: Ex[] = [parts[0], parts[1], parts[2], parts[3]];
  if (all.every(x => tu.ir.nodes[x.n].op === FCONST) && mt !== F80 && !isStrict(tu)) {
    const exact = (it: Ex): LongDouble => longDoubleFromF64(FORMAT_QUADRUPLE, fval(tu, it.n));
    const a2 = exact(parts[0]);
    const b2 = exact(parts[1]);
    const c2 = exact(parts[2]);
    const d2 = exact(parts[3]);
    const below = longDoubleAdd(longDoubleMul(c2, c2), longDoubleMul(d2, d2));
    const above = longDoubleAdd(longDoubleMul(a2, c2), longDoubleMul(b2, d2));
    const above2 = longDoubleSub(longDoubleMul(b2, c2), longDoubleMul(a2, d2));
    const result: raw64 = mt === F32 ? +longDoubleToF32(longDoubleDiv(above, below)) : longDoubleToF64(longDoubleDiv(above, below));
    const result2: raw64 = mt === F32 ? +longDoubleToF32(longDoubleDiv(above2, below)) : longDoubleToF64(longDoubleDiv(above2, below));
    const all2: raw64[] = [result, result2];
    if (!all2.some(x => !rawEquals(x, x)) || isOutsideOfCode(tu))
      return [rvx(fconst(tu, mt, result), ty), rvx(fconst(tu, mt, result2), ty)];
  }
  if (isFloat(tu, ty) && !isOutsideOfCode(tu)) return computedBy(tu, "quotient", QUOTIENT, parts);
  const below = twoProducts(tu, [c, c], PLUS, [d, d]);
  const below2 = keptAs(tu, below, below.ty);
  const real = twoProducts(tu, [a, c], PLUS, [b, d]);
  const imaginary = twoProducts(tu, [b, c], MINUS, [a, d]);
  return [binop(tu, SLASH, real, below2), binop(tu, SLASH, imaginary, below2)];
}

export function computedBy(tu: Tu, name: string, text: string, parts: [Ex, Ex, Ex, Ex]): [Ex, Ex] {
  const ty = parts[0].ty;
  const x = tu.types[ty >>> 2].mt;
  const x2 = tu.g.options.target;
  const words: [string, string, string] =
    x === F80 && x2 === Arch.X64
      ? ["0x1p16383L", "0x1p-16382L", "0x1p63L"]
      : x === F80 && x2 === Arch.Arm64
        ? ["0x1p16383L", "0x1p-16382L", "0x1p112L"]
        : ["0x1p1023", "0x1p-1022", "0x1p52"];
  const real = COMPUTED_BY_TABLE[kind(tu, ty) - KFLOAT];
  const name2 = `complex ${name} ${real}`;
  defineUnlessDefined(tu, name2, (): [string, string] => {
    const half = words[0];
    const normal = words[1];
    const by = words[2];
    const all = chars(text);
    const parameters = `${real}*z,${real} a,${real} b,${real} c,${real} d`;
    const x3 = `void(${parameters})`;
    const all2: Gc<string[]> = [];
    for (const item of all) {
      let x3: string;
      switch (item) {
        case ch("T"): {
          x3 = real;
          break;
        }
        case ch("H"): {
          x3 = half;
          break;
        }
        case ch("N"): {
          x3 = normal;
          break;
        }
        case ch("E"): {
          x3 = by;
          break;
        }
        default: {
          x3 = utf8Of(item);
        }
      }
      all2.push(x3);
    }
    return [x3, all2.join("")];
  });
  const result = complexOf(tu, ty);
  const result2 = memx(addressOfTemp(tu, result), result);
  const a = parts[0].n;
  const b = parts[1].n;
  const c = parts[2].n;
  const d = parts[3].n;
  const call = callRuntime(tu, name2, VOID, [result2.n, a, b, c, d]);
  tuEval(tu, call);
  const x3: [Ex, Ex] = placesOfParts(tu, result2);
  const real2 = x3[0];
  const imaginary = x3[1];
  return [rv(tu, real2), rv(tu, imaginary)];
}

/** `{real, imaginary}`, of which the brace has been read. */
export function complexInBraces(tu: Tu, ty: u32): Ex {
  let e: Ex = zeroOf(tu, T_INT);
  if (eat(tu, LC)) {
    e = complexInBraces(tu, ty);
  } else if (tokK(tu.tok) !== RC) {
    e = assignment(tu);
  }
  if (eat(tu, LEX_COMMA) && tokK(tu.tok) !== RC) {
    const real = keptAs(tu, e, tu.types[ty >>> 2].base);
    const imaginary = assignment(tu);
    e = complexFrom(tu, real, imaginary, ty);
    eat(tu, LEX_COMMA);
  }
  expect(tu, RC);
  return e;
}
