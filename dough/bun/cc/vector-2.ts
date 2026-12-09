// Made by tools/from-rust/cc.sh.
import { bitOf, bitsOf32, i64, int, wrapU64 } from "dough";
import { isSame, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { bytesOf32, bytesOf64, zeros } from "../rust/buf.ts";
import { allFrom } from "../rust/lists.ts";
import { checkedAddU32, log32, nextPowerOfTwo } from "../rust/integers.ts";
import { AMP, BAR, BITCAST, CARET, CONST } from "./constants.ts";
import { F32, F64, F80, FCONST, F_VOL, GADDR, G_CONSTANT, I16, I32, I8, LEX_LT, LEX_SHL, LEX_SHR, LOAD } from "./constants-2.ts";
import { MINUS, NEG, PERCENT, PLUS, SUB } from "./constants-3.ts";
import { TILDE, T_DOUBLE, T_FLOAT, T_INT, T_USHORT, V128, X_TEMP } from "./constants-4.ts";
import { Arch } from "./records.ts";
import { Element, Ex, ExKind } from "./records-2.ts";
import { Kept } from "./records-4.ts";
import { Tu } from "./records-7.ts";
import { MT_SIZE, SCALAR_TYPE_TABLE } from "./tables.ts";
import { join, lane, registerFrom, sourceOfSplat, tuRereadable, tuSameBits, tuValueOfBytes } from "./vector-lanes.ts";
import { isHalf } from "./half.ts";
import { shuffle } from "./vector-shuffle-2.ts";
import { nodeImm } from "./ir.ts";
import {
  archOf,
  castVector,
  elementAt,
  elementIsFloat,
  elementOf,
  elementSigned,
  elementToCompute,
  inRegister,
  integerOfSize,
  keepVector,
  negativeOf,
  registers,
  sizeOf,
  sizeOfParts,
  tuBytesOf,
  vectorCompute,
  vectorConvert,
  vectorFrom,
  vectorFullOf,
  vectorLike,
  vectorOfParts,
  vectorShiftAll,
} from "./vector.ts";
import { err } from "./pp.ts";
import { fconst, fval, iconst, isConst, memx, rvx, un } from "./expr.ts";
import { addressOfTemp, bin, rv, stash } from "./expr-2.ts";
import { binop, conv, discard } from "./expr-3.ts";
import { assign } from "./expr-4.ts";
import { isFloat, isInt, isVector } from "./types.ts";
import { linkRead } from "./link.ts";
import { holdsLiterals } from "./link-2.ts";

export function updateVector(tu: Tu, l: Ex, k: u8, r: Ex, post: boolean): Ex {
  const n = l.k === ExKind.E_MEM ? stash(tu, l.n) : l.n;
  const l2 = new Ex(n, l.ty, l.aux, l.path, l.k, l.fl, l.bfo, l.bfw);
  let old: Ex = rv(tu, l2);
  if (post && old.k === ExKind.E_MEM) {
    const room = temporary(addressOfTemp(tu, l2.ty), (l2.ty & 0xfffffffc) >>> 0);
    const s = assign(tu, room, old);
    discard(tu, s);
    old = room;
  } else if (post) {
    const next = stash(tu, old.n);
    old = old.withN(next);
  }
  const new_ = binop(tu, k, old, r);
  const new2 = assign(tu, l2, new_);
  if (!post) return new2;
  discard(tu, new2);
  return old;
}

export function unopOfVector(tu: Tu, k: u8, e: Ex): Ex {
  "use cold";
  const ty = (e.ty & 0xfffffffc) >>> 0;
  const isFloat2 = isFloat(tu, tu.types[ty >>> 2].base);
  if (k === TILDE) {
    const all = rvx(iconst(tu, I32, -1n), T_INT);
    return binopOfVectors(tu, CARET, e, all);
  }
  if (k === PLUS) return e;
  if (isHalf(tu, tu.types[ty >>> 2].base)) {
    const bits = vectorLike(tu, T_USHORT, tu.types[ty >>> 2].len, ty);
    const e2 = castVector(tu, e, bits);
    const sign = iconst(tu, I32, 0x8000n);
    const e3 = binopOfVectors(tu, CARET, e2, rvx(sign, T_INT));
    return castVector(tu, e3, ty);
  }
  const x: Element | null = elementOf(tu, ty);
  if (!(x !== null && elementIsFloat(x))) {
    const zero = isFloat2 ? rvx(fconst(tu, F64, -0), T_DOUBLE) : rvx(iconst(tu, I32, 0n), T_INT);
    return binopOfVectors(tu, MINUS, zero, e);
  }
  const v = keepIfInParts(tu, e);
  const size = sizeOfParts(tu, ty);
  const parts: Gc<u32[]> = [];
  const end = 0 + Math.trunc(int(tu.types[ty >>> 2].size & 0xffffffffn) / size);
  for (let i = 0; i < end; i++) {
    const part = tuBytesOf(tu, v, size, i);
    const x3 = tu.ir.nodes[part].ty === x.mt && archOf(tu) === Arch.Arm64;
    parts.push(x3 ? un(tu, NEG, x.mt, 0, part) : negativeOf(registers(tu), x, part));
  }
  return vectorOfParts(tu, ty, parts, size);
}

export function keepIfInParts(tu: Tu, e: Ex): Kept {
  if (e.k === ExKind.E_MEM) return keepVector(tu, e);
  return new Kept(e.n, false, e.ty);
}

export function binopOfVectors(tu: Tu, k: u8, l: Ex, r: Ex): Ex {
  "use cold";
  const ty = ((isVector(tu, l.ty) ? l.ty : r.ty) & 0xfffffffc) >>> 0;
  const element: Element | null = elementToCompute(tu, ty);
  const t = tu.types[ty >>> 2].copy();
  const isShift = k === LEX_SHL || k === LEX_SHR;
  if (!isInt(tu, t.base) && (isShift || k === PERCENT || k === AMP || k === CARET || k === BAR)) return err(tu, "invalid operands");
  let count: u32 | null = null;
  if (!isVector(tu, l.ty)) {
    l = vectorFullOf(tu, ty, l);
  } else if (isShift && element !== null && isInt(tu, r.ty)) {
    count = conv(tu, r, T_INT);
  } else if (!isVector(tu, r.ty)) {
    r = vectorFullOf(tu, ty, r);
  } else {
    if (tu.types[r.ty >>> 2].size !== t.size || tu.types[r.ty >>> 2].len !== t.len) return err(tu, "the vectors differ in size");
    if (tu.types[r.ty >>> 2].mt !== t.mt) r = castVector(tu, r, ty);
  }
  let result: u32;
  switch (k) {
    case 46:
    case 47:
    case 48:
    case 49:
    case 50:
    case 51: {
      result = vectorLike(tu, integerOfSize(tu, tu.types[t.base >>> 2].size), t.len, ty);
      break;
    }
    default: {
      result = ty;
    }
  }
  if (element === null) {
    const a = keepVector(tu, l);
    const b = keepVector(tu, r);
    const elements: Gc<Ex[]> = [];
    const end = int(t.len & 0xffffffffn);
    for (let i = 0; i < end; i++) {
      const x = elementAt(tu, a, i);
      const y = elementAt(tu, b, i);
      const e = binop(tu, k, x, y);
      elements.push(asLane(tu, k, e));
    }
    return vectorFrom(tu, result, elements);
  }
  const a = keepIfInParts(tu, l);
  const size = sizeOfParts(tu, ty);
  const parts: Gc<u32[]> = [];
  const count2 = count;
  if (count2 !== null) {
    const count3 = tuRereadable(tu, count2);
    const end = 0 + Math.trunc(int(t.size & 0xffffffffn) / size);
    for (let i = 0; i < end; i++) {
      const x = tuBytesOf(tu, a, size, i);
      parts.push(shiftAll(tu, k, element, size, x, count3));
    }
  } else {
    const b = keepIfInParts(tu, r);
    const most = 0 + Math.trunc(size / element.size);
    const end = 0 + Math.trunc(int(t.size & 0xffffffffn) / size);
    for (let i = 0; i < end; i++) {
      const x = tuBytesOf(tu, a, size, i);
      const y = tuBytesOf(tu, b, size, i);
      const lanes = Math.min(Math.max(int(t.len & 0xffffffffn) - i * most, 0), most);
      parts.push(compute(tu, k, element, lanes, x, y));
    }
  }
  return vectorOfParts(tu, result, parts, size);
}

/** What is true has all bits set. */
export function asLane(tu: Tu, k: u8, e: Ex): Ex {
  if (k < LEX_LT) return e;
  const zero = iconst(tu, I32, 0n);
  return rvx(bin(tu, SUB, I32, zero, e.n), T_INT);
}

export function scalarType(e: Element): u32 {
  if (e.mt === F32) return T_FLOAT;
  if (e.mt === F64) return T_DOUBLE;
  return SCALAR_TYPE_TABLE[log32(e.size)] + bitOf(e.isUnsigned) * 4;
}

/** With so many lanes of two registers. */
export function compute(tu: Tu, k: u8, e: Element, lanes: u32, a: u32, b: u32): u32 {
  if (lanes === 0) return a;
  const ty = tu.ir.nodes[a].ty;
  const known: Bytes | null = tuBytesOfConstant(tu, b);
  const size = nextPowerOfTwo(lanes * e.size);
  const areKnown = known !== null && tuBytesOfConstant(tu, a) !== null;
  if (k === LEX_SHL || k === LEX_SHR) {
    const count: u32 | null = whatIsInAllLanes(tu, b, e, size);
    if (count !== null) {
      const count2 = conv(tu, rvx(count, scalarType(e)), T_INT);
      const count3 = tuRereadable(tu, count2);
      return shiftAll(tu, k, e, size, a, count3);
    }
  }
  if (!areKnown && lanes > 1) {
    const n: u32 | null = vectorCompute(registers(tu), k, e, a, b);
    if (n !== null) return n;
  }
  const a2 = tuRereadable(tu, a);
  const b2 = tuRereadable(tu, b);
  if (ty > V128) {
    const half = Math.min(lanes, 0 + Math.trunc(sizeOf(ty - 1) / e.size));
    const x = lane(tu, a2, ty - 1, 0);
    const y = lane(tu, b2, ty - 1, 0);
    const low = compute(tu, k, e, half, x, y);
    const x2 = lane(tu, a2, ty - 1, 1);
    const y2 = lane(tu, b2, ty - 1, 1);
    const high = compute(tu, k, e, lanes - half, x2, y2);
    return join(registers(tu), low, high, sizeOf(ty - 1));
  }
  const scalar = scalarType(e);
  const values: Gc<u32[]> = [];
  const to = k < LEX_LT ? e : elementSigned(e);
  for (let i = 0; i < lanes; i++) {
    const x = lane(tu, a2, e.mt, i);
    const y = lane(tu, b2, e.mt, i);
    const value = binop(tu, k, rvx(x, scalar), rvx(y, scalar));
    const value2 = asLane(tu, k, value);
    values.push(conv(tu, value2, scalarType(to)));
  }
  const n = registerFrom(tu, size, to.mt, values, 0, values.length);
  return tuSameBits(tu, n, ty);
}

/** `count` may be read any number of times. */
export function shiftAll(tu: Tu, k: u8, e: Element, size: u32, a: u32, count: u32): u32 {
  const ty = tu.ir.nodes[a].ty;
  if (!isConst(tu, count) || tuBytesOfConstant(tu, a) === null) {
    const n: u32 | null = vectorShiftAll(registers(tu), k, e, a, count);
    if (n !== null) return n;
  }
  const a2 = tuRereadable(tu, a);
  if (ty > V128) {
    const low = lane(tu, a2, ty - 1, 0);
    const high = lane(tu, a2, ty - 1, 1);
    const low2 = shiftAll(tu, k, e, 0 + Math.trunc(size / 2), low, count);
    const high2 = shiftAll(tu, k, e, 0 + Math.trunc(size / 2), high, count);
    return join(registers(tu), low2, high2, 0 + Math.trunc(size / 2));
  }
  const scalar = scalarType(e);
  const values: Gc<u32[]> = [];
  const end = 0 + Math.trunc(size / e.size);
  for (let i = 0; i < end; i++) {
    const x = lane(tu, a2, e.mt, i);
    const value = binop(tu, k, rvx(x, scalar), rvx(count, T_INT));
    values.push(conv(tu, value, scalar));
  }
  return registerFrom(tu, size, e.mt, values, 0, values.length);
}

export function whatIsInAllLanes(tu: Tu, n: u32, e: Element, size: u32): u32 | null {
  const bytes: Bytes | null = tuBytesOfConstant(tu, n);
  if (bytes !== null) {
    const at = e.size;
    const first = bytes.subarray(0, at);
    const rest = bytes.subarray(at, size);
    const first2 = first;
    const rest2 = rest;
    const size2 = first2.length;
    const count = Math.trunc((rest2.length + size2 - 1) / size2);
    const areAlike = allFrom(0, count, i => {
      const it = rest2.subarray(i * size2, Math.min(i * size2 + size2, rest2.length));
      const it2 = it;
      return isSame(it2, first2);
    });
    return areAlike ? tuValueOfBytes(tu, e.mt, bytes) : null;
  }
  return sourceOfSplat(tu, n, e.mt);
}

/** `__builtin_convertvector` */
export function convertVector(tu: Tu, e: Ex, to: u32): Ex {
  const to2 = (to & 0xfffffffc) >>> 0;
  if (!isVector(tu, e.ty) || !isVector(tu, to2) || tu.types[e.ty >>> 2].len !== tu.types[to2 >>> 2].len)
    return err(tu, "vectors with the same number of elements required");
  const len = tu.types[to2 >>> 2].len;
  const v = keepVector(tu, e);
  const a: Element | null = elementToCompute(tu, e.ty);
  const b: Element | null = elementToCompute(tu, to2);
  if (a !== null && b !== null && len > 1n && (v.isAddress || tuBytesOfConstant(tu, v.n) === null)) {
    if (!elementIsFloat(a) && !elementIsFloat(b) && a.size >= b.size) {
      const end = int(tu.types[to2 >>> 2].size & 0xffffffffn);
      const all2: Kept[] = [v];
      const all: Gc<i32[]> = [];
      for (let i = 0; i < end; i++) {
        all.push(((0 + Math.trunc(i / b.size)) * a.size + (i % b.size)) | 0);
      }
      return shuffle(tu, all2, all, to2);
    }
    if (a.equals(b)) return castVector(tu, e, to2);
    const larger = a.size > b.size ? e.ty : to2;
    let whole: Element;
    let float: Element;
    if (elementIsFloat(a)) {
      whole = b;
      float = a;
    } else {
      whole = a;
      float = b;
    }
    const x = archOf(tu);
    const wanted = x === Arch.X64 ? 4 : float.size;
    if (elementIsFloat(float) && !elementIsFloat(whole) && whole.size < wanted) {
      const isUnsigned = whole.isUnsigned && archOf(tu) === Arch.Arm64;
      const base = integerOfSize(tu, i64(wanted)) + bitOf(isUnsigned) * 4;
      const between = vectorLike(tu, base, len, larger);
      const e2 = new Ex(v.n, e.ty, e.aux, e.path, e.k, e.fl, e.bfo, e.bfw);
      const e3 = convertVector(tu, e2, between);
      return convertVector(tu, e3, to2);
    }
    const all = nextPowerOfTwo(int(len & 0xffffffffn));
    const size = Math.max(a.size, b.size);
    let lanes: u32 = 0 + Math.trunc(sizeOfParts(tu, larger) / size);
    while (lanes > 1) {
      const parts: Gc<u32[]> = [];
      const end = 0 + Math.trunc(all / lanes);
      for (let i = 0; i < end; i++) {
        const part = tuBytesOf(tu, v, lanes * a.size, i);
        const ty = inRegister(lanes * b.size);
        const x2: u32 | null = vectorConvert(registers(tu), a, b, ty, part);
        if (x2 !== null) parts.push(x2);
        if (parts.length === 0) break;
      }
      if (parts.length !== 0) return vectorOfParts(tu, to2, parts, lanes * b.size);
      if (lanes * size <= 16) break;
      lanes = 0 + Math.trunc(lanes / 2);
    }
  }
  const elements: Gc<Ex[]> = [];
  const end = int(len & 0xffffffffn);
  for (let i = 0; i < end; i++) {
    elements.push(elementAt(tu, v, i));
  }
  return vectorFrom(tu, to2, elements);
}

/** The bytes of a value that is known by now, and zeros. */
export function tuBytesOfConstant(tu: Tu, n: u32): Bytes | null {
  const bytes: Bytes = zeros(64);
  const d = tu.ir.nodes[n];
  const size = MT_SIZE[d.ty];
  matched: {
    switch (d.op) {
      case FCONST: {
        if (d.ty > F80) {
          bytes.fill(d.b & 255, 0, size);
          break matched;
        }
        if (d.ty === F32) {
          bytes.set(bytesOf32(bitsOf32(Math.fround(fval(tu, n)))));
          break matched;
        }
        if (d.ty === F64) {
          bytes.set(bytesOf64(wrapU64(nodeImm(d))));
          break matched;
        }
        break;
      }
      case CONST: {
        bytes.set(bytesOf64(wrapU64(nodeImm(d))).subarray(0, size));
        break matched;
      }
      case BITCAST: {
        return tuBytesOfConstant(tu, d.a);
      }
      case LOAD: {
        if ((d.fl & F_VOL) === 0 && d.x !== F80 && !(d.x === I8 || d.x === I16)) {
          const address = tu.ir.nodes[d.a];
          const l = tu.g.link;
          const x = nodeImm(address);
          if (!(x >= 0n && x <= 0xffffffffn)) return null;
          const size2 = sizeOf(d.x);
          const offset = int(x);
          if (address.op !== GADDR) return null;
          let at: u32;
          if (address.a === 0) {
            if (!holdsLiterals(l, offset, size2)) return null;
            at = offset;
          } else {
            const g = address.a;
            if ((l.syms[g].fl & G_CONSTANT) === 0) return null;
            const g2 = address.a;
            const x2: u32 | null = checkedAddU32(offset, size2);
            if (x2 === null) return null;
            if (x2 > l.syms[g2].size) return null;
            const g3 = address.a;
            at = int((l.syms[g3].addr - l.base) & 0xffffffffn) + offset;
          }
          linkRead(l, at, bytes.subarray(0, size2));
          break matched;
        }
        break;
      }
    }
    return null;
  }
  return kept(bytes);
}

export function temporary(address: u32, ty: u32): Ex {
  const base = memx(address, ty);
  return new Ex(base.n, base.ty, base.aux, base.path, base.k, X_TEMP, base.bfo, base.bfw);
}
