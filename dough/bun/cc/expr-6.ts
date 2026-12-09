// Made by tools/from-rust/cc.sh.
import { bitOf, i64, int, u64, wrapI64, wrapU64 } from "dough";
import { append, truncate } from "../rust/core.ts";
import { bytesOf } from "../rust/bytes.ts";
import { Wide } from "../rust/wide.ts";
import { appendPart } from "../rust/lists.ts";
import {
  ABI_FLOATS,
  ABI_HALVES,
  ABI_IN_PARTS,
  ABI_MEM,
  ADD,
  AGG,
  AND,
  ARROW,
  A_COPY,
  A_RESULT,
  A_STACK,
  CALL,
  CALL_DIRECT,
  CALL_MULTI,
  CALL_NORETURN,
  CALL_TWICE,
  CALL_VARARG,
  DEC,
  DOT,
} from "./constants.ts";
import {
  EXT,
  F32,
  F64,
  F80,
  FN_ALLOCA,
  FN_ASKS,
  FN_NOT_FOR_BASELINE,
  FN_STRICT,
  FN_TWICE,
  F_CALL,
  F_SIDE,
  F_TRAP,
  GADDR,
  HIDES,
  I32,
  I64,
  INC,
  IR_OPAQUE,
  KARRAY,
  KBOOL,
  KFLOAT,
  KFUNC,
  KHALF,
  KPTR,
  KVECTOR,
  LADDR,
  LB,
  LEX_COMMA,
  LIBC0,
  LP,
} from "./constants-2.ts";
import { MINUS, ONE_BIT, PLUS, POINTS, PRESERVES_NONE, RB, RP, SHIFT_IN_CALL, SPRESTORE, SPSAVE, SWIFT } from "./constants-3.ts";
import {
  TF_BLOCK,
  TF_OLD,
  TF_VARIADIC,
  T_DOUBLE,
  T_FP16,
  T_INT,
  T_U128,
  U16,
  U8,
  V128,
  VOID,
  X_NORETURN,
  X_NO_LVALUE,
  X_TEMP,
  X_TWICE,
} from "./constants-4.ts";
import { Ex, ExKind, Floats } from "./records-2.ts";
import { PassedKind, Places } from "./records-5.ts";
import type { Passed } from "./records-5.ts";
import { Template } from "./records-6.ts";
import { Tu } from "./records-7.ts";
import { loadWide, storeWide } from "./wide.ts";
import { errAboutEx, errAboutWide, invalidOperands, requireModifiable } from "./checks.ts";
import { tuSameBits } from "./vector-lanes.ts";
import { tokK } from "./lex.ts";
import { mark, rewind, tuEval } from "./stmt.ts";
import { alignUp, uVecAddU32 } from "./util.ts";
import { nodeImm, vtOf } from "./ir.ts";
import { memberOfVector, subscriptOfVector } from "./vector.ts";
import {
  abiParts,
  classifyResultOf,
  following,
  followingFor2,
  followingFor4,
  followingFor5,
  moveHalves,
  placeOfRareArgument,
  places,
  placesAddressOfResult,
  placesAreTooMany,
  placesBeginCall,
  placesBeginUnnamed,
  placesDeclared,
  placesFollow,
  placesFor,
  placesNextGpr,
  placesScalar,
  placesTakesVectorsForIntegers,
  roomForHalves,
  typeInCalls,
  typeOfArgument,
} from "./abi.ts";
import { isValueByReference, pass } from "./abi-2.ts";
import { complexInMemory, isComplex } from "./complex.ts";
import { err } from "./pp.ts";
import { partAt, partsForSwift, pathTo, tellsTypes, wholeParts } from "./more.ts";
import {
  addOff,
  asInteger,
  bitsAs,
  comma,
  escapes,
  exIsOnlyValue,
  exprMemberAt,
  gaddr,
  has64Bits,
  iconst,
  isConst,
  laddr,
  load,
  memx,
  mk,
  mk2,
  rvx,
  store,
  un,
} from "./expr.ts";
import { addressOfTemp, bin, binWith, isSimple, noteCall, rv, stash, tempAgg, tuCopy } from "./expr-2.ts";
import { cast, conv, discard, hold, promote, ptrAdd, release } from "./expr-3.ts";
import { assignOp, assignment, conditional, deref, expr, tuTypeOf } from "./expr-4.ts";
import { fits, inlineCandidate } from "./inline.ts";
import { inlineCall } from "./inline-2.ts";
import { findMember, isInt, isRecord, isUnsigned, isVector, isWide, kind, requireObjectType } from "./types.ts";
import { linkGlobal } from "./link.ts";
import { libcCall, libcCallWithComplex } from "./builtin.ts";
import { eat, expect, identifier, next } from "./unit.ts";

export function postfix(tu: Tu, e: Ex): Ex {
  for (;;) {
    const k = tokK(tu.tok);
    switch (k) {
      case ARROW:
      case DOT: {
        if (k === ARROW) {
          e = rv(tu, e);
          e = deref(tu, e);
        }
        next(tu);
        if (e.k !== ExKind.E_COND && isVector(tu, e.ty)) {
          e = memberOfVector(tu, e);
          continue;
        }
        if (!isRecord(tu, e.ty) || e.k !== ExKind.E_MEM) {
          const ty = tuTypeOf(tu, e);
          return errAboutEx(tu, "struct or union required, not", ty);
        }
        const m = identifier(tu);
        const m2 = findMember(tu, e.ty, m);
        next(tu);
        const path = tellsTypes(tu) ? pathTo(tu, e, m2) : 0;
        let at: u32 = addOff(tu, e.n, i64(m2.off));
        if (m2.off > 0xffff) {
          const off = iconst(tu, I64, i64(m2.off));
          at = binWith(tu, ADD, I64, POINTS, e.n, off);
        }
        const isOnlyValue = exIsOnlyValue(e);
        e = exprMemberAt(at, (m2.ty | (e.ty & 3)) >>> 0, m2);
        e = e.withPath(path);
        e = e.withFl(e.fl | (bitOf(isOnlyValue) * X_NO_LVALUE));
        break;
      }
      case LP: {
        e = call(tu, e);
        break;
      }
      case LB: {
        if (e.k !== ExKind.E_COND && isVector(tu, e.ty)) {
          e = subscriptOfVector(tu, e);
          break;
        }
        const hides = e.k === ExKind.E_MEM && e.path === HIDES && kind(tu, e.ty) === KARRAY;
        e = rv(tu, e);
        const slot = hold(tu, e.n);
        next(tu);
        const i = expr(tu);
        const i2 = rv(tu, i);
        const next2 = release(tu, slot, e.n);
        e = e.withN(next2);
        expect(tu, RB);
        let x: Ex;
        if (kind(tu, e.ty) === KPTR) {
          x = ptrAdd(tu, e, i2, ADD);
        } else if (kind(tu, i2.ty) === KPTR) {
          x = ptrAdd(tu, i2, e, ADD);
        } else {
          return invalidOperands(tu, "[]", e.ty, i2.ty);
        }
        e = x;
        e = deref(tu, e);
        e = e.withPath(bitOf(hides) * HIDES);
        if (kind(tu, e.ty) === KFUNC) return errAboutEx(tu, "there are no arrays of", e.ty);
        break;
      }
      case INC:
      case DEC: {
        requireModifiable(tu, e);
        next(tu);
        const one = rvx(iconst(tu, I32, 1n), T_INT);
        e = assignOp(tu, e, k === INC ? PLUS : MINUS, one, true);
        break;
      }
      default: {
        return e;
      }
    }
  }
}

/** One of the `parts` of a struct as a value for a register. */
export function piece(tu: Tu, addr: u32, given: [u32, u8], size: i64): u32 {
  const off = given[0];
  const mt = given[1];
  const a = addOff(tu, addr, i64(off));
  const x: i64 = size - i64(off);
  const mt2 = mt === F64 && x <= 4n ? F32 : mt === I64 && x === 1n ? U8 : mt === I64 && x === 2n ? U16 : mt === I64 && x === 4n ? I32 : mt;
  return load(tu, mt2, a, false);
}

/** An address from which each of the `parts` can be read whole, for any number of uses. */
export function wholePieces(tu: Tu, e: Ex, abi: u8): u32 {
  if (abi >= ABI_HALVES) {
    const from = stash(tu, e.n);
    const room = roomForHalves(tu);
    const spread = laddr(tu, room, 0);
    moveHalves(tu, abi, [spread, 4n], [from, 2n]);
    return spread;
  }
  const size = tu.types[e.ty >>> 2].size;
  const x2: i64 = size % 8n;
  if (x2 === 0n || x2 === 1n || x2 === 2n || x2 === 4n) {
    if (isSimple(tu, e.n)) return e.n;
    return stash(tu, e.n);
  }
  const v = tempAgg(tu, e.ty);
  const a = laddr(tu, v, 0);
  const c = tuCopy(tu, a, e.n, size);
  tuEval(tu, c);
  return a;
}

export function passAggregate(tu: Tu, a: Ex, places: Places): void {
  "use noinline";
  if (isComplex(tu, a.ty)) a = complexInMemory(tu, a);
  const size = tu.types[a.ty >>> 2].size;
  const x: Passed = pass(tu, places, a.ty);
  switch (x.kind) {
    case PassedKind.NotAtAll: {
      discard(tu, a);
      return;
    }
    case PassedKind.InRegisters: {
      if (a.k === ExKind.E_PAIR) {
        const low = placesScalar(places, I64);
        const high = placesScalar(places, I64);
        tu.args.push(a.n, low, a.aux, high);
        break;
      }
      const abi = x.value;
      const addr = wholePieces(tu, a, abi);
      const all = abiParts(abi);
      for (const part of all) {
        const n = piece(tu, addr, part, size);
        const all2: u32[] = [n, placesScalar(places, part[1])];
        append(tu.args, all2);
      }
      break;
    }
    case PassedKind.OnStack: {
      const at = x.value;
      if (a.k === ExKind.E_PAIR) {
        tu.args.push(a.n, (A_STACK | at) >>> 0, a.aux, (A_STACK | (at + 8)) >>> 0);
        break;
      }
      const at6 = x.value;
      const size2 = iconst(tu, I64, size);
      const n = mk2(tu, IR_OPAQUE, I64, 0, 0, a.n, size2, 0);
      tu.args.push(n, (A_COPY | at6) >>> 0);
      break;
    }
    case PassedKind.InParts: {
      const parts: Gc<[u32, u8][]> = x.value;
      if (parts.length === 0) {
        discard(tu, a);
        return;
      }
      const parts2: Gc<[u32, u8][]> = x.value;
      const addr = wholeParts(tu, a, parts2);
      for (const part of parts2) {
        const n = partAt(tu, addr, part);
        const all: u32[] = [n, placesScalar(places, part[1] & (~ONE_BIT & 255))];
        append(tu.args, all);
      }
      break;
    }
    case PassedKind.ByReference: {
      let copy_: u32 = a.n;
      if (a.k === ExKind.E_PAIR) {
        copy_ = addressOfTemp(tu, a.ty);
        storeWide(tu, memx(copy_, a.ty), a);
      } else if ((a.fl & X_TEMP) === 0 || tu.ir.nodes[copy_].op !== LADDR) {
        copy_ = addressOfTemp(tu, a.ty);
        const c = tuCopy(tu, copy_, a.n, size);
        tuEval(tu, c);
      }
      escapes(tu, copy_);
      const all: u32[] = [copy_, placesScalar(places, I64)];
      append(tu.args, all);
      break;
    }
  }
}

export function call(tu: Tu, callee: Ex): Ex {
  const f = rv(tu, callee);
  const fty = tu.types[f.ty >>> 2].base;
  if (kind(tu, f.ty) !== KPTR || kind(tu, fty) !== KFUNC) return errAboutEx(tu, "function required, not", f.ty);
  const ft = tu.types[fty >>> 2].copy();
  if (
    (tu.g.tuning.inlineAlways !== 0 || tu.g.hasAlwaysInline) &&
    ft.fl === 0 &&
    !(callee.k === ExKind.E_MEM && tu.idents[callee.aux].special >= LIBC0)
  ) {
    const t: Template | null = inlineCandidate(tu, f);
    if (t !== null) {
      if (t.f.nparams === ft.n + bitOf(tu.types[ft.base >>> 2].mt === AGG) && fits(tu, t, fty)) return inlineCall(tu, t, fty);
    }
  }
  const base = tu.args.length;
  const places = placesFor(tu, ft);
  const convention = places.convention;
  placesBeginCall(places, ft.fl);
  placesFollow(places, ft.abi);
  if ((ft.abi === SWIFT || ft.abi === PRESERVES_NONE) && !tu.g.tier.isOptimizing) tu.f.flags = (tu.f.flags | FN_NOT_FOR_BASELINE) >>> 0;
  const ret = (ft.base & 0xfffffffc) >>> 0;
  const rmt = tu.types[ret >>> 2].mt;
  tu.f.flags = (tu.f.flags | (bitOf(ft.n === 0 && rmt === I64) * FN_ASKS)) >>> 0;
  let result: u32 = 0;
  let abi: u8 = 0;
  let inMemory: u32 = 0;
  if (rmt === AGG) {
    requireObjectType(tu, ret);
    abi = following(tu, convention, (it: Tu): u8 => classifyResultOf(it, ft.abi, ret));
    if (abi >= ABI_HALVES && abi < ABI_MEM) {
      result = roomForHalves(tu);
    } else if (abi !== ABI_MEM) {
      result = tempAgg(tu, ret);
      tu.ir.vars[result].align = Math.min(tu.ir.vars[result].align, 16);
    } else {
      inMemory = addressOfTemp(tu, ret);
      const all: u32[] = [inMemory, placesAddressOfResult(places)];
      append(tu.args, all);
      if (tu.ir.nodes[inMemory].op === LADDR) result = tu.ir.nodes[inMemory].a;
    }
  }
  let target: u32 = f.n;
  if ((tu.types[f.ty >>> 2].fl & TF_BLOCK) !== 0) target = passBlock(tu, target, places);
  let slot: u32 = hold(tu, target);
  let held: u32 = 0xffffffff;
  next(tu);
  let i: u32 = 0;
  let dropped: i64 = ft.len;
  while (tokK(tu.tok) !== RP) {
    const isDropped = (dropped & 1n) !== 0n;
    dropped = dropped >> 1n;
    if (isDropped) {
      const mark2 = mark(tu);
      assignment(tu);
      rewind(tu, mark2);
      eat(tu, LEX_COMMA);
      continue;
    }
    const a = assignment(tu);
    let a2: Ex = rv(tu, a);
    let x: u32;
    if (i < ft.n) {
      x = tu.params[ft.first + i].ty;
    } else {
      if ((ft.fl & (TF_VARIADIC | TF_OLD)) === 0) return err(tu, "too many arguments");
      if ((ft.fl & TF_VARIADIC) !== 0) placesBeginUnnamed(places);
      a2 = promote(tu, a2);
      const t = tu.types[a2.ty >>> 2].copy();
      if (t.kind === KFLOAT || (t.kind === KHALF && t.base === T_FP16)) {
        x = T_DOUBLE;
      } else {
        x = tuTypeOf(tu, a2);
      }
    }
    let pty: u32 = x;
    let mt: u8 = tu.types[pty >>> 2].mt;
    if (mt === V128 && placesTakesVectorsForIntegers(places)) {
      const next2 = cast(tu, a2, pty);
      a2 = next2;
      pty = T_U128;
      mt = AGG;
    }
    let n: u32 = 0;
    if (mt < AGG) {
      n = conv(tu, a2, pty);
    } else {
      a2 = cast(tu, a2, pty);
      if (isComplex(tu, pty) && ft.n === 1 && tu.ir.nodes[target].op === GADDR && callee.k === ExKind.E_MEM) {
        const e: Ex | null = libcCallWithComplex(tu, callee.aux, a2, ret);
        if (e !== null) {
          truncate(tu.args, base);
          expect(tu, RP);
          return e;
        }
      }
    }
    if (slot !== 0xffffffff) {
      if (held === 0xffffffff) {
        target = release(tu, slot, target);
      } else {
        const next2 = release(tu, slot, tu.args[held]);
        const at = held;
        tu.args[at] = next2;
      }
      slot = 0xffffffff;
    }
    if (mt < AGG) {
      if (kind(tu, pty) >= KVECTOR || mt === F80) {
        const x2: [u32, u8] = followingFor4(tu, convention, (it: Tu): [u32, u8] => rareArgument(it, n, pty, places));
        const lhs = x2[0];
        const lhs2 = x2[1];
        n = lhs;
        mt = lhs2;
      }
      if (mt > I64 && mt < V128 && places.floats !== Floats.OwnRegisters) {
        const x2: [u32, u8] = passFloatLikeInteger(tu, n, mt, places);
        const lhs = x2[0];
        const lhs2 = x2[1];
        n = lhs;
        mt = lhs2;
      }
      held = uVecAddU32(tu.args, n);
      const x2 = kind(tu, pty) >= KVECTOR;
      const place = x2
        ? followingFor2(tu, convention, (it: Tu): u32 => placeOfRareArgument(it, pty, mt, places))
        : !x2 && i < ft.n
          ? placesDeclared(places, mt, tu.params[ft.first + i].more)
          : placesScalar(places, mt);
      tu.args.push(place);
      slot = hold(tu, n);
    } else {
      followingFor5(tu, convention, (it: Tu): void => {
        passAggregate(it, a2, places);
      });
    }
    i++;
    if (tokK(tu.tok) !== LEX_COMMA) break;
    next(tu);
    if (tokK(tu.tok) === RP) return err(tu, "expression expected");
  }
  if (slot !== 0xffffffff) tu.ir.stmts.pop()!;
  if (i < ft.n && (ft.fl & TF_OLD) === 0) return err(tu, "too few arguments");
  if (placesAreTooMany(places)) return err(tu, "the arguments are too large");
  expect(tu, RP);
  if (
    callee.k === ExKind.E_MEM &&
    kind(tu, callee.ty) === KFUNC &&
    callee.aux !== 0 &&
    tu.idents[callee.aux].special >= LIBC0 &&
    rmt !== AGG
  ) {
    const e: Ex | null = libcCall(tu, callee.aux, base, rmt);
    if (e !== null) {
      truncate(tu.args, base);
      return e;
    }
  }
  let x: u8 = (ft.fl & (TF_VARIADIC | TF_OLD)) !== 0 ? CALL_VARARG : 0;
  if ((f.fl & X_TWICE) !== 0) {
    x |= CALL_TWICE;
    tu.f.flags = (tu.f.flags | FN_TWICE) >>> 0;
  }
  if ((f.fl & X_NORETURN) !== 0) x |= CALL_NORETURN;
  if (rmt === AGG && abi !== ABI_MEM) x |= CALL_MULTI;
  const x2 = kind(tu, ret);
  const comesAs = x2 >= 24 ? following(tu, convention, (it: Tu): u8 => typeInCalls(it, ret)) : rmt;
  if (abi === ABI_IN_PARTS) {
    const parts: Gc<[u32, u8][]> | null = partsForSwift(tu, ret);
    if (parts !== null) {
      for (const item of parts) {
        const off = item[0];
        const mt = item[1];
        tu.args.push(0, (A_RESULT | (mt << 8) | off) >>> 0);
      }
    }
  }
  let stackPointer: u32 = 0;
  if (places.align > 16) {
    const next2 = stash(tu, target);
    const next3 = alignStack(tu, base, places);
    target = next2;
    stackPointer = next3;
  }
  let n: u32 = emitCall(
    tu,
    target,
    base,
    x,
    comesAs === AGG ? VOID : vtOf(comesAs),
    places.stack,
    (places.fpr | (ft.abi << SHIFT_IN_CALL)) >>> 0,
    result,
    abi >= 60 && abi < 64 ? ABI_FLOATS | (abi & 3) : abi,
  );
  if (stackPointer !== 0) {
    const back = mk(tu, SPRESTORE, VOID, F_SIDE | 16, 0, stackPointer, 0, 0);
    if (rmt < AGG) {
      const value = stash(tu, n);
      n = comma(tu, back, value);
    } else {
      n = comma(tu, n, back);
    }
  }
  if (rmt === AGG) {
    tuEval(tu, n);
    let at: u32 = result !== 0 ? laddr(tu, result, 0) : inMemory;
    if (abi >= ABI_HALVES && abi < ABI_MEM) {
      const next2 = addressOfTemp(tu, ret);
      const old = at;
      at = next2;
      moveHalves(tu, abi, [at, 2n], [old, 4n]);
    }
    const base2 = memx(at, ret);
    const e = new Ex(base2.n, base2.ty, base2.aux, base2.path, base2.k, X_TEMP, base2.bfo, base2.bfw);
    return isWide(tu, ret) ? loadWide(tu, e) : e;
  }
  if (comesAs !== rmt) n = tuSameBits(tu, n, rmt);
  if (ft.abi === SWIFT && kind(tu, ret) === KBOOL) {
    const one = iconst(tu, I32, 1n);
    return rvx(bin(tu, AND, I32, n, one), ret);
  }
  return rvx(rmt < I32 ? un(tu, EXT, I32, rmt, n) : n, ret);
}

/** Returns the function, which takes its block for the first argument. */
export function passBlock(tu: Tu, block: u32, places: Places): u32 {
  "use cold";
  const block2 = stash(tu, block);
  const all: u32[] = [block2, placesScalar(places, I64)];
  append(tu.args, all);
  const invoke = addOff(tu, block2, 16n);
  return load(tu, I64, invoke, false);
}

export function rareArgument(tu: Tu, n: u32, ty: u32, places: Places): [u32, u8] {
  "use cold";
  if (isValueByReference(tu, ty)) return [addressOfCopy(tu, n, ty), I64];
  const mt = typeOfArgument(tu, ty, places);
  return [tuSameBits(tu, n, mt), mt];
}

export function addressOfCopy(tu: Tu, n: u32, ty: u32): u32 {
  const room = tu.types[ty >>> 2].size < 16n ? T_U128 : ty;
  const copy_ = addressOfTemp(tu, room);
  escapes(tu, copy_);
  const s = store(tu, tu.types[ty >>> 2].mt, copy_, n, false);
  return comma(tu, s, copy_);
}

export function passFloatLikeInteger(tu: Tu, n: u32, mt: u8, places: Places): [u32, u8] {
  "use cold";
  if (places.floats === Floats.LikeIntegers) return [bitsAs(tu, asInteger(mt), n), asInteger(mt)];
  const n2 = stash(tu, n);
  const place: u32 | null = placesNextGpr(places);
  if (place !== null) {
    const bits = bitsAs(tu, asInteger(mt), n2);
    tu.args.push(bits, place);
  }
  return [n2, mt];
}

/** For arguments that ask for more than a call gives them. Returns what the stack pointer has been. */
export function alignStack(tu: Tu, base: u32, places: Places): u32 {
  "use cold";
  const end = tu.args.length;
  for (let i = base; i < end; i += 2) {
    const d = tu.ir.nodes[tu.args[i]];
    let x: u32;
    if (d.op === IR_OPAQUE) {
      const address = stash(tu, d.a);
      x = mk2(tu, IR_OPAQUE, I64, 0, 0, address, d.b, 0);
    } else {
      x = stash(tu, tu.args[i]);
    }
    tu.args[i] = x;
  }
  tu.f.flags = (tu.f.flags | FN_ALLOCA) >>> 0;
  places.stack = int(alignUp(u64(places.stack), u64(places.align)) & 0xffffffffn);
  const former = mk(tu, SPSAVE, I64, F_SIDE | 16, 0, 0, 0, 0);
  const former2 = stash(tu, former);
  const mask = iconst(tu, I64, -i64(places.align));
  const aligned = bin(tu, AND, I64, former2, mask);
  const set = mk(tu, SPRESTORE, VOID, F_SIDE | 16, 0, aligned, 0, 0);
  tuEval(tu, set);
  return former2;
}

/** In `extra`: bytes on the stack, vector registers, result variable, its classes, then the arguments. */
export function emitCall(tu: Tu, target: u32, base: u32, x: u8, ty: u8, stack: u32, fpr: u32, result: u32, abi: u8): u32 {
  const at = tu.ir.extra.length;
  tu.f.out = Math.max(tu.f.out, stack);
  tu.ir.extra.push(stack, fpr, result, abi);
  appendPart(tu.ir.extra, tu.args, base, tu.args.length);
  const count = 0 + Math.trunc((tu.args.length - base) / 2);
  truncate(tu.args, base);
  const d = tu.ir.nodes[target];
  if (d.op === GADDR && nodeImm(d) === 0n && d.a !== 0) {
    x |= CALL_DIRECT;
    target = d.a;
  }
  noteCall(tu);
  return mk(tu, CALL, ty, F_CALL | F_SIDE | F_TRAP | 16, x, target, at, count);
}

export function callRuntime(tu: Tu, name: string, ty: u8, args: u32[]): u32 {
  const base = tu.args.length;
  const places2 = places(tu);
  for (const a of args) {
    const place = placesScalar(places2, tu.ir.nodes[a].ty);
    tu.args.push(a, place);
  }
  const g = linkGlobal(tu.g.link, bytesOf(name), true);
  const target = gaddr(tu, g, 0n);
  return emitCall(tu, target, base, 0, ty, places2.stack, places2.fpr, 0, 0);
}

/** What takes more than 64 bits comes to the highest number. */
export function constInt(tu: Tu): i64 {
  const v = constWithSign(tu);
  return has64Bits(v) ? wrapI64(v.low) : wrapI64(0x7fffffffffffffffn);
}

export function constWithSign(tu: Tu): Wide {
  tu.wantsConstant++;
  const strict = tu.f.flags & FN_STRICT;
  tu.f.flags = (tu.f.flags & ~FN_STRICT) >>> 0;
  const e = conditional(tu);
  tu.f.flags = (tu.f.flags | strict) >>> 0;
  tu.wantsConstant--;
  const e2 = rv(tu, e);
  if (!isConst(tu, e2.n) || (e2.k === ExKind.E_PAIR && !isConst(tu, e2.aux))) return err(tu, "constant expression required");
  if (!isInt(tu, e2.ty)) return errAboutWide(tu, "integer required, not", e2.ty);
  const v: i64 = nodeImm(tu.ir.nodes[e2.n]);
  const x2 = tu.types[e2.ty >>> 2].mt;
  const x3 = isUnsigned(tu, e2.ty);
  return e2.k === ExKind.E_PAIR
    ? Wide.signed(nodeImm(tu.ir.nodes[e2.aux]))
        .shl(64)
        .or(new Wide(wrapU64(v), 0n))
    : x2 === I32 && x3
      ? new Wide(u64(int(v & 0xffffffffn)), 0n)
      : x2 === I64 && x3
        ? new Wide(wrapU64(v), 0n)
        : Wide.signed(v);
}
