// Made by tools/from-rust/cc.sh.
import { bitOf, i64, int, latin1, u64, wrapI64 } from "dough";
import { Ref, truncate } from "../rust/core.ts";
import { NOTHING, isText, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { stripSuffix } from "../rust/buf.ts";
import { Wide, maxI128, minI128 } from "../rust/wide.ts";
import { appendPart } from "../rust/lists.ts";
import { divCeilU64, maxI64, minU64, saturatingAddI64, saturatingSubU64, usizeOf } from "../rust/integers.ts";
import {
  AGG,
  ASSIGN,
  ATOMIC_POINTER,
  A_AUTO,
  A_CONSTEXPR,
  A_NONE,
  A_PACKED,
  A_PTR32,
  A_THREAD,
  CARET,
  COLON,
  CONVENTION,
} from "./constants.ts";
import {
  ELLIPSIS,
  G_DEFINED,
  G_HIDDEN,
  G_READ_ONLY,
  G_THREAD,
  G_WEAK,
  I32,
  I64,
  IDENT,
  KARRAY,
  KBOOL,
  KFUNC,
  KPTR,
  KUINT,
  KVLA,
  KVOID,
  K_ATOMIC,
  K_ATTRIBUTE,
  K_CONST,
  K_EXTERN,
  K_REGISTER,
  K_RESTRICT,
  K_STATIC,
  K_VOLATILE,
  LB,
  LC,
  LEFT_OPEN,
  LEX_COMMA,
  LP,
} from "./constants-2.ts";
import {
  MODE_OF_CALLS,
  MUL,
  M_READ_ONLY,
  M_RESTRICT,
  NUM,
  Q_CONST,
  Q_VOL,
  RB,
  RC,
  RP,
  SEMI,
  SF_HIDDEN,
  SF_INLINE_ONLY,
  SF_STATIC,
  SF_WEAK,
  SMALL,
  STAR,
  SY_ENUM,
  SY_GLOBAL,
} from "./constants-3.ts";
import {
  SY_TAG,
  SY_TLS,
  TF_AS_ON_WINDOWS,
  TF_BLOCK,
  TF_ENUM,
  TF_OLD,
  TF_UNSIGNED,
  TF_VARIADIC,
  T_INT,
  T_LLONG,
  T_LONG,
  T_SCHAR,
  T_SHORT,
  T_UINT,
  T_ULONG,
} from "./constants-4.ts";
import { Attr } from "./records.ts";
import { DeclOpKind, ExKind } from "./records-2.ts";
import type { DeclOp } from "./records-2.ts";
import { Param } from "./records-5.ts";
import { Spec, Sym } from "./records-6.ts";
import { Tu, TypesMember } from "./records-7.ts";
import { PLACE_BITS_TABLE, UNITS_OF_TABLE } from "./tables.ts";
import {
  checkParameters,
  declaredHere,
  errAboutTrue,
  errAboutU32,
  redefinitionU32,
  typeExpected,
  typeExpectedSpec,
  unknownTypeU32,
} from "./checks.ts";
import { identName, tokK, tokV } from "./lex.ts";
import { name } from "./lex-2.ts";
import { mark, rewind } from "./stmt.ts";
import { nodeImm } from "./ir.ts";
import { blockVar } from "./init-2.ts";
import { passFeaturesOn } from "./features.ts";
import { err } from "./pp.ts";
import { has64Bits, hasOnlyReadConstants, isConst } from "./expr.ts";
import { bin, rv, stash } from "./expr-2.ts";
import { conv } from "./expr-3.ts";
import { assignment } from "./expr-4.ts";
import { stringBytes } from "./expr-5.ts";
import { constInt, constWithSign } from "./expr-6.ts";
import { applyMode, attrDefault, attributes, standardAttributes, startsType } from "./decl.ts";
import { lookupTag, specifiers } from "./decl-2.ts";
import { qualifiersOfElements, weakenSymbol } from "./decl-4.ts";
import { declareVariable } from "./decl-5.ts";
import {
  arrayOf,
  atomicType,
  isInt,
  isUnsigned,
  isWide,
  kind,
  newType,
  ptrTo,
  saysAllOf,
  sizeNode,
  vlaOf,
  withoutAtomic,
} from "./types.ts";
import { linkGlobal, local } from "./link.ts";
import { setBody } from "./link-2.ts";
import { checkDepth, declare, eat, enterScope, expect, identifier, isHidden, next, peek, popSyms } from "./unit.ts";

/** A bit-field is read in the narrowest unit that holds it and lies within the struct. */
export function placeBits(tu: Tu, i: u32, size: u64): void {
  let m: TypesMember = tu.members[i];
  const bit: u64 = u64(m.off) * 8n + u64(m.bfo);
  const w: u64 = u64(m.bfw);
  for (const bytes of PLACE_BITS_TABLE) {
    const natural: u64 = (bit / (bytes * 8n)) * bytes;
    const latest: u64 = minU64(bit / 8n, saturatingSubU64(size, bytes));
    for (const off of [natural, latest] as const) {
      if (bit >= off * 8n && bit + w <= (off + bytes) * 8n && off + bytes <= size) {
        m = m.withOff(int(off & 0xffffffffn));
        m = m.withBfo(int((bit - off * 8n) & 255n));
        m = m.withUnit(UNITS_OF_TABLE[usizeOf(bytes) - 1]);
        tu.members[i] = m;
        return;
      }
    }
  }
  const bytes: u64 = divCeilU64((bit % 8n) + w, 8n);
  if (bytes > 8n) return err(tu, "unsupported: bit-field across nine bytes");
  m = m.withOff(int((bit / 8n) & 0xffffffffn));
  m = m.withBfo(int(bit % 8n));
  m = m.withUnit(16 + int(bytes & 255n));
  tu.members[i] = m;
}

export function enumeration(tu: Tu): u32 {
  "use noinline";
  next(tu);
  const at = attrDefault();
  attributes(tu, at);
  let ty: u32;
  const fresh = (s: Tu): u32 => {
    const t = newType(s, KUINT, I32, 4n, 4, 0);
    makeEnumerationLike(s, t, T_UINT);
    s.types[t >>> 2].nall = 0;
    return t;
  };
  const tag = tu.tok;
  const hasTag = eat(tu, IDENT);
  const fixed: u32 | null = fixedTypeOfEnumeration(tu);
  if (hasTag) {
    const s = lookupTag(tu, tokV(tag));
    const isHere = tokK(tu.tok) === LC || fixed !== null;
    if (s !== 0 && (!isHere || tu.syms[s].depth === tu.depth)) {
      ty = tu.syms[s].ty;
      const t = tu.types[ty >>> 2];
      if ((t.fl & TF_ENUM) === 0 || (fixed !== null && kind(tu, fixed) !== t.kind)) {
        return err(tu, "the tag has been declared differently");
      }
    } else {
      ty = fresh(tu);
      tu.types[ty >>> 2].len = i64(tokV(tag));
      declare(tu, tokV(tag), SY_TAG, ty, 0);
    }
  } else {
    ty = fresh(tu);
  }
  if (fixed !== null) {
    makeEnumerationLike(tu, ty, fixed);
    tu.types[ty >>> 2].nall = 1;
  }
  if (hasTag && tokK(tu.tok) !== LC) return ty;
  expect(tu, LC);
  const v = new Wide(0n, 0n);
  const lo = new Wide(0n, 0n);
  const hi = new Wide(0n, 0n);
  let v2: Wide = v;
  let lo2: Wide = lo;
  let hi2: Wide = hi;
  const first = tu.syms.length;
  const old = tu.types[ty >>> 2].n;
  tu.types[ty >>> 2].n = 1;
  const isAgain = old !== 0;
  if (tokK(tu.tok) === RC) return err(tu, "identifier expected");
  while (tokK(tu.tok) !== RC) {
    const id = identifier(tu);
    const former: Sym | null = declaredHere(tu, id);
    next(tu);
    attributes(tu, attrDefault());
    if (eat(tu, ASSIGN)) v2 = constWithSign(tu);
    if (!has64Bits(v2) || (fixed !== null && !holds(tu, fixed, v2))) return err(tu, "the value does not fit the type of the enumeration");
    const isSame2 = (it: Sym): boolean => it.kind === SY_ENUM && it.v === ty && it.val === wrapI64(v2.low);
    if (former !== null ? !isAgain || !isSame2(former.copy()) : isAgain) return redefinitionU32(tu, isAgain ? tokV(tag) : id);
    const s = declare(
      tu,
      id,
      SY_ENUM,
      fixed !== null ? ty : holds(tu, T_INT, v2) ? T_INT : holds(tu, T_UINT, v2) ? T_UINT : holds(tu, T_LONG, v2) ? T_LONG : T_ULONG,
      ty,
    );
    tu.syms[s].val = wrapI64(v2.low);
    const old2 = tu.syms[s].prev;
    if (
      tu.syms[old2].kind === SY_ENUM &&
      tu.syms[old2].ident === id &&
      tu.syms[old2].depth === tu.depth &&
      tu.syms[old2].val !== tu.syms[s].val
    )
      return err(tu, "redefinition");
    lo2 = minI128(lo2, v2);
    hi2 = maxI128(hi2, v2);
    v2 = v2.add(new Wide(1n, 0n));
    if (!eat(tu, LEX_COMMA)) break;
  }
  expect(tu, RC);
  attributes(tu, at);
  const fits = (bits: u32): boolean => {
    if (lo2.isLess(new Wide(0n, 0n)))
      return !lo2.isLess(new Wide(1n, 0n).shl(bits - 1).neg()) && hi2.isLess(new Wide(1n, 0n).shl(bits - 1));
    return hi2.isLess(new Wide(1n, 0n).shl(bits));
  };
  const isShort = (at.fl & A_PACKED) !== 0 || tu.g.options.shortEnums;
  const like =
    (isShort && fits(8) ? T_SCHAR : isShort && fits(16) ? T_SHORT : fits(32) ? T_INT : T_LONG) + bitOf(!lo2.isLess(new Wide(0n, 0n))) * 4;
  makeEnumerationLike(tu, ty, fixed ?? like);
  tu.types[ty >>> 2].nall = 1;
  if (!holds(tu, T_INT, lo2) || !holds(tu, T_INT, hi2)) {
    for (let i = first; i < tu.syms.length; i++) {
      const item = tu.syms[i];
      if (!(item.kind === SY_ENUM && item.v === ty)) continue;
      item.ty = ty;
    }
  }
  return ty;
}

export function holds(tu: Tu, ty: u32, v: Wide): boolean {
  const isSigned = !isUnsigned(tu, ty);
  const t = tu.types[ty >>> 2];
  const bits: i64 = (t.kind === KBOOL ? i64(1) : t.size * 8n) - i64(bitOf(isSigned));
  return v.sar(int(bits)).isZero() || (isSigned && v.sar(int(bits)).equals(new Wide(0xffffffffffffffffn, 0xffffffffffffffffn)));
}

export function fixedTypeOfEnumeration(tu: Tu): u32 | null {
  if (tokK(tu.tok) !== COLON) return null;
  const next2: u64 = peek(tu);
  if (!startsType(tu, next2)) return null;
  next(tu);
  const ty = specifiers(tu).ty;
  if (!isInt(tu, ty) || isWide(tu, ty)) return err(tu, "integer type expected");
  return ty;
}

export function makeEnumerationLike(tu: Tu, ty: u32, like: u32): void {
  const like2 = tu.types[like >>> 2].copy();
  const t = tu.types[ty >>> 2];
  t.kind = like2.kind;
  t.mt = like2.mt;
  t.size = like2.size;
  t.align = like2.align;
  t.fl = like2.fl | TF_ENUM;
}

export function staticAssert(tu: Tu): void {
  next(tu);
  expect(tu, LP);
  const holds = constInt(tu) !== 0n;
  const text = Buf.ofText(": ");
  if (eat(tu, LEX_COMMA)) stringBytes(tu, text);
  if (!holds) {
    const text2 = latin1(stripSuffix(text.bytes(), "\u0000") ?? NOTHING);
    return err(tu, `static assertion failed${text2}`);
  }
  expect(tu, RP);
  expect(tu, SEMI);
}

export function pointerQualifiers(tu: Tu, at: Attr): u32 {
  "use inline";
  let q: u32 = 0;
  for (;;) {
    const x = tokK(tu.tok);
    matched: {
      switch (x) {
        case K_CONST: {
          q = (q | Q_CONST) >>> 0;
          break matched;
        }
        case K_VOLATILE: {
          q = (q | Q_VOL) >>> 0;
          break matched;
        }
        case K_ATOMIC: {
          q = (q | ATOMIC_POINTER) >>> 0;
          break matched;
        }
        case K_RESTRICT: {
          at.more |= M_RESTRICT;
          break matched;
        }
        case K_ATTRIBUTE: {
          attributes(tu, at);
          continue;
        }
        case LB: {
          if (tokK(peek(tu)) === LB) {
            attributes(tu, at);
            continue;
          }
          break;
        }
      }
      return q;
    }
    next(tu);
  }
}

export function qualifiedPointer(tu: Tu, to: u32, qualifiers: u32): u32 {
  "use inline";
  const pointer = ptrTo(tu, to);
  if (qualifiers >= ATOMIC_POINTER) return (atomicType(tu, pointer) | (qualifiers & 3)) >>> 0;
  return (pointer | qualifiers) >>> 0;
}

export function declarator(tu: Tu, ty: u32, name: Ref<u32>, at: Attr): u32 {
  while (tokK(tu.tok) === STAR) {
    next(tu);
    at.more &= ~M_RESTRICT & 255;
    const qualifiers = pointerQualifiers(tu, at);
    ty = qualifiedPointer(tu, ty, qualifiers);
  }
  if (tokK(tu.tok) === IDENT) {
    name.value = tokV(tu.tok);
    next(tu);
    if (tokK(tu.tok) !== LP && tokK(tu.tok) !== LB) return ty;
  }
  const mark = tu.ops.length;
  declaratorOps(tu, name, at);
  const end = tu.ops.length;
  for (let i = mark; i < end; i++) {
    const x = tu.ops[i];
    if (x.kind === DeclOpKind.Function) {
      const f = x.value;
      tu.types[f >>> 2].abi = at.more & CONVENTION;
      break;
    }
  }
  while (tu.ops.length > mark) {
    const x2: DeclOp = tu.ops.pop()!;
    let x: u32;
    switch (x2.kind) {
      case DeclOpKind.PointerOf32Bits: {
        x = T_INT;
        break;
      }
      case DeclOpKind.Pointer: {
        const qualifiers = x2.qualifiers;
        x = qualifiedPointer(tu, ty, qualifiers);
        break;
      }
      case DeclOpKind.Block: {
        const qualifiers = x2.qualifiers;
        if (kind(tu, ty) !== KFUNC) return err(tu, "a block needs the type of a function");
        const block = newType(tu, KPTR, I64, 8n, 8, ty);
        tu.types[block >>> 2].fl = TF_UNSIGNED | TF_BLOCK;
        x = (block | (qualifiers & 3)) >>> 0;
        break;
      }
      case DeclOpKind.Array: {
        const len: i64 = x2.len;
        x = arrayOf(tu, ty, len);
        break;
      }
      case DeclOpKind.VariableArray: {
        const len = x2.len;
        const known: i64 | null = x2.known;
        const size = sizeNode(tu, ty);
        const bytes = bin(tu, MUL, I64, len, size);
        x = vlaOf(tu, ty, bytes, known);
        break;
      }
      case DeclOpKind.Function: {
        const f = x2.value;
        const x4 = kind(tu, ty);
        if (x4 === KARRAY || x4 === KVLA || x4 === KFUNC) return errAboutU32(tu, "a function cannot return", ty);
        tu.types[f >>> 2].base = (withoutAtomic(tu, ty) | (ty & 3)) >>> 0;
        x = f;
        break;
      }
    }
    ty = x;
  }
  return ty;
}

/** Pushes the derivations so that the last one applies first. */
export function declaratorOps(tu: Tu, name: Ref<u32>, at: Attr): void {
  checkDepth(tu);
  const quals = new Wide(0n, 0n);
  let stars: i32 = 0;
  let quals2: Wide = quals;
  let areNarrow: u32 = 0;
  let areBlocks: u32 = 0;
  attributes(tu, at);
  for (;;) {
    const x2 = tokK(tu.tok);
    if (!(x2 === STAR || x2 === CARET)) break;
    areBlocks = ((areBlocks << 1) | bitOf(tokK(tu.tok) === CARET)) >>> 0;
    next(tu);
    quals2 = quals2.shl(3).or(new Wide(u64(pointerQualifiers(tu, at)), 0n));
    areNarrow = ((areNarrow << 1) | bitOf((at.fl & A_PTR32) !== 0)) >>> 0;
    at.fl = (at.fl & ~A_PTR32) >>> 0;
    stars++;
  }
  let open: boolean = false;
  let convention: u8 = 0;
  if (name.value === 0) {
    if (tokK(tu.tok) === IDENT) {
      name.value = tokV(tu.tok);
      next(tu);
    } else if (tokK(tu.tok) === LP) {
      next(tu);
      const outside = at.mode & MODE_OF_CALLS;
      at.mode &= ~MODE_OF_CALLS & 255;
      attributes(tu, at);
      if ((at.mode & MODE_OF_CALLS) !== 0 && tokK(tu.tok) === STAR) {
        at.mode = at.mode & (~MODE_OF_CALLS & 255);
        convention = TF_AS_ON_WINDOWS;
      }
      at.mode |= outside;
      if (tokK(tu.tok) === RP || tokK(tu.tok) === ELLIPSIS || startsType(tu, tu.tok)) {
        open = true;
      } else {
        declaratorOps(tu, name, at);
        expect(tu, RP);
      }
    }
  }
  for (;;) {
    if (open || tokK(tu.tok) === LP) {
      if (!open) next(tu);
      open = false;
      const mayBeDefined = tu.depth === 0 && name.value !== 0 && tu.ops.length === 0;
      const f = parameters(tu, mayBeDefined);
      tu.types[f >>> 2].fl |= convention;
      tu.ops.push({ kind: DeclOpKind.Function, value: f });
    } else if (tokK(tu.tok) === LB) {
      next(tu);
      if (tokK(tu.tok) === LB) {
        standardAttributes(tu, at);
        continue;
      }
      for (;;) {
        const x2 = tokK(tu.tok);
        let x: boolean;
        switch (x2) {
          case K_STATIC:
          case 92:
          case 93:
          case 94:
          case 95: {
            x = true;
            break;
          }
          default: {
            x = false;
          }
        }
        if (!x) break;
        next(tu);
      }
      let op: DeclOp = { kind: DeclOpKind.Array, len: -1n };
      if (tokK(tu.tok) === STAR && tokK(peek(tu)) === RB) {
        next(tu);
        op = { kind: DeclOpKind.Array, len: LEFT_OPEN };
      } else if (tokK(tu.tok) !== RB) {
        const x2 = tokK(tu.tok);
        if (!(x2 === NUM || x2 === SMALL) || tokK(peek(tu)) !== RB) declareParameters(tu);
        const folds = tu.f.folds;
        tu.wantsConstant++;
        const e = assignment(tu);
        tu.wantsConstant--;
        const e2 = rv(tu, e);
        if (!isInt(tu, e2.ty)) {
          errAboutTrue(tu, "the size of an array cannot be of type", e2.ty);
          return;
        }
        const n = conv(tu, e2, T_LLONG);
        if (isConst(tu, n) && (folds === tu.f.folds || tu.depth === 0)) {
          const len: i64 = nodeImm(tu.ir.nodes[n]);
          const x = e2.k === ExKind.E_PAIR && isConst(tu, e2.aux);
          const high: i64 = x ? nodeImm(tu.ir.nodes[e2.aux]) : len >> 63n;
          if (high < 0n && !isUnsigned(tu, e2.ty)) return err(tu, "negative array size");
          if (high !== 0n || len < 0n) return err(tu, "type is too large");
          op = { kind: DeclOpKind.Array, len };
        } else {
          if (tu.depth === 0) return err(tu, "array size is not constant");
          const isKnown = isConst(tu, n) && nodeImm(tu.ir.nodes[n]) >= 0n && hasOnlyReadConstants(tu.f.folds, folds);
          const known: i64 | null = isKnown ? nodeImm(tu.ir.nodes[n]) : null;
          const len = stash(tu, n);
          op = { kind: DeclOpKind.VariableArray, len, known };
        }
      }
      expect(tu, RB);
      tu.ops.push(op);
    } else {
      break;
    }
  }
  if (stars > 32) return err(tu, "too many levels of pointers in one declarator");
  const end = stars;
  for (let i = 0; i < end; i++) {
    const qualifiers = int(quals2.and(new Wide(7n, 0n)).low);
    tu.ops.push(
      (areNarrow & 1) === 0 && (areBlocks & 1) === 0
        ? { kind: DeclOpKind.Pointer, qualifiers }
        : (areNarrow & 1) === 0
          ? { kind: DeclOpKind.Block, qualifiers }
          : { kind: DeclOpKind.PointerOf32Bits },
    );
    quals2 = quals2.shr(3);
    areNarrow = areNarrow >>> 1;
    areBlocks = areBlocks >>> 1;
  }
}

export function takeFromFrame(tu: Tu, bytes: i64): void {
  tu.f.bytesOfObjects = saturatingAddI64(tu.f.bytesOfObjects, maxI64(bytes, 0n));
  if (tu.f.bytesOfObjects > 0x40000000n) return err(tu, "local variables are too large");
}

export function alignment(tu: Tu): u32 {
  const n: i64 = constInt(tu);
  if (!(n >= 0n && n <= 0x10000000n) || (n & (n - 1n)) !== 0n) return err(tu, "alignment is not a power of two");
  return int(n & 0xffffffffn);
}

/** A type may name the parameters ahead of it. */
export function declareParameters(tu: Tu): void {
  "use cold";
  const end = tu.paramStack.length;
  for (let i = tu.f.paramBase; i < end; i++) {
    const p = tu.paramStack[i];
    if (p.var_ === 0 && p.name !== 0) {
      const t = tu.types[p.ty >>> 2].copy();
      const size = t.mt === AGG ? 0 : int(t.size & 0xffffffffn);
      const v = blockVar(tu, t.mt, size, t.align);
      tu.paramStack[i] = tu.paramStack[i].withVar(v);
      declareVariable(tu, p.name, p.ty, v);
    }
  }
}

export function adjustParameter(tu: Tu, ty: u32): u32 {
  const t = tu.types[ty >>> 2];
  if (t.kind === KARRAY || t.kind === KVLA) {
    const base = (t.base | (ty & 3)) >>> 0;
    return ptrTo(tu, base);
  }
  if (t.kind === KFUNC) return ptrTo(tu, ty);
  return ty;
}

export function parameters(tu: Tu, mayBeDefined: boolean): u32 {
  const base = tu.paramStack.length;
  const mark2 = tu.syms.length;
  const code = mark(tu);
  const vars = tu.ir.vars.length;
  enterScope(tu);
  let fl: u8 = 0;
  if (tokK(tu.tok) === RP) {
    fl = tu.g.options.isC23 ? 0 : TF_OLD;
  } else if (tokK(tu.tok) === IDENT && !startsType(tu, tu.tok)) {
    fl = TF_OLD;
    for (;;) {
      tu.paramStack.push(new Param(T_INT, tokV(tu.tok), 0, 0));
      const name = tu.tok;
      expect(tu, IDENT);
      const x2 = tokK(tu.tok);
      if (x2 === IDENT || x2 === STAR) return unknownTypeU32(tu, name);
      if (!eat(tu, LEX_COMMA)) break;
    }
  } else {
    for (;;) {
      if (eat(tu, ELLIPSIS)) {
        fl = TF_VARIADIC;
        break;
      }
      const s = specifiers(tu);
      if ((s.at.fl & A_NONE) !== 0) return typeExpected(tu);
      if (!(s.storage === 0 || s.storage === K_REGISTER) || (s.at.fl & (A_AUTO | A_THREAD)) !== 0)
        return err(tu, "a parameter has no storage class but register");
      let name: u32 = 0;
      const lent = new Ref<u32>(name);
      const result = declarator(tu, s.ty, lent, s.at);
      name = lent.value;
      let ty: u32 = result;
      if (tokK(tu.tok) === K_ATTRIBUTE) attributes(tu, s.at);
      if (kind(tu, ty) === KVOID) {
        if (name !== 0 || (ty & 3) !== 0 || s.storage !== 0 || base !== tu.paramStack.length)
          return errAboutU32(tu, "a parameter cannot be of type", ty);
        break;
      }
      if (s.at.mode !== 0) ty = applyMode(tu, ty, s.at);
      const ty2 = adjustParameter(tu, ty);
      let more: u8 = s.at.more & (kind(tu, ty2) === KPTR ? ~CONVENTION & 255 : 0);
      if ((more & M_RESTRICT) !== 0 && (tu.types[ty2 >>> 2].base & Q_CONST) !== 0) more |= M_READ_ONLY;
      tu.paramStack.push(new Param(ty2, name, 0, more));
      if (!eat(tu, LEX_COMMA)) break;
    }
  }
  if (tu.paramStack.length - base > 1) checkParameters(tu, base);
  expect(tu, RP);
  tu.depth--;
  popSyms(tu, mark2);
  if (!mayBeDefined && tu.ir.vars.length !== vars) {
    rewind(tu, code);
    const from = tu.f.paramBase;
    for (let i = from; i < base; i++) {
      tu.paramStack[i] = tu.paramStack[i].withVar(tu.paramStack[i].var_ >= vars ? 0 : tu.paramStack[i].var_);
    }
  }
  const f = newType(tu, KFUNC, AGG, 1n, 1, 0);
  const first = tu.params.length;
  appendPart(tu.params, tu.paramStack, base, tu.paramStack.length);
  const n = tu.paramStack.length - base;
  truncate(tu.paramStack, base);
  const t = tu.types[f >>> 2];
  t.first = first;
  t.fl = fl;
  t.nall = n;
  t.n = fl === TF_OLD ? 0 : n;
  return f;
}

export function typeName(tu: Tu): u32 {
  return typeNameWithStorage(tu).ty;
}

export function typeNameWithStorage(tu: Tu): Spec {
  const s = specifiers(tu);
  if ((s.at.fl & A_NONE) !== 0) return typeExpectedSpec(tu);
  if (tokK(tu.tok) !== RP && tokK(tu.tok) !== LEX_COMMA) {
    const lent = new Ref<u32>(0);
    s.ty = declarator(tu, s.ty, lent, s.at);
    if (s.at.mode !== 0) s.ty = applyMode(tu, s.ty, s.at);
  }
  s.ty = (s.ty | (bitOf((s.at.fl & A_CONSTEXPR) !== 0) * Q_CONST)) >>> 0;
  return s.copy();
}

/** The symbol of something with linkage. At file scope a name has one symbol, however often it is declared. */
export function declareGlobal(tu: Tu, id: u32, ty: u32, storage: u8, fl: u16): u32 {
  let s: u32 = tu.idents[id].sym;
  while (tu.syms[s].depth !== 0 || isHidden(tu, s)) {
    s = tu.syms[s].prev;
  }
  const known = tu.syms[s].kind === SY_GLOBAL || tu.syms[s].kind === SY_TLS;
  if (known) {
    const old = tu.types[tu.syms[s].ty >>> 2].copy();
    if (old.kind === KFUNC && old.abi !== 0 && kind(tu, ty) === KFUNC) tu.types[ty >>> 2].abi = old.abi;
    const new_ = tu.types[ty >>> 2];
    const keep = old.kind === KFUNC ? (new_.fl & TF_OLD) !== 0 && (old.fl & TF_OLD) === 0 : new_.size < 0n;
    tu.syms[s].fl |= fl;
    if (fl >= SF_HIDDEN && tu.syms[s].v !== 0)
      tu.g.link.syms[tu.syms[s].v].fl = (tu.g.link.syms[tu.syms[s].v].fl | (((0 + Math.trunc(fl / SF_HIDDEN)) % 16) * G_HIDDEN)) >>> 0;
    if ((fl & SF_WEAK) !== 0) weakenSymbol(tu, s);
    if (tu.depth === 0) {
      const mayGetLength = old.kind === KARRAY && old.size < 0n;
      if (!mayGetLength && (keep || saysAllOf(tu, tu.syms[s].ty, ty))) return s;
      if ((tu.syms[s].fl & SF_STATIC) !== 0) gsymOf(tu, s);
      const d = tu.syms[s].copy();
      const newer = declare(tu, id, SY_GLOBAL, ty, 0);
      tu.syms[newer] = new Sym(d.ident, s, ty, d.v, d.val, d.kind, d.fl, d.depth, d.body);
      passFeaturesOn(tu, s, newer, new Wide(0n, 0n));
      return newer;
    }
    const v = gsymOf(tu, s);
    const d = tu.syms[s].copy();
    const inner = declare(tu, id, d.kind, keep ? d.ty : ty, v);
    tu.syms[inner].fl = d.fl;
    return inner;
  }
  if (storage === K_EXTERN) {
    const name2: Bytes = name(tu, id);
    tu.g.declaresBound ||= isText(name2, "end") || isText(name2, "_end") || startsWithText(name2, "__start_");
  }
  const s2 = declare(tu, id, SY_GLOBAL, ty, 0);
  tu.syms[s2].fl = fl | (storage === K_STATIC ? SF_STATIC : 0);
  return s2;
}

export function gsymOf(tu: Tu, s: u32): u32 {
  "use noinline";
  const d = tu.syms[s].copy();
  if (d.v !== 0) return d.v;
  const isFn = kind(tu, d.ty) === KFUNC;
  let name: u32 = d.val !== 0n ? int(d.val & 0xffffffffn) : d.ident;
  if (d.val === 0n && (d.fl & SF_STATIC) === 0) {
    let found: [u32, u32] | null = null;
    for (const item of tu.externalNames) {
      if (item[0] === name) {
        found = item;
        break;
      }
    }
    name = found !== null ? found[1] : name;
  }
  const name2: Bytes = identName(tu.idents[name], tu.longNames.bytes());
  const l = tu.g.link;
  const g = (d.fl & SF_STATIC) !== 0 ? local(l, name2, isFn) : linkGlobal(l, name2, isFn);
  if ((d.fl & SF_WEAK) !== 0 && (l.syms[g].fl & G_DEFINED) === 0) l.syms[g].fl = (l.syms[g].fl | G_WEAK) >>> 0;
  l.syms[g].fl = (l.syms[g].fl | (((0 + Math.trunc(d.fl / SF_HIDDEN)) % 16) * G_HIDDEN)) >>> 0;
  if (qualifiersOfElements(tu, d.ty) === Q_CONST) tu.g.link.syms[g].fl = (tu.g.link.syms[g].fl | G_READ_ONLY) >>> 0;
  const l2 = tu.g.link;
  if (d.kind === SY_TLS) l2.syms[g].fl = (l2.syms[g].fl | G_THREAD) >>> 0;
  if (d.body !== 0) setBody(l2, g, d.body, (d.fl & SF_INLINE_ONLY) !== 0);
  tu.syms[s].v = g;
  return g;
}
