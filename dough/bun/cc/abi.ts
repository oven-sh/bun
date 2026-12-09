// Made by tools/from-rust/cc.sh.
import { bitOf, i64, int, u64, wrapU64 } from "dough";
import { unreachable } from "../rust/core.ts";
import { kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed, repeated } from "../rust/buf.ts";
import { allFrom } from "../rust/lists.ts";
import { checkedMulI64, divCeil, maxI64, saturatingAddU32, usizeOf } from "../rust/integers.ts";
import {
  ABI_FLOATS,
  ABI_HALVES,
  ABI_IN_PARTS,
  ABI_KNOWN,
  ABI_MEM,
  ABI_X87,
  ABI_X87_TWICE,
  AGG,
  A_BYTE,
  A_FILLS,
  A_FPR,
  A_GPR,
  A_NO_ESCAPE,
  A_OFFSET,
  A_READ_ONLY,
  A_STACK,
  BYTES_OF_HOME_ON_WINDOWS,
  BY_NUMBER,
  CL_INT,
  CL_MEM,
  CL_NONE,
  CL_SSE,
  CL_SSE_UP,
  CL_X87,
  CL_X87_UP,
} from "./constants.ts";
import {
  F32,
  F64,
  F80,
  FN_NO_TIER,
  I32,
  I64,
  IS_VECTOR,
  KARRAY,
  KCOMPLEX,
  KDOUBLE,
  KFLOAT,
  KHALF,
  KI128,
  KLDOUBLE,
  KSTRUCT,
  KU128,
  KUNION,
  KVECTOR,
} from "./constants-2.ts";
import { M_CONTEXT, M_NO_ESCAPE, M_READ_ONLY, PRESERVES_NONE, SWIFT } from "./constants-3.ts";
import { TF_AS_ON_WINDOWS, TF_OLD, TF_VARIADIC, T_LDOUBLE, U16, V128, V256, V512, VOID } from "./constants-4.ts";
import { Convention, Ex, Failed, Floats } from "./records-2.ts";
import { Places } from "./records-5.ts";
import type { Passed } from "./records-5.ts";
import { Steps } from "./records-6.ts";
import { Tu, Type } from "./records-7.ts";
import { AS_ON_WINDOWS_TABLE, MT_SIZE, NEW_TABLE } from "./tables.ts";
import { errAboutPlaces } from "./checks.ts";
import { isHalf } from "./half.ts";
import { exprScope, newVar, tuEval } from "./stmt.ts";
import { alignUp } from "./util.ts";
import { partsForSwift } from "./more.ts";
import { addOff, load, store } from "./expr.ts";
import { arm } from "./expr-4.ts";
import { isInt, isWide, kind, newSteps, stepsTake } from "./types.ts";

/** The offset and the type of what each register holds. */
export function abiParts(abi: u8): Gc<[u32, u8][]> {
  let count: u8;
  let float: u8;
  if (abi >= ABI_MEM) {
    count = 0;
    float = VOID;
  } else if (abi >= ABI_FLOATS) {
    count = (abi & 3) + 1;
    float = F32 + (((abi >> 2) & 7) % 7);
  } else {
    count = 2;
    float = VOID;
  }
  const all: Gc<[u32, u8][]> = [];
  for (let item = 0; item < count; item++) {
    const x2 = (abi >> (item * 2)) & 3;
    const item2: [u32, u8] | null =
      float !== VOID ? [item * MT_SIZE[float], float] : x2 === CL_INT ? [item * 8, I64] : x2 === CL_SSE ? [item * 8, F64] : null;
    if (item2 === null) continue;
    all.push(item2);
  }
  return all;
}

export function merge(a: u8, b: u8): u8 {
  if (a === b) return a;
  if (a === CL_NONE || b === CL_NONE) {
    const it = a === CL_NONE ? b : b === CL_NONE ? a : unreachable();
    return it;
  }
  if (a === CL_MEM || b === CL_MEM) return CL_MEM;
  if (a === CL_INT || b === CL_INT) return CL_INT;
  if ((a === CL_SSE && b === CL_SSE_UP) || (a === CL_SSE_UP && b === CL_SSE)) return CL_SSE;
  return CL_MEM;
}

export function newPlaces(convention: Convention): Places {
  let gprs: u32;
  let fprs: u32;
  let stack: u32;
  switch (convention) {
    case Convention.SystemV: {
      gprs = 6;
      fprs = 8;
      stack = 0;
      break;
    }
    case Convention.WindowsX64: {
      gprs = 4;
      fprs = 4;
      stack = BYTES_OF_HOME_ON_WINDOWS;
      break;
    }
    default: {
      gprs = 8;
      fprs = 8;
      stack = 0;
      break;
    }
  }
  return new Places(
    0,
    0,
    stack,
    0,
    gprs,
    fprs,
    bitOf(convention === Convention.WindowsX64),
    ~(bitOf(convention === Convention.SystemV) << F80) & 0xffff,
    Floats.OwnRegisters,
    convention === Convention.AppleArm64,
    convention,
    NEW_TABLE,
    0,
  );
}

/** For code generators that count the registers of System V. */
export function placesAsOnWindows(): Places {
  const base = newPlaces(Convention.WindowsX64);
  return new Places(
    base.gpr,
    base.fpr,
    base.stack,
    base.align,
    base.gprs,
    base.fprs,
    base.ofOtherKind,
    base.inFpr,
    base.floats,
    base.packs,
    base.convention,
    AS_ON_WINDOWS_TABLE,
    base.how,
  );
}

export function placesFollow(places: Places, how: u8): void {
  places.how = how;
  if (how === PRESERVES_NONE) {
    places.gprs = places.convention === Convention.SystemV ? 12 : 21;
    return;
  }
}

/** Of a parameter that has been declared. */
export function placesDeclared(places: Places, mt: u8, more: u8): u32 {
  if ((more & M_CONTEXT) !== 0) return A_GPR | (BY_NUMBER + (places.convention === Convention.SystemV ? 13 : 20));
  const place = placesScalar(places, mt);
  if (place >= A_FPR) return place;
  return (place | (bitOf((more & M_NO_ESCAPE) !== 0) * A_NO_ESCAPE) | (bitOf((more & M_READ_ONLY) !== 0) * A_READ_ONLY)) >>> 0;
}

export function placesAddressOfResult(places: Places): u32 {
  const x2 = places.convention;
  if (!(x2 === Convention.SystemV || x2 === Convention.WindowsX64)) return A_GPR | 8 | A_NO_ESCAPE | A_FILLS;
  if (places.how === SWIFT) return A_GPR | BY_NUMBER | A_NO_ESCAPE | A_FILLS;
  return (placesScalar(places, I64) | A_NO_ESCAPE | A_FILLS) >>> 0;
}

export function placesBeginCall(places: Places, flagsOfFunction: u8): void {
  const x = places.convention;
  if (x === Convention.WindowsArm64 && (flagsOfFunction & TF_VARIADIC) !== 0) {
    places.floats = Floats.LikeIntegers;
    return;
  }
  if (x === Convention.WindowsX64 && (flagsOfFunction & TF_OLD) !== 0) {
    places.floats = Floats.BothWays;
    return;
  }
}

/** On ARM64 Windows such a function puts the registers ahead of what is on the stack, and finds all of it there. */
export function placesBeginVariadicFunction(places: Places): void {
  if (places.convention === Convention.WindowsArm64) {
    places.gprs = 0;
    places.fprs = 0;
    places.floats = Floats.LikeIntegers;
    return;
  }
}

export function placesTakesVectorsForIntegers(places: Places): boolean {
  return places.convention === Convention.WindowsArm64 && places.floats === Floats.LikeIntegers;
}

/** The register for integers at the position that comes next. */
export function placesNextGpr(places: Places): u32 | null {
  return places.gpr < places.gprs ? A_GPR | places.numbersOfGprs[places.gpr] : null;
}

/** What follows stands for `...`. */
export function placesBeginUnnamed(places: Places): void {
  if (places.convention === Convention.AppleArm64) {
    places.gpr = places.gprs;
    places.fpr = places.fprs;
    places.packs = false;
  } else if (places.convention === Convention.WindowsX64) {
    places.floats = Floats.LikeIntegers;
  }
  places.inFpr &= ~((1 << V256) | (1 << V512)) & 0xffff;
}

export function placesScalar(places: Places, mt: u8): u32 {
  "use inline";
  if (mt <= I64) {
    if (places.gpr < places.gprs) {
      places.gpr++;
      places.fpr += places.ofOtherKind;
      if (places.how === PRESERVES_NONE && places.convention !== Convention.SystemV) {
        const order: Gc<u32[]> = [21, 20, 22, 23, 24, 25, 26, 27, 28, 0, 1, 2, 3, 4, 5, 6, 7, 10, 11, 12, 13];
        return (A_GPR | (BY_NUMBER + order[places.gpr - 1])) >>> 0;
      }
      if (places.how === PRESERVES_NONE) {
        const order: Gc<u32[]> = [12, 13, 14, 15, 7, 6, 2, 1, 8, 9, 11, 0];
        return (A_GPR | (BY_NUMBER + order[places.gpr - 1])) >>> 0;
      }
      return A_GPR | places.numbersOfGprs[(places.gpr - 1) & 7];
    }
  } else if (((places.inFpr >> mt) & 1) !== 0 && places.fpr < places.fprs) {
    places.fpr++;
    places.gpr += places.ofOtherKind;
    return (A_FPR | (places.fpr - 1)) >>> 0;
  }
  return placesOnStack(places, mt);
}

export function placesOnStack(places: Places, mt: u8): u32 {
  const size = Math.max(MT_SIZE[mt], places.packs ? 1 : 8);
  const align = placesTakesVectorsForIntegers(places) ? 8 : size;
  return (A_STACK | placesRoom(places, size, align) | (size < 4 ? size * A_BYTE : 0)) >>> 0;
}

export function placesRoom(places: Places, size: u32, align: u32): u32 {
  const at = int(alignUp(u64(places.stack), u64(align)) & 0xffffffffn);
  places.align = Math.max(places.align, align);
  places.stack = Math.min(saturatingAddU32(at, size), A_OFFSET);
  return at;
}

export function placesAreTooMany(places: Places): boolean {
  return places.stack === A_OFFSET;
}

export function places(tu: Tu): Places {
  return newPlaces(tu.convention);
}

export function placesFor(tu: Tu, function_: Type): Places {
  if ((function_.fl & TF_AS_ON_WINDOWS) === 0) return places(tu);
  if (isWide(tu, function_.base) || tu.types[function_.base >>> 2].mt === F80)
    return errAboutPlaces(tu, "unsupported: with ms_abi a result of type", function_.base);
  return placesAsOnWindows();
}

/** The one that is being read. */
export function conventionOfFunction(tu: Tu): Convention {
  if (tu.f.isAsOnWindows) return Convention.WindowsX64;
  return tu.convention;
}

export function following(tu: Tu, it: Convention, work: (a: Tu) => u8): u8 {
  "use inline";
  const old = tu.convention;
  tu.convention = it;
  const result: u8 = work(tu);
  tu.convention = old;
  return result;
}

export function followingFor1(tu: Tu, it: Convention, work: (a: Tu) => boolean): boolean {
  "use inline";
  const old = tu.convention;
  tu.convention = it;
  const result: boolean = work(tu);
  tu.convention = old;
  return result;
}

export function followingFor2(tu: Tu, it: Convention, work: (a: Tu) => u32): u32 {
  "use inline";
  const old = tu.convention;
  tu.convention = it;
  const result: u32 = work(tu);
  tu.convention = old;
  return result;
}

export function followingFor3(tu: Tu, it: Convention, work: (a: Tu) => Passed): Passed {
  "use inline";
  const old = tu.convention;
  tu.convention = it;
  const result: Passed = work(tu);
  tu.convention = old;
  return result;
}

export function followingFor4(tu: Tu, it: Convention, work: (a: Tu) => [u32, u8]): [u32, u8] {
  "use inline";
  const old = tu.convention;
  tu.convention = it;
  const result: [u32, u8] = work(tu);
  tu.convention = old;
  return result;
}

export function followingFor5(tu: Tu, it: Convention, work: (a: Tu) => void): void {
  "use inline";
  const old = tu.convention;
  tu.convention = it;
  let result: true | Failed;
  try {
    work(tu);
    result = true;
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    result = e;
  }
  tu.convention = old;
  if (result instanceof Failed) throw result;
}

export function followingFor6(tu: Tu, it: Convention, work: (a: Tu) => Ex): Ex {
  "use inline";
  const old = tu.convention;
  tu.convention = it;
  let result: Ex | Failed;
  try {
    result = work(tu);
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    result = e;
  }
  tu.convention = old;
  if (result instanceof Failed) throw result;
  return result;
}

/** The classes of the eightbytes. */
export function classesOf(tu: Tu, ty: u32, off: u32, steps: Steps): Bytes {
  const t = tu.types[ty >>> 2];
  const align = t.mt < AGG ? int(t.size & 0xffffffffn) : t.align;
  if (!stepsTake(steps) || !(off % align === 0)) return repeated(CL_MEM, 8);
  const all: Bytes = repeated(CL_NONE, 8);
  const first = 0 + Math.trunc(off / 8);
  let all2: Bytes = all;
  const add = (of: Bytes): void => {
    const i = 0;
    const x = merge(all2[i], of[i]);
    const i2 = 1;
    const x2 = merge(all2[i2], of[i2]);
    const i3 = 2;
    const x3 = merge(all2[i3], of[i3]);
    const i4 = 3;
    const x4 = merge(all2[i4], of[i4]);
    const i5 = 4;
    const x5 = merge(all2[i5], of[i5]);
    const i6 = 5;
    const x6 = merge(all2[i6], of[i6]);
    const i7 = 6;
    const x7 = merge(all2[i7], of[i7]);
    const i8 = 7;
    const x8 = merge(all2[i8], of[i8]);
    all2 = listed([x, x2, x3, x4, x5, x6, x7, x8]);
  };
  matched: {
    arm: {
      switch (t.kind) {
        case KARRAY: {
          if (t.size <= 0n) break matched;
          break arm;
        }
        case KSTRUCT:
        case KUNION: {
          const from = t.first;
          const to = from + t.n;
          for (let i = from; i < to; i++) {
            const m = tu.members[i];
            if (!m.isBf) {
              add(classesOf(tu, m.ty, off + m.off, steps));
            } else if (m.name !== 0) {
              const bit = (off + m.off) * 8 + m.bfo;
              const from2 = 0 + Math.trunc(bit / 64);
              const to2 = divCeil(bit + m.bfw, 64);
              const x = 0 >>> 0;
              const x9 = bitOf(x >= from2 && x < to2) * CL_INT;
              const x2 = 1 >>> 0;
              const x10 = bitOf(x2 >= from2 && x2 < to2) * CL_INT;
              const x3 = 2 >>> 0;
              const x11 = bitOf(x3 >= from2 && x3 < to2) * CL_INT;
              const x4 = 3 >>> 0;
              const x12 = bitOf(x4 >= from2 && x4 < to2) * CL_INT;
              const x5 = 4 >>> 0;
              const x13 = bitOf(x5 >= from2 && x5 < to2) * CL_INT;
              const x6 = 5 >>> 0;
              const x14 = bitOf(x6 >= from2 && x6 < to2) * CL_INT;
              const x7 = 6 >>> 0;
              const x15 = bitOf(x7 >= from2 && x7 < to2) * CL_INT;
              const x8 = 7 >>> 0;
              const x16 = bitOf(x8 >= from2 && x8 < to2) * CL_INT;
              add(listed([x9, x10, x11, x12, x13, x14, x15, x16]));
            }
          }
          break matched;
        }
        case KCOMPLEX: {
          break arm;
        }
        case KLDOUBLE: {
          all2[first] = CL_X87;
          all2[first + 1] = CL_X87_UP;
          break matched;
        }
        case KI128:
        case KU128: {
          const x: Bytes = repeated(CL_INT, 2);
          const lhs = x[0];
          const lhs2 = x[1];
          all2[first] = lhs;
          all2[first + 1] = lhs2;
          break matched;
        }
        case KFLOAT:
        case KDOUBLE:
        case KHALF: {
          all2[first] = CL_SSE;
          break matched;
        }
        case KVECTOR: {
          if (t.mt === AGG || isSoleDouble(tu, ty)) return repeated(CL_MEM, 8);
          if (typeInCalls(tu, ty) >= F32) {
            const to = first + divCeil(usizeOf(wrapU64(t.size)), 8);
            all2.fill(CL_SSE_UP, first, to);
            all2[first] = CL_SSE;
            break matched;
          }
          break;
        }
      }
      all2[first] = CL_INT;
      break matched;
    }
    const end = off + int(t.size & 0xffffffffn);
    const step = usizeOf(wrapU64(tu.types[t.base >>> 2].size));
    for (let at = off; at < end; at += step) {
      add(classesOf(tu, t.base, at, steps));
    }
  }
  const isVector = (): boolean => {
    const eightbytes: Bytes = all2.subarray(first, first + divCeil(usizeOf(wrapU64(t.size)), 8));
    return eightbytes[0] === CL_SSE && allFrom(1, eightbytes.length, i => eightbytes[i] === CL_SSE_UP);
  };
  if (all2[1] === CL_MEM || (all2[1] === CL_X87_UP && all2[0] !== CL_X87) || (t.size > 16n && !isVector())) all2[0] = CL_MEM;
  if (all2[1] === CL_SSE_UP && all2[0] !== CL_SSE) all2[1] = CL_SSE;
  return kept(all2);
}

/** Has nothing but padding. */
export function isEmpty(tu: Tu, ty: u32, steps: Steps): boolean {
  const t = tu.types[ty >>> 2];
  if (!stepsTake(steps)) return false;
  if (t.kind === KARRAY) return t.len === 0n || (t.len > 0n && isEmpty(tu, t.base, steps));
  if (t.kind === KSTRUCT || t.kind === KUNION) {
    const from = t.first;
    const to = from + t.n;
    return allFrom(from, to, i => {
      const m = tu.members[i];
      return (m.isBf && m.name === 0) || isEmpty(tu, m.ty, steps);
    });
  }
  return false;
}

/** The type and the number of the members, if all are floating point numbers of one type that leave no gap. */
export function floatsIn(tu: Tu, ty: u32, steps: Steps): [u8, i64] | null {
  const t = tu.types[ty >>> 2];
  let mt: u8 = VOID;
  let count: i64 = 0n;
  matched: {
    if (!stepsTake(steps)) return null;
    switch (t.kind) {
      case 15:
      case 16:
      case 17:
      case KHALF: {
        return [t.mt, 1n];
      }
      case KVECTOR: {
        if (t.mt === F64 || t.mt === V128) return [t.mt | IS_VECTOR, 1n];
        break;
      }
      case KCOMPLEX: {
        const x: [u8, i64] | null = floatsIn(tu, t.base, steps);
        if (x === null) return null;
        mt = x[0];
        count = 2n;
        break matched;
      }
      case KARRAY: {
        if (t.len > 0n) {
          const x: [u8, i64] | null = floatsIn(tu, t.base, steps);
          if (x === null) return null;
          const lhs = x[0];
          const lhs2: i64 = x[1];
          mt = lhs;
          count = lhs2;
          const x2: i64 | null = checkedMulI64(count, t.len);
          if (x2 === null) return null;
          count = x2;
          break matched;
        }
        break;
      }
      case KSTRUCT:
      case KUNION: {
        const from = t.first;
        const to = from + t.n;
        for (let i = from; i < to; i++) {
          const m = tu.members[i];
          const hasLength = kind(tu, m.ty) !== KARRAY || tu.types[m.ty >>> 2].len > 0n;
          if ((m.isBf && m.bfw === 0) || (hasLength && isEmpty(tu, m.ty, steps))) continue;
          const x: [u8, i64] | null = floatsIn(tu, m.ty, steps);
          if (x === null) return null;
          const of = x[0];
          const n: i64 = x[1];
          if (mt !== VOID && of !== mt) return null;
          mt = of;
          count = t.kind === KUNION ? maxI64(count, n) : count + n;
        }
        break matched;
      }
    }
    return null;
  }
  const size: i64 = i64(MT_SIZE[mt & (~IS_VECTOR & 255)]);
  return count <= 4n && count * size === t.size ? [mt, count] : null;
}

/** How a struct, a union or an __int128 is passed. */
export function classify(tu: Tu, ty: u32): u8 {
  const t = tu.types[ty >>> 2];
  if (tu.convention === Convention.WindowsX64) {
    const from = t.first;
    const to = from + t.n;
    const isFlexible = to - from > 0 && tu.types[tu.members[to - 1].ty >>> 2].size < 0n;
    if ((t.size === 1n || t.size === 2n || t.size === 4n || t.size === 8n) && !isFlexible) return CL_INT;
    return ABI_MEM;
  }
  if (t.abi !== 0) return t.abi & (~ABI_KNOWN & 255);
  let abi: u8;
  if (tu.convention !== Convention.SystemV) {
    const x: [u8, i64] | null = floatsIn(tu, ty, newSteps());
    if (x !== null && x[0] === U16 && x[1] >= 1n) {
      const count: i64 = x[1];
      abi = ABI_HALVES | (int(count & 255n) - 1);
    } else if (x !== null && x[1] >= 1n) {
      const mt = x[0];
      const count: i64 = x[1];
      abi = ABI_FLOATS | ((((mt & (~IS_VECTOR & 255)) - F32) << 2) & 255) | (int(count & 255n) - 1);
    } else if (t.size === 0n || isEmpty(tu, ty, newSteps())) {
      abi = CL_NONE;
    } else if (t.size > 16n) {
      abi = ABI_MEM;
    } else if (t.size > 8n) {
      abi = CL_INT | (CL_INT << 2);
    } else {
      abi = CL_INT;
    }
  } else if (t.size > 16n && t.size !== 32n && t.size !== 64n) {
    abi = ABI_MEM;
  } else {
    const x: Bytes = classesOf(tu, ty, 0, newSteps());
    if (x[0] === CL_X87 && x[1] === CL_X87_UP) {
      abi = ABI_X87;
    } else if (x[0] === CL_SSE && x[1] === CL_SSE_UP) {
      abi = ABI_FLOATS | (((V128 + int((t.size / 32n) & 255n) - F32) << 2) & 255);
    } else if (x[0] <= 2) {
      const low = x[0];
      const high = x[1];
      abi = low | ((high << 2) & 255);
    } else {
      abi = ABI_MEM;
    }
  }
  tu.types[ty >>> 2].abi = abi | ABI_KNOWN;
  return abi;
}

export function roomForHalves(tu: Tu): u32 {
  exprScope(tu);
  return newVar(tu, AGG, 16, 8);
}

/** Both addresses are simple, and each comes with the distance between the numbers. */
export function moveHalves(tu: Tu, abi: u8, to: [u32, i64], from: [u32, i64]): void {
  const end = i64(abi & 3) + 1n;
  for (let i: i64 = 0n; i < end; i++) {
    const place = addOff(tu, to[0], i * to[1]);
    const source = addOff(tu, from[0], i * from[1]);
    const bits = load(tu, U16, source, false);
    const s = store(tu, to[1] === 4n ? I32 : U16, place, bits, false);
    tuEval(tu, s);
  }
}

/** On x64 Windows an __int128 comes back in one vector register, which is left to the code generators. */
export function classifyResult(tu: Tu, ty: u32): u8 {
  if (tu.convention === Convention.WindowsX64 && isWide(tu, ty)) return CL_INT | (CL_INT << 2);
  const t = tu.types[ty >>> 2];
  if (tu.convention === Convention.SystemV && t.kind === KCOMPLEX && t.base === T_LDOUBLE) {
    tu.f.flags = (tu.f.flags | FN_NO_TIER) >>> 0;
    return ABI_X87_TWICE;
  }
  return classify(tu, ty);
}

export function classifyResultOf(tu: Tu, how: u8, ty: u32): u8 {
  if (how !== SWIFT || isWide(tu, ty)) return classifyResult(tu, ty);
  const x: Gc<[u32, u8][]> | null = partsForSwift(tu, ty);
  return x !== null ? ABI_IN_PARTS : ABI_MEM;
}

/** The type of the register in which a value is passed. */
export function typeInCalls(tu: Tu, ty: u32): u8 {
  const t = tu.types[ty >>> 2];
  const x = tu.convention;
  if (t.kind === KHALF) return F32;
  if (t.kind === KVECTOR && t.mt <= 4 && x === Convention.SystemV && isHalf(tu, t.base)) return F32;
  if (t.kind === KVECTOR && t.mt === F64 && (x === Convention.SystemV || x === Convention.WindowsX64) && t.len === 1n && isInt(tu, t.base))
    return F64;
  return t.mt;
}

export function typeOfArgument(tu: Tu, ty: u32, places: Places): u8 {
  const x = isHalf(tu, ty) && places.packs && places.fpr === places.fprs;
  if (x) return U16;
  return typeInCalls(tu, ty);
}

export function isSoleDouble(tu: Tu, vector: u32): boolean {
  const t = tu.types[vector >>> 2];
  return tu.convention === Convention.SystemV && t.mt === F64 && kind(tu, t.base) === KDOUBLE;
}

/** For a vector or a number of 16 bits, which is passed as a value of type `mt`. */
export function placeOfRareArgument(tu: Tu, ty: u32, mt: u8, places: Places): u32 {
  "use cold";
  const x = kind(tu, ty);
  if (x === KHALF && mt === U16) return placesOnStack(places, mt);
  if (x === KVECTOR && isSoleDouble(tu, ty)) return placesOnStack(places, mt);
  return placesScalar(places, mt);
}
