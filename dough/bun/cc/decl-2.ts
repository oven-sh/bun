// Made by tools/from-rust/cc.sh.
import { bitOf, ctz64, i64, int, u64, wrapI64, wrapU64 } from "dough";
import { Ref, truncate, unreachable } from "../rust/core.ts";
import { isText } from "../rust/bytes.ts";
import { anyFrom } from "../rust/lists.ts";
import { divCeilU64, isPowerOfTwo, maxI64, maxU64, minU64 } from "../rust/integers.ts";
import {
  AGG,
  A_AUTO,
  A_AUTOTYPE,
  A_CONSTEXPR,
  A_DECLSPEC_ALIGN,
  A_GCC_STRUCT,
  A_INLINE,
  A_MS_STRUCT,
  A_NONE,
  A_NORETURN,
  A_NO_TYPE,
  A_PACKED,
  A_THREAD,
  A_TRANSPARENT,
  A_WITHOUT_TAG,
  BIT_INT,
  COLON,
} from "./constants.ts";
import {
  HIDES,
  IDENT,
  KARRAY,
  KBOOL,
  KCOMPLEX,
  KSTRUCT,
  KUNION,
  KVLA,
  K_ALIGNAS,
  K_ATOMIC,
  K_ATTRIBUTE,
  K_AUTO,
  K_AUTOTYPE,
  K_BOOL,
  K_CHAR,
  K_COMPLEX,
  K_CONST,
  K_CONSTEXPR,
  K_DOUBLE,
  K_ENUM,
  K_EXTENSION,
  K_EXTERN,
  K_FLOAT,
  K_FLOAT128,
  K_INLINE,
  K_INT128,
  K_LONG,
  K_NORETURN,
  K_RESTRICT,
  K_SHORT,
  K_SIGNED,
  K_STATIC,
  K_STATIC_ASSERT,
  K_STRUCT,
  K_THREAD,
  K_TYPEDEF,
  K_TYPEOF,
  K_TYPEOF_UNQUAL,
  K_UNION,
  K_UNSIGNED,
  K_VALIST,
  K_VOID,
  K_VOLATILE,
  LB,
  LC,
  LEX_COMMA,
  LP,
} from "./constants-2.ts";
import { MODE_OF_CALLS, M_MAY_ALIAS, Q_CONST, Q_VOL, RC, RP, SEMI, SOFT, STAR } from "./constants-3.ts";
import {
  SY_TAG,
  SY_TYPEDEF,
  TF_ATOMIC,
  TF_HAS_CONST,
  TF_HAS_POINTERS,
  TF_HAS_VOLATILE,
  TF_TRANSPARENT,
  TWO_TYPES,
  T_BOOL,
  T_CHAR,
  T_DOUBLE,
  T_FLOAT,
  T_I128,
  T_INT,
  T_LDOUBLE,
  T_LLONG,
  T_LONG,
  T_SCHAR,
  T_SHORT,
  T_UCHAR,
  T_VOID,
} from "./constants-4.ts";
import { Attr } from "./records.ts";
import { Convention } from "./records-2.ts";
import { Layout } from "./records-4.ts";
import { Spec } from "./records-6.ts";
import { Tu, TypesMember } from "./records-7.ts";
import { checkMembers, goTogether, hasConstantParts, mayBeRepeated, typeExpected } from "./checks.ts";
import { identTag, tokK, tokV, tokWithK } from "./lex.ts";
import { name } from "./lex-2.ts";
import { spell } from "./lex-4.ts";
import { alignUp } from "./util.ts";
import { mayHoldAddress } from "./init-2.ts";
import { complexOf } from "./complex.ts";
import { optionsTagsCanBeMembers } from "./flags.ts";
import { err } from "./pp.ts";
import { arm, unevaluated } from "./expr-4.ts";
import { constInt } from "./expr-6.ts";
import { applyMode, attrDefault, attributes, startsType } from "./decl.ts";
import { alignment, declarator, declareParameters, enumeration, placeBits, staticAssert, typeName } from "./decl-3.ts";
import { hasVolatileParts } from "./decl-4.ts";
import {
  arrayOf,
  atomicType,
  cloneType,
  compatible,
  completeAtomicTypes,
  isIncomplete,
  isInt,
  isRecord,
  kind,
  newType,
  noteMembers,
  requireInitializableType,
  withFixedLength,
  withoutAtomic,
} from "./types.ts";
import { checkDepth, declare, eat, expect, lookup, next, peek } from "./unit.ts";

/** Behind a type it may be the name that is declared. */
export function takeForKeyword(tu: Tu): boolean {
  "use cold";
  const d = tu.syms[lookup(tu, tokV(tu.tok))].copy();
  const next = tokK(peek(tu));
  let holds = d.kind === SY_TYPEDEF;
  if (holds) {
    const x2 = d.v & 255;
    holds =
      x2 === K_ALIGNAS
        ? next === LP
        : (x2 === K_CONSTEXPR || x2 === K_THREAD) && (next === IDENT || next === STAR || (next >= 72 && next <= 106));
  }
  const isKeyword = holds;
  if (isKeyword) tu.tok = tokWithK(tu.tok, d.v & 255);
  return isKeyword;
}

export function specifiers(tu: Tu): Spec {
  "use inline";
  return specifiersBehind(tu, attrDefault());
}

export function specifiersBehind(tu: Tu, given: Attr): Spec {
  const at = given.copy();
  checkDepth(tu);
  const s = new Spec(0xffffffff, 0, at.copy());
  let seen: u32 = 0;
  let longs: u32 = 0;
  let q: u32 = 0;
  let isPrivate: boolean = false;
  let atomic: boolean = false;
  let isComplex: boolean = false;
  let isAuto: boolean = false;
  let turns: i32 = 0;
  outer: for (;;) {
    const k = tokK(tu.tok);
    turns++;
    if (k >= K_STRUCT && k <= K_VALIST && (seen !== 0 || s.ty !== 0xffffffff)) return err(tu, TWO_TYPES);
    matched: {
      switch (k) {
        case IDENT: {
          if (tu.g.lazy && s.ty === 0xffffffff && isText(name(tu, tokV(tu.tok)), "_BitInt")) {
            next(tu);
            expect(tu, LP);
            const x: i64 = constInt(tu);
            let like: u32;
            switch (x) {
              case 8n: {
                like = T_SCHAR;
                break;
              }
              case 16n: {
                like = T_SHORT;
                break;
              }
              case 32n: {
                like = T_INT;
                break;
              }
              case 64n: {
                like = T_LONG;
                break;
              }
              default: {
                return err(tu, "unsupported: _BitInt of this width");
              }
            }
            s.ty = cloneType(tu, like + ((seen >>> (K_UNSIGNED - K_VOID)) & 1) * 4);
            tu.types[s.ty >>> 2].shape = BIT_INT;
            break matched;
          }
          if (seen !== 0 || s.ty !== 0xffffffff) {
            if (tu.idents[tokV(tu.tok)].special === SOFT && takeForKeyword(tu)) continue;
            break outer;
          }
          const d = tu.syms[lookup(tu, tokV(tu.tok))];
          if (d.kind !== SY_TYPEDEF) break outer;
          if (d.v !== 0) {
            tu.tok = tokWithK(tu.tok, d.v & 255);
            continue;
          }
          s.ty = d.ty;
          break matched;
        }
        case 72:
        case 73:
        case 74:
        case 75:
        case 76:
        case 77:
        case 78:
        case 79:
        case 80:
        case 81:
        case 82: {
          const isAgain = (seen & (1 << (k - K_VOID))) !== 0;
          if (s.ty !== 0xffffffff || (isAgain && !mayBeRepeated(k))) return err(tu, TWO_TYPES);
          seen = (seen | (1 << (k - K_VOID))) >>> 0;
          longs += bitOf(k === K_LONG);
          break matched;
        }
        case K_CONST: {
          q = (q | Q_CONST) >>> 0;
          break matched;
        }
        case 98:
        case 99:
        case 100:
        case 101: {
          if (s.storage !== 0 && s.storage !== k) return err(tu, "more than one storage class");
          s.storage = k;
          isPrivate = k === K_EXTERN && !isText(spell(tu, tu.tok), "extern");
          break matched;
        }
        case K_STRUCT:
        case K_UNION: {
          s.ty = record(tu, k, s.at);
          continue;
        }
        case K_ENUM: {
          s.ty = enumeration(tu);
          continue;
        }
        case K_VOLATILE: {
          q = (q | Q_VOL) >>> 0;
          break matched;
        }
        case K_RESTRICT:
        case K_EXTENSION: {
          break matched;
        }
        case K_INLINE: {
          s.at.fl = (s.at.fl | A_INLINE) >>> 0;
          break matched;
        }
        case K_NORETURN: {
          s.at.fl = (s.at.fl | A_NORETURN) >>> 0;
          break matched;
        }
        case K_THREAD: {
          s.at.fl = (s.at.fl | A_THREAD) >>> 0;
          break matched;
        }
        case K_AUTO: {
          isAuto = true;
          break matched;
        }
        case K_CONSTEXPR: {
          s.at.fl = (s.at.fl | A_CONSTEXPR) >>> 0;
          break matched;
        }
        case K_ATTRIBUTE: {
          attributes(tu, s.at);
          continue;
        }
        case LB: {
          if (tokK(peek(tu)) === LB) {
            attributes(tu, s.at);
            continue;
          }
          break;
        }
        case K_VALIST: {
          s.ty = tu.tValist;
          break matched;
        }
        case K_TYPEOF:
        case K_TYPEOF_UNQUAL: {
          next(tu);
          expect(tu, LP);
          declareParameters(tu);
          s.ty = startsType(tu, tu.tok) ? typeName(tu) : unevaluated(tu, K_TYPEOF).ty;
          if (k === K_TYPEOF_UNQUAL) s.ty = unqualified(tu, s.ty);
          if (tokK(tu.tok) !== RP) return err(tu, "')' expected");
          break matched;
        }
        case K_AUTOTYPE: {
          s.at.fl = (s.at.fl | A_AUTOTYPE) >>> 0;
          s.ty = T_VOID;
          break matched;
        }
        case K_ATOMIC: {
          atomic = true;
          next(tu);
          if (eat(tu, LP)) {
            s.ty = typeName(tu);
            expect(tu, RP);
          }
          continue;
        }
        case K_ALIGNAS: {
          next(tu);
          expect(tu, LP);
          let n: u32;
          if (startsType(tu, tu.tok)) {
            const t = typeName(tu);
            n = tu.types[t >>> 2].align;
          } else {
            n = alignment(tu);
          }
          s.at.align = Math.max(s.at.align, n);
          expect(tu, RP);
          continue;
        }
        case K_COMPLEX: {
          isComplex = true;
          break matched;
        }
        case K_FLOAT128: {
          return err(tu, "unsupported: __float128");
        }
      }
      break;
    }
    next(tu);
  }
  s.at.fl = (s.at.fl | ((bitOf(turns === 1) * A_NONE) | (bitOf(isAuto) * A_AUTO))) >>> 0;
  if (s.ty === 0xffffffff) {
    if ((!isPowerOfTwo(seen) && !goTogether(seen, longs)) || longs > 2) return err(tu, "these keywords do not make a type");
    const has = (k: u8): boolean => (seen & (1 << (k - K_VOID))) !== 0;
    const u = bitOf(has(K_UNSIGNED)) * 4;
    let x: u32;
    if (has(K_CHAR)) {
      if (u !== 0) {
        x = T_UCHAR;
      } else if (has(K_SIGNED)) {
        x = T_SCHAR;
      } else {
        x = T_CHAR;
      }
    } else if (has(K_VOID)) {
      x = T_VOID;
    } else if (has(K_DOUBLE) || (isComplex && seen === 0)) {
      if (longs !== 0) {
        x = T_LDOUBLE;
      } else {
        x = T_DOUBLE;
      }
    } else if (longs !== 0) {
      x = (longs === 2 ? T_LLONG : T_LONG) + u;
    } else if (has(K_SHORT)) {
      x = T_SHORT + u;
    } else if (has(K_FLOAT)) {
      x = T_FLOAT;
    } else if (has(K_BOOL)) {
      x = T_BOOL;
    } else if (has(K_INT128)) {
      x = T_I128 + u;
    } else {
      s.at.fl = (s.at.fl | (bitOf(seen === 0) * (A_NO_TYPE | (bitOf(isAuto) * A_AUTOTYPE)))) >>> 0;
      x = T_INT + u;
    }
    s.ty = x;
  }
  if ((s.at.fl & A_CONSTEXPR) !== 0) {
    s.storage = K_STATIC;
  } else if (isPrivate && (s.at.fl & A_INLINE) !== 0) {
    s.storage = 0;
  }
  if (
    (s.storage === K_TYPEDEF && (s.at.fl & A_THREAD) !== 0) ||
    (s.storage !== 0 && (s.at.fl & (A_AUTO | A_AUTOTYPE | A_CONSTEXPR)) >>> 0 === A_AUTO)
  )
    return err(tu, "more than one storage class");
  if (isComplex) s.ty = complexOf(tu, s.ty);
  if (atomic) s.ty = atomicType(tu, s.ty);
  if ((s.at.mode & (~MODE_OF_CALLS & 255)) !== 0) {
    const ofCalls = s.at.mode & MODE_OF_CALLS;
    s.at.mode &= ~MODE_OF_CALLS & 255;
    s.ty = applyMode(tu, s.ty, s.at);
    s.at.mode = ofCalls;
  }
  s.ty = (s.ty | q) >>> 0;
  return s.copy();
}

export function unqualified(tu: Tu, ty: u32): u32 {
  checkDepth(tu);
  const t = tu.types[ty >>> 2].copy();
  if (t.kind !== KARRAY) return withoutAtomic(tu, ty);
  const base = unqualified(tu, t.base);
  return arrayOf(tu, base, t.len);
}

export function lookupTag(tu: Tu, id: u32): u32 {
  let s: u32 = identTag(tu.idents[id]);
  while ((s - tu.hide0) >>> 0 < tu.hideN) {
    s = tu.syms[s].prev;
  }
  return s;
}

export function record(tu: Tu, k: u8, ahead: Attr): u32 {
  "use noinline";
  const old = tu.isTypeOfMember;
  tu.isTypeOfMember = false;
  next(tu);
  const at = attrDefault();
  if ((ahead.fl & A_DECLSPEC_ALIGN) !== 0) at.align = ahead.align;
  attributes(tu, at);
  let ty: u32 = 0;
  let earlier: u32 = 0;
  const kind2 = k === K_STRUCT ? KSTRUCT : KUNION;
  if (tokK(tu.tok) === IDENT) {
    const id = tokV(tu.tok);
    next(tu);
    const s = lookupTag(tu, id);
    const here = tokK(tu.tok) === LC || (tokK(tu.tok) === SEMI && !old);
    if (s !== 0 && (!here || tu.syms[s].depth === tu.depth)) {
      ty = tu.syms[s].ty;
      if (kind(tu, ty) !== kind2) return err(tu, "the tag has been declared differently");
      if (tokK(tu.tok) === LC && tu.types[ty >>> 2].size >= 0n) {
        const next2 = newType(tu, kind2, AGG, -1n, 1, 0);
        const old2 = ty;
        ty = next2;
        earlier = old2;
        tu.types[ty >>> 2].len = i64(id);
      }
    } else {
      ty = newType(tu, kind2, AGG, -1n, 1, 0);
      tu.types[ty >>> 2].len = i64(id);
      declare(tu, id, SY_TAG, ty, 0);
    }
    if (tokK(tu.tok) !== LC) return ty;
  }
  if (ty === 0) {
    ty = newType(tu, kind2, AGG, -1n, 1, 0);
    ahead.fl = (ahead.fl | A_WITHOUT_TAG) >>> 0;
  }
  expect(tu, LC);
  const base = tu.memberStack.length;
  while (tokK(tu.tok) !== RC) {
    if (tokK(tu.tok) === K_STATIC_ASSERT) {
      staticAssert(tu);
      continue;
    }
    if (eat(tu, SEMI)) continue;
    tu.isTypeOfMember = true;
    const s = specifiers(tu);
    tu.isTypeOfMember = false;
    if (tokK(tu.tok) === K_STATIC_ASSERT) continue;
    if ((s.at.fl & A_NONE) !== 0) return typeExpected(tu);
    if (s.storage !== 0 || (s.at.fl & (A_AUTO | A_THREAD | A_INLINE)) !== 0) return err(tu, "a member has no storage class");
    const all: boolean[] = [true];
    for (let i = 0; ; i++) {
      const isFirst = i < 1 && all[i];
      let name: u32 = 0;
      const mat = s.at.copy();
      let mty: u32 = s.ty;
      let holds = tokK(tu.tok) !== COLON;
      if (holds) {
        let holds2 = isFirst;
        if (holds2) {
          const x2 = tokK(tu.tok);
          holds2 = x2 === SEMI || x2 === RC;
        }
        holds = !holds2;
      }
      if (holds) {
        const lent = new Ref<u32>(name);
        const result = declarator(tu, s.ty, lent, mat);
        name = lent.value;
        mty = result;
        if (name === 0) return err(tu, "identifier expected");
      }
      let isBf: boolean = false;
      let w: u8 = 0;
      if (eat(tu, COLON)) {
        isBf = true;
        const bits: i64 = constInt(tu);
        if (
          !isInt(tu, mty) ||
          isIncomplete(tu, mty) ||
          !(bits >= i64(bitOf(name !== 0)) && bits <= tu.types[mty >>> 2].size * 8n) ||
          (kind(tu, mty) === KBOOL && bits > 1n)
        )
          return err(tu, "bad bit-field");
        w = int(bits & 255n);
      }
      attributes(tu, mat);
      if (mat.mode !== 0) mty = applyMode(tu, mty, mat);
      if (kind(tu, mty) === KVLA) {
        mty = withFixedLength(tu, mty);
        if (kind(tu, mty) === KVLA) return err(tu, "unsupported: variable length member");
      }
      const isAnonymous = (me: Tu): boolean =>
        (s.at.fl & A_WITHOUT_TAG) !== 0 || (optionsTagsCanBeMembers(me.g.options) && me.types[mty >>> 2].size >= 0n);
      if (name !== 0 || isBf || (isRecord(tu, mty) && isAnonymous(tu)))
        tu.memberStack.push(new TypesMember(name, mty, ((mat.align << 1) | (mat.fl & A_PACKED)) >>> 0, 0, w, isBf, 0));
      if (!eat(tu, LEX_COMMA)) break;
    }
    if (tokK(tu.tok) !== RC) expect(tu, SEMI);
  }
  if (tu.types[ty >>> 2].size >= 0n) return err(tu, "the tag has been defined within its own definition");
  const pack: u64 = u64(tu.pack);
  next(tu);
  attributes(tu, at);
  const first = tu.members.length;
  const o = tu.g.options;
  const asARule = o.msBitfields;
  const layout =
    (at.fl & A_MS_STRUCT) !== 0 || (asARule && (at.fl & A_GCC_STRUCT) === 0)
      ? layOutAsMicrosoft(tu, base, kind2 === KUNION, pack, at)
      : layOut(tu, base, kind2 === KUNION, pack, at);
  truncate(tu.memberStack, base);
  const size = layout.size;
  const n = tu.members.length - first;
  const end = first + n;
  for (let i = first; i < end; i++) {
    const m = tu.members[i];
    if (m.isBf && m.bfw !== 0) {
      placeBits(tu, i, size);
    } else if (m.name === 0 && !m.isBf) {
      const t = tu.types[m.ty >>> 2].copy();
      const end2 = t.first + t.nall;
      for (let j = t.first; j < end2; j++) {
        const inner = tu.members[j];
        if (inner.name !== 0) {
          tu.members.push(
            new TypesMember(inner.name, (inner.ty | (m.ty & 3)) >>> 0, inner.off + m.off, inner.bfo, inner.bfw, inner.isBf, inner.unit),
          );
          tu.memberNames.push(inner.name);
        }
      }
    }
  }
  const nall = tu.members.length - first;
  const end2 = first + n;
  const hasVolatile = anyFrom(first, end2, i => hasVolatileParts(tu, tu.members[i].ty));
  noteMembers(tu, first, nall);
  const to = first + n;
  const hasConst = anyFrom(first, to, i => {
    const it = tu.members[i];
    return hasConstantParts(tu, (it.ty & ~(bitOf(it.name === 0) * Q_CONST)) >>> 0);
  });
  const end3 = first + n;
  const hasPointers = anyFrom(first, end3, i => mayHoldAddress(tu, tu.members[i].ty));
  const t = tu.types[ty >>> 2];
  t.fl |= (bitOf(hasVolatile) * TF_HAS_VOLATILE) | (bitOf(hasConst) * TF_HAS_CONST) | (bitOf(hasPointers) * TF_HAS_POINTERS);
  t.size = wrapI64(size);
  t.align = int(layout.align & 0xffffffffn);
  t.alignOfMembers = int(minU64(layout.alignOfMembers, 16n));
  t.insistsOn = ctz64(layout.insistsOn);
  t.first = first;
  t.n = n;
  t.nall = nall;
  t.shape = bitOf((at.more & M_MAY_ALIAS) !== 0) * HIDES;
  if ((at.fl & A_TRANSPARENT) !== 0) t.fl |= TF_TRANSPARENT;
  checkMembers(tu, ty);
  if (tu.atomicButIncomplete.length !== 0) completeAtomicTypes(tu, ty);
  if (earlier !== 0 && !compatible(tu, ty, earlier)) return err(tu, "the tag has been defined differently");
  return earlier !== 0 ? earlier : ty;
}

/** Places the members that lie on the stack from `base` on. */
export function layOut(tu: Tu, base: u32, isUnion: boolean, pack: u64, at: Attr): Layout {
  let bit: u64 = 0n;
  let size: u64 = 0n;
  let align: u64 = 1n;
  const end = tu.memberStack.length;
  for (let i = base; i < end; i++) {
    let m: TypesMember = tu.memberStack[i];
    const t = tu.types[m.ty >>> 2].copy();
    const packed = ((m.off | at.fl) & A_PACKED) !== 0;
    const asked: u64 = u64(m.off >>> 1);
    let a: u64 = maxU64(packed ? 1n : u64(t.align), asked);
    if (pack !== 0n) a = minU64(a, pack);
    tu.g.misplacesVectors ||= t.align >= 16 && a < u64(t.align);
    const bytes: u64 = wrapU64(maxI64(t.size, 0n));
    if (isUnion) bit = 0n;
    if (!m.isBf) {
      requireInitializableType(tu, m.ty);
      bit = alignUp(bit, a * 8n);
      if (bit / 8n + bytes > 0xffffffffn) return err(tu, "type is too large");
      const next = ctz64(a) + 1;
      m = m.withOff(int((bit / 8n) & 0xffffffffn));
      m = m.withBfo(next);
      bit += bytes * 8n;
      align = maxU64(align, a);
    } else {
      const w: u64 = u64(m.bfw);
      if (asked !== 0n) bit = alignUp(bit, a * 8n);
      if (w === 0n || (!packed && pack === 0n && (bit % (u64(t.align) * 8n)) + w > bytes * 8n)) bit = alignUp(bit, u64(t.align) * 8n);
      if (m.name !== 0) {
        align = maxU64(align, a);
      } else if (tu.convention === Convention.Aapcs) {
        align = maxU64(align, w === 0n ? maxU64(asked, u64(t.align)) : a);
      }
      const unit: u64 = bytes * 8n;
      if (bytes > 8n) return err(tu, "unsupported: wide bit-field");
      m = m.withOff(int(((bit % unit) + w <= unit && !packed && pack === 0n ? (bit / unit) * bytes : bit / 8n) & 0xffffffffn));
      m = m.withBfo(int((bit - u64(m.off) * 8n) & 255n));
      bit += w;
    }
    size = maxU64(size, divCeilU64(bit, 8n));
    tu.members.push(m);
    tu.memberNames.push(m.name);
  }
  const alignOfMembers = align;
  align = maxU64(align, u64(at.align));
  return new Layout(alignUp(size, align), align, alignOfMembers, 1n);
}

/** Whatever `typedef` has made of it. */
export function naturalAlignment(tu: Tu, ty: u32): u64 {
  while (kind(tu, ty) === KARRAY) {
    ty = tu.types[ty >>> 2].base;
  }
  const t = tu.types[ty >>> 2];
  {
    arm: {
      switch (t.kind) {
        case KSTRUCT:
        case KUNION: {
          if ((t.fl & TF_ATOMIC) !== 0) return u64(t.align);
          break arm;
        }
        case KCOMPLEX: {
          break arm;
        }
        default: {
          return wrapU64(maxI64(t.size, 1n));
        }
      }
      unreachable();
    }
    return u64(tu.types[t.origin].align);
  }
}

export function layOutAsMicrosoft(tu: Tu, base: u32, isUnion: boolean, pack: u64, at: Attr): Layout {
  let most: u64;
  matched: {
    if ((at.fl & A_PACKED) !== 0) {
      most = 1n;
      break matched;
    }
    switch (pack) {
      case 1n:
      case 2n:
      case 3n:
      case 4n:
      case 5n:
      case 6n:
      case 7n:
      case 8n: {
        most = pack;
        break matched;
      }
    }
    most = 0xffffffffffffffffn;
  }
  let size: u64 = 0n;
  let align: u64 = 1n;
  let insistsOn: u64 = 1n;
  let unit: u64 = 0n;
  let left: u64 = 0n;
  const end = tu.memberStack.length;
  for (let i = base; i < end; i++) {
    let m: TypesMember = tu.memberStack[i];
    const t = tu.types[m.ty >>> 2].copy();
    const bytes: u64 = wrapU64(maxI64(t.size, 0n));
    const w: u64 = u64(m.bfw);
    const asked: u64 = maxU64(u64(m.off >>> 1), wrapU64(1n << u64(t.insistsOn)));
    const natural: u64 = (m.off & A_PACKED) === 0 ? minU64(naturalAlignment(tu, m.ty), most) : 1n;
    const a: u64 = maxU64(natural, asked);
    tu.g.misplacesVectors ||= t.align >= 16 && a < u64(t.align);
    const next: u64 = isUnion ? 0n : alignUp(size, a);
    let bit: u64 = next * 8n;
    if (!m.isBf) {
      requireInitializableType(tu, m.ty);
      const next2: u64 = maxU64(size, next + bytes);
      unit = 0n;
      size = next2;
      const next3: u64 = maxU64(insistsOn, asked);
      align = maxU64(align, a);
      insistsOn = next3;
    } else {
      if (bytes > 8n) return err(tu, "unsupported: wide bit-field");
      if (w !== 0n && !isUnion && unit === bytes && w <= left) {
        bit = size * 8n - left;
        left -= w;
      } else if (w !== 0n || unit !== 0n) {
        unit = w !== 0n ? bytes : 0n;
        left = bytes * 8n - w;
        if (isUnion) {
          size = maxU64(size, bytes);
        } else {
          const next2: u64 = maxU64(align, a);
          size = next + unit;
          align = next2;
        }
      }
    }
    if (size > 0xffffffffn) return err(tu, "type is too large");
    m = m.withOff(int((bit / 8n) & 0xffffffffn));
    m = m.withBfo(m.isBf ? int(bit % 8n) : ctz64(a) + 1);
    tu.members.push(m);
    tu.memberNames.push(m.name);
  }
  insistsOn = maxU64(insistsOn, u64(at.align));
  size = alignUp(alignUp(size, align), insistsOn);
  align = maxU64(align, insistsOn);
  return new Layout(size, align, align, insistsOn);
}
