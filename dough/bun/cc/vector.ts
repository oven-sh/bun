// Made by tools/from-rust/cc.sh.
import { bitOf, ch, i64, int, u64, wrapU64 } from "dough";
import { filled } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { zeros } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { resize } from "../rust/lists.ts";
import { log32, nextPowerOfTwoU64, saturatingMulI64, usizeOf } from "../rust/integers.ts";
import { ADD, AGG, ALIGNED, ASSIGN, AVX, AVX2, AVX512F, DOT } from "./constants.ts";
import {
  F32,
  F64,
  F80,
  FN_256,
  FN_512,
  F_VOL,
  I32,
  I64,
  KHALF,
  KLDOUBLE,
  KPTR,
  KVECTOR,
  KVOID,
  LC,
  LEX_COMMA,
  LOAD,
} from "./constants-2.ts";
import { Q_VOL, RB, RC } from "./constants-3.ts";
import {
  TF_SPREADS,
  TF_UNSIGNED,
  T_I128,
  T_INT,
  T_LLONG,
  T_LONG,
  T_SCHAR,
  T_SHORT,
  V128,
  V256,
  V512,
  VECTOR_MOST_BYTES,
  X_TEMP,
} from "./constants-4.ts";
import { DynRegisters } from "./abstract.ts";
import { Arch } from "./records.ts";
import { Element, Ex, ExKind } from "./records-2.ts";
import { FnIr } from "./records-3.ts";
import { Kept } from "./records-4.ts";
import { Tu, Type, VectorState } from "./records-7.ts";
import { MT_SIZE } from "./tables.ts";
import { IN_REGISTER, VECTOR_UNSIGNED } from "./tables-2.ts";
import { TuAsRegisters } from "./behind.ts";
import { computeOnArm64, convertOnArm64, neon1, shiftOnArm64 } from "./vector-arm64.ts";
import { computeOnX64, convertOnX64, negativeOnX64, shiftOnX64 } from "./vector-x64.ts";
import { join, lane, registerFrom, splat, tuInsn, tuRereadable, tuSameBits, tuValueOfBytes } from "./vector-lanes.ts";
import { isHalf, rounded } from "./half.ts";
import { tokK } from "./lex.ts";
import { tuEval } from "./stmt.ts";
import { nodeImm, vtOf } from "./ir.ts";
import { temporary, tuBytesOfConstant } from "./vector-2.ts";
import { blockVar } from "./init-2.ts";
import { err } from "./pp.ts";
import { addOff, gaddr, iconst, isConst, laddr, load, memx, rvx, store } from "./expr.ts";
import { addressOfTemp, bin, rv } from "./expr-2.ts";
import { cast, conv, discard, hold, ptrAdd, release, tuExt } from "./expr-3.ts";
import { assign, assignment, expr } from "./expr-4.ts";
import { arrayOf, isInt, isVector, isWide, kind, newType, ptrTo } from "./types.ts";
import { linkString } from "./link-2.ts";
import { eat, expect, identifier, next } from "./unit.ts";

export function vectorStateDefault(): VectorState {
  return new VectorState([]);
}

export function elementIsFloat(element: Element): boolean {
  return element.mt > I64;
}

export function elementSign(element: Element): u32 {
  if (element.isUnsigned) return ch("u");
  return ch("s");
}

export function elementSigned(element: Element): Element {
  return new Element(VECTOR_UNSIGNED[log32(element.size)] - bitOf(element.size < 4), element.size, false);
}

/** The type of a vector register with so many bytes. */
export function inRegister(size: u32): u8 {
  return IN_REGISTER[log32(size)];
}

export function sizeOf(mt: u8): u32 {
  return MT_SIZE[mt];
}

export function archOf(tu: Tu): Arch {
  return tu.g.options.target;
}

export function tuRegistersFeaturesWith(tu: Tu, ty: u8): Wide {
  return tuFeaturesWith(tu, ty);
}

export function tuRegistersTypeOf(tu: Tu, n: u32): u8 {
  return tu.ir.nodes[n].ty;
}

export function isLoad(tu: Tu, n: u32): boolean {
  return tu.ir.nodes[n].op === LOAD && (tu.ir.nodes[n].fl & F_VOL) === 0;
}

export function numberIn(tu: Tu, n: u32): i64 | null {
  return isConst(tu, n) ? nodeImm(tu.ir.nodes[n]) : null;
}

export function tuRegistersNumber(tu: Tu, number: i64): u32 {
  return iconst(tu, I32, number);
}

export function scalar(tu: Tu, op: u8, a: u32, b: u32): u32 {
  return bin(tu, op, I32, a, b);
}

export function tuRegistersExt(tu: Tu, mt: u8, n: u32): u32 {
  return tuExt(tu, mt, n);
}

export function tuRegistersInsn(tu: Tu, ty: u8, description: string, operands: u32[]): u32 {
  return tuInsn(tu, ty, description, operands, 0, operands.length);
}

export function tuRegistersSameBits(tu: Tu, n: u32, to: u8): u32 {
  return tuSameBits(tu, n, to);
}

export function tuRegistersValueOfBytes(tu: Tu, mt: u8, bytes: Bytes): u32 {
  return tuValueOfBytes(tu, mt, bytes);
}

export function tuRegistersBytesOfConstant(tu: Tu, n: u32): Bytes | null {
  return tuBytesOfConstant(tu, n);
}

export function tuRegistersRereadable(tu: Tu, n: u32): u32 {
  return tuRereadable(tu, n);
}

/** `k` is the token of the operator. None if there are no instructions for it. */
export function vectorCompute(self: DynRegisters, k: u8, e: Element, a: u32, b: u32): u32 | null {
  const x = self.arch();
  if (x === Arch.X64) return computeOnX64(self, k, e, a, b);
  return computeOnArm64(self, k, e, a, b);
}

export function vectorShiftAll(self: DynRegisters, k: u8, e: Element, a: u32, count: u32): u32 | null {
  const x = self.arch();
  if (x === Arch.X64) return shiftOnX64(self, k, e, a, count);
  return shiftOnArm64(self, k, e, a, count);
}

/** The first lanes, as many as a register of this type holds. */
export function vectorConvert(self: DynRegisters, from: Element, to: Element, ty: u8, n: u32): u32 | null {
  const x = self.arch();
  if (x === Arch.X64) return convertOnX64(self, from, to, ty, n);
  return convertOnArm64(self, from, to, ty, n);
}

/** Of floating point numbers. */
export function negativeOf(self: DynRegisters, e: Element, a: u32): u32 {
  const x = self.arch();
  if (x === Arch.X64) return negativeOnX64(self, e, a);
  return neon1(self, "fneg", e.size, a);
}

export function registers(tu: Tu): DynRegisters {
  return new TuAsRegisters(tu);
}

export function featuresAskedFor(tu: Tu): Wide {
  if (tu.depth === 0) return tu.features.now;
  return tu.f.features;
}

/** Where a value of this type is at hand. */
export function tuFeaturesWith(tu: Tu, ty: u8): Wide {
  return featuresAskedFor(tu)
    .or(tu.g.featuresOfMachine)
    .or(ty === V256 ? AVX : ty === V512 ? new Wide(7n, 0n) : new Wide(0n, 0n));
}

export function widestRegister(tu: Tu): u32 {
  const askedFor = featuresAskedFor(tu);
  if (archOf(tu) === Arch.Arm64) return 16;
  if (!askedFor.and(AVX512F).isZero()) return 64;
  if (!askedFor.and(AVX).isZero() || !tu.g.featuresOfMachine.and(AVX2).isZero()) return 32;
  return 16;
}

export function vectorOf(tu: Tu, base: u32, len: i64, needsAvx: boolean): u32 {
  const b = tu.types[base >>> 2].copy();
  let x: boolean;
  switch (b.kind) {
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
      x = true;
      break;
    }
    default: {
      x = false;
    }
  }
  if (!x || b.size < 0n) return err(tu, "bad type of vector elements");
  if (len < 1n || len * b.size > VECTOR_MOST_BYTES) return err(tu, "bad size of a vector");
  const size = 0 + int(nextPowerOfTwoU64(wrapU64(len)) & 0xffffffffn) * int(b.size & 0xffffffffn);
  const mt =
    size <= 4
      ? VECTOR_UNSIGNED[log32(size)]
      : b.mt === F80
        ? AGG
        : size <= widestRegister(tu) || (needsAvx && size <= 64)
          ? inRegister(size)
          : AGG;
  const isSame2 = (it: u32): boolean => {
    const t = tu.types[it >>> 2];
    return t.base === base && t.len === len && t.mt === mt;
  };
  let found: u32 | null = null;
  for (const item of tu.vectors.types) {
    if (isSame2(item)) {
      found = item;
      break;
    }
  }
  if (found !== null) return found;
  const target = tu.g.options.target;
  const most = target === Arch.Arm64 ? 16 : 0xffffffff;
  const ty = newType(tu, KVECTOR, mt, i64(size), Math.min(size, most), base);
  tu.types[ty >>> 2].len = len;
  tu.g.mayNeedConstants = true;
  tu.g.hasWideVectors ||= size > 16 && target === Arch.X64;
  tu.vectors.types.push(ty);
  return ty;
}

export function vectorLike(tu: Tu, base: u32, len: i64, other: u32): u32 {
  const x = tu.types[other >>> 2].mt;
  const isWide = x === V256 || x === V512;
  const fits = saturatingMulI64(tu.types[base >>> 2].size, len) <= tu.types[other >>> 2].size;
  return vectorOf(tu, base, len, isWide && fits);
}

/** None if no lane of a register holds it. */
export function elementOf(tu: Tu, vector: u32): Element | null {
  const t = tu.types[tu.types[vector >>> 2].base >>> 2];
  return t.mt <= F64 ? new Element(t.mt, int(t.size & 0xffffffffn), (t.fl & TF_UNSIGNED) !== 0) : null;
}

export function elementToCompute(tu: Tu, vector: u32): Element | null {
  const x: Element | null = elementOf(tu, vector);
  return x !== null && !isHalf(tu, tu.types[vector >>> 2].base) ? x : null;
}

export function integerOfSize(tu: Tu, size: i64): u32 {
  switch (size) {
    case 1n: {
      return T_SCHAR;
    }
    case 2n: {
      return T_SHORT;
    }
    case 4n: {
      return T_INT;
    }
    case 8n: {
      if (tu.types[T_LONG >>> 2].size === 8n) return T_LONG;
      return T_LLONG;
    }
    default: {
      return T_I128;
    }
  }
}

export function noteWideVectors(tu: Tu, f: FnIr): void {
  const end = f.nparams;
  const all: Gc<u8[]> = [];
  for (let i = 0; i < end; i++) {
    all.push(tu.ir.extra[f.params + i * 4 + 3] & 255);
  }
  for (const item of tu.ir.nodes) {
    all.push(item.ty);
  }
  const all2 = all;
  const all3: Gc<u8[]> = [];
  for (const item of all2) {
    all3.push(item);
  }
  for (const item of tu.ir.vars) {
    all3.push(item.mt);
  }
  const all4 = all3;
  let sum: u32 = 0;
  for (const item of all4) {
    sum = (sum | (1 << item)) >>> 0;
  }
  tu.f.flags = (tu.f.flags | ((((sum >>> V256) & 1) * FN_256) | (((sum >>> V512) & 1) * FN_512))) >>> 0;
}

export function keepVector(tu: Tu, e: Ex): Kept {
  const isAddress = e.k === ExKind.E_MEM;
  return new Kept(tuRereadable(tu, e.n), isAddress, e.ty);
}

/** The part with this number, of those that have this type. */
export function partOf(tu: Tu, v: Kept, mt: u8, i: u32): u32 {
  if (!v.isAddress) return lane(tu, v.n, mt, i);
  const address = addOff(tu, v.n, i64(i * sizeOf(mt)));
  const n = load(tu, mt, address, (v.ty & Q_VOL) !== 0);
  if (mt <= F64) {
    const bytes: Bytes | null = tuBytesOfConstant(tu, n);
    if (bytes !== null) return tuValueOfBytes(tu, mt, bytes);
  }
  const t = tu.types[v.ty >>> 2];
  if (mt >= V128 && t.align >= sizeOf(mt) && !tu.g.misplacesVectors) tu.ir.nodes[n] = tu.ir.nodes[n].withC(ALIGNED);
  return n;
}

/** In a vector register, whatever the size. */
export function tuBytesOf(tu: Tu, v: Kept, size: u32, i: u32): u32 {
  if (size >= 4) return partOf(tu, v, inRegister(size), i);
  const n = partOf(tu, v, VECTOR_UNSIGNED[log32(size)], i);
  return tuSameBits(tu, n, F32);
}

export function elementAt(tu: Tu, v: Kept, i: u32): Ex {
  const base = tu.types[v.ty >>> 2].base;
  const e: Element | null = elementOf(tu, v.ty);
  if (e !== null) return rvx(partOf(tu, v, e.mt, i), base);
  const address = addressOfVector(tu, v);
  const address2 = addOff(tu, address, i64(i) * tu.types[base >>> 2].size);
  return rv(tu, memx(address2, base));
}

export function addressOfVector(tu: Tu, v: Kept): u32 {
  if (v.isAddress) return v.n;
  const d = tu.ir.nodes[v.n];
  if (d.op === LOAD && tuBytesOfConstant(tu, v.n) !== null) return d.a;
  const room = addressOfTemp(tu, v.ty);
  const s = store(tu, tu.types[v.ty >>> 2].mt, room, v.n, false);
  tuEval(tu, s);
  return room;
}

/** The parts are alike, have `size` bytes each and lie in vector registers. */
export function vectorOfParts(tu: Tu, ty: u32, parts: Gc<u32[]>, size: u32): Ex {
  const t = tu.types[ty >>> 2].copy();
  const widest = t.mt === AGG ? Math.max(widestRegister(tu), size) : int(t.size & 0xffffffffn);
  while (size < widest && parts.length > 1) {
    const count = Math.trunc(parts.length / 2);
    const all: Gc<[u32, u32][]> = [];
    for (let i = 0; i < count; i++) {
      all.push([parts[i * 2], parts[i * 2 + 1]]);
    }
    const all2: Gc<u32[]> = [];
    for (const item of all) {
      const low = item[0];
      const high = item[1];
      all2.push(join(registers(tu), low, high, size));
    }
    parts = all2;
    size *= 2;
  }
  if (t.mt !== AGG) {
    const n = tuSameBits(tu, parts[0], vtOf(t.mt));
    return rvx(t.mt < I32 ? tuExt(tu, t.mt, n) : n, ty);
  }
  const all: Gc<Bytes[]> = [];
  let found: boolean = true;
  for (const item of parts) {
    const x: Bytes | null = tuBytesOfConstant(tu, item);
    if (x !== null) all.push(x);
    if (x === null) {
      found = false;
      break;
    }
  }
  if (found) {
    const all2 = new Buf();
    for (const part of all) {
      const to = size;
      for (let i = 0; i < to; i++) {
        all2.push(part[i]);
      }
    }
    const at = linkString(tu.g.link, all2.bytes(), u64(Math.min(t.align, 64)));
    return temporary(gaddr(tu, 0, i64(at)), ty);
  }
  const room = addressOfTemp(tu, ty);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const to = addOff(tu, room, i64(i) * i64(size));
    const s = store(tu, inRegister(size), to, part, false);
    tuEval(tu, s);
  }
  return temporary(room, ty);
}

/** What is missing is zero. */
export function vectorFrom(tu: Tu, ty: u32, elements: Ex[]): Ex {
  const t = tu.types[ty >>> 2].copy();
  const e: Element | null = elementOf(tu, ty);
  if (e === null) {
    const room = addressOfTemp(tu, ty);
    const size: i64 = tu.types[t.base >>> 2].size;
    const zero = rvx(iconst(tu, I32, 0n), T_INT);
    const end = t.size / size;
    for (let i: i64 = 0n; i < end; i++) {
      const to = memx(addOff(tu, room, i * size), t.base);
      const at = usizeOf(wrapU64(i));
      const s = assign(tu, to, at < elements.length ? elements[at] : zero);
      discard(tu, s);
    }
    return rv(tu, temporary(room, ty));
  }
  const values: Gc<u32[]> = [];
  for (const it of elements) {
    values.push(conv(tu, it, t.base));
  }
  const zero = tuValueOfBytes(tu, e.mt, zeros(8));
  resize(values, 0 + Math.trunc(usizeOf(wrapU64(t.size)) / e.size), zero);
  const size = Math.min(int(t.size & 0xffffffffn), 16);
  const size2 = 0 + Math.trunc(size / e.size);
  const count = Math.trunc((values.length + size2 - 1) / size2);
  const all: Gc<u32[]> = [];
  for (let i = 0; i < count; i++) {
    const from = i * size2;
    const to = Math.min(i * size2 + size2, values.length);
    all.push(registerFrom(tu, size, e.mt, values, from, to));
  }
  return vectorOfParts(tu, ty, all, size);
}

export function vectorFullOf(tu: Tu, ty: u32, scalar: Ex): Ex {
  const t = tu.types[ty >>> 2].copy();
  if (kind(tu, scalar.ty) > KLDOUBLE && !isHalf(tu, scalar.ty)) return err(tu, "invalid operands");
  let scalar2: Ex = cast(tu, scalar, t.base);
  const e: Element | null = elementOf(tu, ty);
  if (e === null) {
    const next = tuRereadable(tu, scalar2.n);
    scalar2 = scalar2.withN(next);
    return vectorFrom(tu, ty, filled<Ex>(usizeOf(wrapU64(t.len)), scalar2));
  }
  const size = sizeOfParts(tu, ty);
  let part: u32 = splat(registers(tu), inRegister(size), e.mt, scalar2.n);
  if (i64(size) < t.size) part = tuRereadable(tu, part);
  return vectorOfParts(tu, ty, filled<u32>(0 + Math.trunc(usizeOf(wrapU64(t.size)) / size), part), size);
}

export function sizeOfParts(tu: Tu, ty: u32): u32 {
  const t = tu.types[ty >>> 2];
  if (t.mt === AGG) return Math.min(widestRegister(tu), int(t.size & 0xffffffffn));
  return int(t.size & 0xffffffffn);
}

export function listOfElements(tu: Tu, end: u8): Gc<Ex[]> {
  const elements: Gc<Ex[]> = [];
  const slots: Gc<u32[]> = [];
  while (tokK(tu.tok) !== end) {
    const hasBraces = eat(tu, LC);
    const e = assignment(tu);
    const e2 = rv(tu, e);
    if (hasBraces) {
      eat(tu, LEX_COMMA);
      expect(tu, RC);
    }
    slots.push(e2.k === ExKind.E_RV ? hold(tu, e2.n) : 0xffffffff);
    elements.push(e2);
    if (!eat(tu, LEX_COMMA)) break;
  }
  expect(tu, end);
  const count = Math.min(elements.length, slots.length);
  for (let i = count - 1; i >= 0; i--) {
    const slot = slots[i];
    const next = release(tu, slot, elements[i].n);
    elements[i] = elements[i].withN(next);
  }
  return elements;
}

/** The opening brace has been read. */
export function vectorInBraces(tu: Tu, ty: u32): Ex {
  if (eat(tu, DOT)) {
    const base = typeInNameOfMember(tu);
    const other = vectorLike(tu, base, tu.types[ty >>> 2].size / tu.types[base >>> 2].size, ty);
    expect(tu, ASSIGN);
    expect(tu, LC);
    const e = vectorInBraces(tu, other);
    eat(tu, LEX_COMMA);
    expect(tu, RC);
    return castVector(tu, e, ty);
  }
  const elements: Gc<Ex[]> = listOfElements(tu, RC);
  if (elements.length === 1) {
    const e = elements[0];
    if (isVector(tu, e.ty)) return castVector(tu, e, ty);
  }
  const flat: Gc<Ex[]> = [];
  for (const e of elements) {
    if (!isVector(tu, e.ty)) {
      flat.push(e);
      continue;
    }
    const v = keepVector(tu, e);
    const end = int(tu.types[e.ty >>> 2].len & 0xffffffffn);
    for (let i = 0; i < end; i++) {
      flat.push(elementAt(tu, v, i));
    }
  }
  const count: i64 = i64(flat.length);
  const t = tu.types[ty >>> 2].copy();
  if (count <= t.len) return vectorFrom(tu, (ty & 0xfffffffc) >>> 0, flat);
  return err(tu, "too many elements for this vector");
}

/** Microsoft's vectors are unions of arrays like `m128i_u8`. */
export function typeInNameOfMember(tu: Tu): u32 {
  const name2 = identifier(tu);
  const ty = 0;
  if (ty === 0) return err(tu, "struct or union required");
  next(tu);
  return ty;
}

export function memberOfVector(tu: Tu, e: Ex): Ex {
  "use cold";
  const base = (typeInNameOfMember(tu) | (e.ty & 3)) >>> 0;
  const t = tu.types[e.ty >>> 2].copy();
  const size = tu.types[base >>> 2].size;
  const x = e.k;
  const address = x === ExKind.E_VAR ? laddr(tu, e.n, 0) : x === ExKind.E_MEM ? e.n : objectForLiteral(tu, e).n;
  const len: i64 = t.size / size;
  if (len === 0n) return err(tu, "no such member");
  return memx(address, len === 1n && archOf(tu) === Arch.X64 ? base : arrayOf(tu, base, len));
}

export function objectForLiteral(tu: Tu, e: Ex): Ex {
  const t = tu.types[e.ty >>> 2].copy();
  const v = blockVar(tu, AGG, int(t.size & 0xffffffffn), t.align);
  const address = laddr(tu, v, 0);
  const s = store(tu, t.mt, address, e.n, false);
  tuEval(tu, s);
  return memx(address, e.ty);
}

/** The bits stay what they are. */
export function castVector(tu: Tu, e: Ex, to: u32): Ex {
  "use cold";
  const e2 = rv(tu, e);
  const to2 = (to & 0xfffffffc) >>> 0;
  const e3 = rounded(tu, e2);
  const from = tu.types[e3.ty >>> 2].copy();
  const t = tu.types[to2 >>> 2].copy();
  if ((from.kind <= KLDOUBLE || from.kind === KHALF) && from.size !== t.size && from.kind !== KVOID && (t.fl & TF_SPREADS) !== 0)
    return vectorFullOf(tu, to2, e3);
  const isBits = (it: Type): boolean => {
    switch (it.kind) {
      case 1:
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
      case KPTR:
      case KVECTOR:
      case KHALF: {
        return true;
      }
      default: {
        return false;
      }
    }
  };
  if (from.size !== t.size || !isBits(from) || !isBits(t)) return err(tu, "bad conversion from or to a vector");
  if (e3.k === ExKind.E_PAIR) {
    const n = join(registers(tu), e3.n, e3.aux, 8);
    return rvx(n, to2);
  }
  if (isWide(tu, to2)) {
    const v = keepVector(tu, e3);
    const low = partOf(tu, v, I64, 0);
    const high = partOf(tu, v, I64, 1);
    const n = tuRereadable(tu, low);
    const aux = tuRereadable(tu, high);
    const base = rvx(n, to2);
    return new Ex(base.n, base.ty, aux, base.path, ExKind.E_PAIR, base.fl, base.bfo, base.bfw);
  }
  let x: Ex;
  if (from.mt === AGG && t.mt === AGG) {
    x = new Ex(e3.n, to2, e3.aux, e3.path, e3.k, e3.fl, e3.bfo, e3.bfw);
  } else if (from.mt === AGG) {
    x = rv(tu, memx(e3.n, (to2 | (e3.ty & Q_VOL)) >>> 0));
  } else if (t.mt === AGG) {
    const v = keepVector(tu, e3);
    x = temporary(addressOfVector(tu, v), to2);
  } else {
    if (from.mt === F80 || t.mt === F80) return err(tu, "bad conversion from or to a vector");
    if (t.mt < 4) {
      x = rvx(tuExt(tu, t.mt, e3.n), to2);
    } else {
      x = rvx(tuSameBits(tu, e3.n, t.mt), to2);
    }
  }
  return x;
}

export function subscriptOfVector(tu: Tu, e: Ex): Ex {
  const slot = e.k === ExKind.E_VAR ? 0xffffffff : hold(tu, e.n);
  next(tu);
  const i = expr(tu);
  const i2 = rv(tu, i);
  const next2 = release(tu, slot, e.n);
  e = e.withN(next2);
  expect(tu, RB);
  if (!isInt(tu, i2.ty)) return err(tu, "the index is no integer");
  const t = tu.types[e.ty >>> 2].copy();
  const x = e.k;
  let address: u32;
  if (x === ExKind.E_VAR) {
    address = laddr(tu, e.n, 0);
  } else if (x === ExKind.E_MEM) {
    address = e.n;
  } else if ((e.fl & X_TEMP) !== 0) {
    address = objectForLiteral(tu, e).n;
  } else {
    const v = new Kept(e.n, false, e.ty);
    const index: i64 = nodeImm(tu.ir.nodes[i2.n]);
    if (isConst(tu, i2.n) && index >= 0n && index < t.len) return elementAt(tu, v, int(index & 0xffffffffn));
    address = addressOfVector(tu, v);
  }
  const base = (t.base | (e.ty & 3)) >>> 0;
  const first = rvx(address, ptrTo(tu, base));
  return memx(ptrAdd(tu, first, i2, ADD).n, base);
}
