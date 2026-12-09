// Made by tools/from-rust/cc.sh.
import { bitOf, i64, int, u64, wrapU64 } from "dough";
import { Ref } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { stripPrefixBytes } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import {
  ASSIGN,
  A_ALWAYS_INLINE,
  A_AUTO,
  A_AUTOTYPE,
  A_CONSTEXPR,
  A_CONSTRUCTOR,
  A_DESTRUCTOR,
  A_HIDDEN,
  A_HOT,
  A_INLINE,
  A_NOINLINE,
  A_NONE,
  A_NORETURN,
  A_THREAD,
  A_TRANSPARENT,
  A_TWICE,
  A_USED,
  A_WEAK,
  A_WEAKREF,
  B_READ,
  CONVENTION,
  DOES_NOT_FIT,
} from "./constants.ts";
import {
  FEATURES_OPAQUE,
  G_CONSTANT,
  G_DEFINED,
  G_HOLDS_ADDRESSES,
  G_INIT,
  G_LABELS,
  G_POINTED_TO,
  G_PROVISIONAL,
  G_WEAK,
  HIDES,
  IDENT,
  KARRAY,
  KFUNC,
  KUNION,
  KVLA,
  KVOID,
  K_ASM,
  K_ATTRIBUTE,
  K_EXTERN,
  K_REGISTER,
  K_STATIC,
  K_STATIC_ASSERT,
  K_TYPEDEF,
  LC,
  LEX_COMMA,
  LP,
} from "./constants-2.ts";
import {
  L_SETJMP,
  M_ALIKE,
  M_MAY_ALIAS,
  Q_CONST,
  Q_VOL,
  RC,
  RP,
  SEMI,
  SF_ALIKE,
  SF_ALWAYS_INLINE,
  SF_HIDDEN,
  SF_HOT,
  SF_INLINE_ONLY,
  SF_NOINLINE,
  SF_NORETURN,
  SF_SAW_EXTERN,
  SF_STATIC,
  SF_TWICE,
  SF_WEAK,
  STAR,
  SY_GLOBAL,
} from "./constants-3.ts";
import { SY_TLS, SY_TYPEDEF, TF_ATOMIC, TF_HAS_VOLATILE, TF_OLD, TF_TRANSPARENT, X_BITFIELD } from "./constants-4.ts";
import { Attr } from "./records.ts";
import { DeclSectionKind, Ex, ExKind } from "./records-2.ts";
import type { DeclSection } from "./records-2.ts";
import { Holds, InitializerKind } from "./records-4.ts";
import type { Initializer } from "./records-4.ts";
import { Provisional } from "./records-5.ts";
import { Spec, Sym } from "./records-6.ts";
import { Tu } from "./records-7.ts";
import { checkGlobal, checkTypedef, errAboutTrue, redefinition, unknownType } from "./checks.ts";
import { rounded } from "./half.ts";
import { identName, tokK } from "./lex.ts";
import { internStr, name } from "./lex-2.ts";
import { asmAtFileScope, unitStateNoteIfNaked } from "./asm-unit.ts";
import { beginToplevel, isOutsideOfCode } from "./stmt.ts";
import { functionDefinition, makeInlineDefinitionExternal } from "./stmt-3.ts";
import { addToSet, canJoin } from "./object-sets.ts";
import { uVecAddFor13, uVecAddSym } from "./util.ts";
import { symbolOfUnit } from "./object-assembled.ts";
import { onlyAnnouncesIntrinsic } from "./intrinsic.ts";
import { skipBraces } from "./init.ts";
import { constantsIn, hasFlexibleMember, staticInit } from "./init-2.ts";
import { noteFeatures, passFeaturesOn } from "./features.ts";
import { err } from "./pp.ts";
import { withConvention } from "./more.ts";
import { gaddr, memx } from "./expr.ts";
import { rv } from "./expr-2.ts";
import { cast } from "./expr-3.ts";
import { assignment } from "./expr-4.ts";
import { declareGlobalRegister } from "./asm-statement-3.ts";
import { alignedType, applyMode, attributes, calledAsDeclared, stringIdent } from "./decl.ts";
import { specifiers } from "./decl-2.ts";
import { declarator, declareGlobal, gsymOf, staticAssert } from "./decl-3.ts";
import { oldParameters } from "./decl-5.ts";
import { targetPrefixOfLabels } from "./target.ts";
import { arrayOf, atomicType, cloneType, isIncomplete, isRecord, kind, requireInitializableType } from "./types.ts";
import { linkGlobal } from "./link.ts";
import { alias, defines, linkPlace, noted, placeUnlessPlaced } from "./link-2.ts";
import { threadLocal } from "./builtin.ts";
import { declare, eat, expect, next } from "./unit.ts";

export function noteAlignment(tu: Tu, s: u32, align: u32): void {
  if (align !== 0) {
    const first = tu.depth === 0 ? tu.g.bodies.length : tu.f.body;
    const g = gsymOf(tu, s);
    tu.alignments.push([g, first, align]);
    return;
  }
}

export function alignmentAskedFor(tu: Tu, g: u32): u32 | null {
  let last: u32;
  if (tu.f.body === 0) {
    last = 0xffffffff;
  } else {
    const body = tu.f.body;
    last = body;
  }
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const item of tu.alignments) {
    if (!(item[0] === g && item[1] <= last)) continue;
    const item2 = item[2];
    if (top === null || (item2 < top ? -1 : bitOf(item2 > top)) >= 0) {
      best = item2;
      top = item2;
    }
  }
  return best;
}

export function symFlags(tu: Tu, id: u32, at: Attr, storage: u8): u16 {
  let fl: u16 = ((0 + Math.trunc(at.fl / A_HIDDEN)) & 15) * SF_HIDDEN;
  if (at.fl !== 0)
    fl |=
      ((at.fl & A_NORETURN) !== 0 ? SF_NORETURN : 0) |
      ((at.fl & A_TWICE) !== 0 ? SF_TWICE : 0) |
      ((at.fl & A_WEAK) !== 0 ? SF_WEAK : 0) |
      ((at.fl & A_WEAK) !== 0 && (at.more & M_ALIKE) !== 0 ? SF_ALIKE : 0) |
      ((at.fl & A_HOT) !== 0 ? SF_HOT : 0);
  if (tu.idents[id].special === L_SETJMP) fl |= SF_TWICE;
  if (tu.weakNames.includes(id)) fl |= SF_WEAK;
  if ((at.fl & A_INLINE) === 0 || storage === K_EXTERN) fl |= SF_SAW_EXTERN;
  return fl;
}

export function afterDeclarator(tu: Tu, ty: Ref<u32>, at: Attr): void {
  for (;;) {
    if (tokK(tu.tok) === K_ASM) {
      next(tu);
      expect(tu, LP);
      const label = stringIdent(tu);
      const prefix: Bytes = targetPrefixOfLabels(tu.g.options.target);
      const x: Bytes | null = stripPrefixBytes(name(tu, label), prefix);
      const name2: Buf | null = x !== null ? Buf.of(x) : null;
      at.asmName = name2 !== null ? internStr(tu, name2.bytes()) : label;
      expect(tu, RP);
    } else if (tokK(tu.tok) === K_ATTRIBUTE) {
      attributes(tu, at);
    } else {
      break;
    }
  }
  if (at.mode !== 0) ty.value = applyMode(tu, ty.value, at);
  if ((at.more & CONVENTION) !== 0) ty.value = withConvention(tu, ty.value, at);
  ty.value = (ty.value | (bitOf((at.fl & A_CONSTEXPR) !== 0) * Q_CONST)) >>> 0;
}

/** The value from which a declaration takes its type. */
export function valueWithType(tu: Tu, ty: Ref<u32>, isStatic: boolean): Ex | null {
  "use cold";
  let holds = tokK(tu.tok) !== ASSIGN;
  if (!holds) {
    const x2 = kind(tu, ty.value);
    holds = x2 === KARRAY || x2 === KVLA || x2 === KFUNC;
  }
  if (holds) return null;
  next(tu);
  tu.inStatic += bitOf(isStatic);
  const hasBraces = eat(tu, LC);
  const e2 = assignment(tu);
  const e = e2.k === ExKind.E_MEM && (e2.fl & X_BITFIELD) !== 0 ? cast(tu, e2, e2.ty) : rv(tu, e2);
  const e3 = rounded(tu, e);
  if (hasBraces) {
    eat(tu, LEX_COMMA);
    expect(tu, RC);
  }
  tu.inStatic -= bitOf(isStatic);
  const x2 = tu.types[ty.value >>> 2].fl & TF_ATOMIC;
  ty.value = ((ty.value & 3) | (x2 === 0 ? (e3.ty & 0xfffffffc) >>> 0 : atomicType(tu, (e3.ty & 0xfffffffc) >>> 0))) >>> 0;
  return e3;
}

export function beginInitializer(tu: Tu, read: Ex | null): Initializer {
  return read !== null
    ? { kind: InitializerKind.Read, value: read }
    : read === null && eat(tu, ASSIGN)
      ? { kind: InitializerKind.InText }
      : { kind: InitializerKind.Absent };
}

export function typedef(tu: Tu, name: u32, ty: u32, at: Attr): void {
  const isNews = checkTypedef(tu, name, ty);
  if (at.align !== 0) ty = alignedType(tu, ty, at.align);
  if ((at.more & M_MAY_ALIAS) !== 0) {
    ty = cloneType(tu, ty);
    tu.types[ty >>> 2].shape = HIDES;
  }
  if ((at.fl & A_TRANSPARENT) !== 0 && kind(tu, ty) === KUNION) tu.types[ty >>> 2].fl |= TF_TRANSPARENT;
  if (isNews) declare(tu, name, SY_TYPEDEF, ty, 0);
}

export function qualifiersOfElements(tu: Tu, ty: u32): u32 {
  let qualifiers: u32 = ty & 3;
  while (kind(tu, ty) === KARRAY) {
    ty = tu.types[ty >>> 2].base;
    qualifiers = (qualifiers | (ty & 3)) >>> 0;
  }
  return qualifiers;
}

export function hasVolatileParts(tu: Tu, ty: u32): boolean {
  while ((ty & Q_VOL) === 0 && kind(tu, ty) === KARRAY) {
    ty = tu.types[ty >>> 2].base;
  }
  return (ty & Q_VOL) !== 0 || (isRecord(tu, ty) && (tu.types[ty >>> 2].fl & TF_HAS_VOLATILE) !== 0);
}

/** Storage for an object that lives as long as the program. */
export function defineObject(tu: Tu, s: u32, at: Attr, initializer: Initializer): void {
  const firstUnused = tu.g.link.syms.length;
  const g = gsymOf(tu, s);
  const ty = tu.syms[s].ty;
  const t = tu.types[ty >>> 2].copy();
  if (t.kind === KVOID) {
    errAboutTrue(tu, "incomplete type", ty);
    return;
  }
  const declared = Math.max(Math.max(t.align, at.align), tu.g.link.syms[g].align);
  let found: [u32, DeclSection] | null = null;
  for (let i = tu.sectionsDeclared.length - 1; i >= 0; i--) {
    const item = tu.sectionsDeclared[i];
    if (item[0] === g) {
      found = item;
      break;
    }
  }
  const x: DeclSection | null = at.section;
  const section: DeclSection | null = x !== null ? x : found !== null ? found[1] : null;
  const hasValue = initializer.kind !== InitializerKind.Absent && tu.initDepth === 0;
  const x2: DeclSection | null = section !== null ? section : hasValue ? tu.section : null;
  let set: u16 | null;
  done: {
    if (x2 !== null && x2.kind === DeclSectionKind.OfSet) {
      const set2 = x2.value;
      if (tu.syms[s].kind !== SY_TLS) {
        set = set2;
        break done;
      }
    }
    set = null;
  }
  const isInSet = set !== null;
  let x3: u16 | null;
  if (set !== null) {
    const it = set;
    x3 = canJoin(tu.g.link, g, it, t.size, declared) ? set : null;
  } else {
    x3 = null;
  }
  const isLargeArray = t.kind === KARRAY && (t.size >= 16n || t.size < 0n);
  const align = Math.max(declared, isLargeArray && !isInSet ? 16 : 1);
  let constants: Holds | null;
  if (x3 !== null) {
    constants = Holds.PartOfSet;
  } else {
    const x4: Holds | null = constantsIn(tu, ty);
    constants = x4 !== null && section === null ? x4 : null;
  }
  if (initializer.kind !== InitializerKind.Absent) {
    const l = tu.g.link;
    const x4: DeclSection = section !== null ? section : tu.section;
    switch (x4.kind) {
      case DeclSectionKind.Other:
      case DeclSectionKind.OfSet: {
        break;
      }
      case DeclSectionKind.OfConstructors: {
        const priority = x4.value;
        l.ctors.push([priority, g]);
        break;
      }
      case DeclSectionKind.OfDestructors: {
        const priority = x4.value;
        l.dtors.push([priority, g]);
        break;
      }
      case DeclSectionKind.OfCallbacksForThreads: {
        const order = x4.value;
        l.callbacksForThreads.push([order, g]);
        break;
      }
    }
    if ((tu.g.link.syms[g].fl & G_INIT) !== 0) {
      redefinition(tu, tu.syms[s].ident);
      return;
    }
    const noted2: [u32, u32, u32] = noted(tu.g.link);
    let read: Ex | null;
    if (initializer.kind === InitializerKind.Read) {
      const e = initializer.value;
      read = e;
    } else {
      read = null;
    }
    const holds = constants ?? Holds.Variables;
    const ty2 = staticInit(tu, g, ty, align, holds, read);
    tu.syms[s].ty = ty2;
    let holds2 = g === firstUnused && !isInSet && qualifiersOfElements(tu, ty2) === Q_CONST;
    if (holds2) {
      const pair: [u32, u32, u32] = noted(tu.g.link);
      holds2 = noted2[0] === pair[0] && noted2[1] === pair[1] && noted2[2] === pair[2];
    }
    const isConstant = holds2;
    tu.g.link.syms[g].fl = (tu.g.link.syms[g].fl | (G_INIT | (isConstant ? G_CONSTANT : 0))) >>> 0;
    const pair: [u32, u32, u32] = noted(tu.g.link);
    if (!(noted2[0] === pair[0] && noted2[1] === pair[1] && noted2[2] === pair[2])) {
      tu.g.link.syms[g].fl = (tu.g.link.syms[g].fl | G_HOLDS_ADDRESSES) >>> 0;
    }
  } else if (isIncomplete(tu, ty) || (tu.depth === 0 && hasFlexibleMember(tu, ty))) {
    if (tu.depth !== 0) {
      errAboutTrue(tu, "incomplete type", ty);
      return;
    }
    tu.tentative.push(s);
  } else if (tu.g.options.common && (tu.syms[s].fl & SF_STATIC) === 0 && !isInSet) {
    tu.g.link.common.push([g, wrapU64(t.size), align]);
  } else {
    const x5: u64 = wrapU64(t.size);
    const x6: u64 = u64(align);
    const x7 = tu.initDepth;
    let x4: Holds;
    if (x3 !== null) {
      x4 = Holds.PartOfSet;
    } else if (tu.depth !== 0) {
      x4 = Holds.Zeros;
    } else {
      done8: {
        if (constants !== null) {
          const constants2 = constants;
          if (t.size < 0x1000n) {
            x4 = constants2;
            break done8;
          }
        }
        x4 = Holds.ZerosSoFar;
      }
    }
    if (!placeUnlessPlaced(tu.g.link, g, x5, x6, x7, x4) && (tu.g.link.syms[g].fl & G_INIT) === 0) return err(tu, DOES_NOT_FIT);
  }
  const l = tu.g.link;
  if (x3 !== null && defines(l, g)) {
    const set2 = x3;
    addToSet(l, set2, int((l.syms[g].addr - l.base) & 0xffffffffn), l.syms[g].size, align);
  }
  const s2 = l.syms[g];
  s2.align = declared;
  if ((at.fl & A_USED) !== 0 || section !== null || isInSet) s2.fl = (s2.fl | G_POINTED_TO) >>> 0;
}

export function weaken(tu: Tu, name: u32): void {
  tu.weakNames.push(name);
  const s = tu.idents[name].sym;
  if (tu.syms[s].kind === SY_GLOBAL) {
    weakenSymbol(tu, s);
    return;
  }
}

export function weakenSymbol(tu: Tu, s: u32): void {
  tu.syms[s].fl |= SF_WEAK;
  const g = tu.syms[s].v;
  const l = tu.g.link;
  if (g !== 0 && !defines(l, g)) {
    l.syms[g].fl = (l.syms[g].fl | G_WEAK) >>> 0;
    return;
  }
}

export function defineWeakAliases(tu: Tu): void {
  const old = tu.weakAliases;
  tu.weakAliases = [];
  for (const item of old) {
    const name = item[0];
    const other = item[1];
    const sym = tu.idents[other].sym;
    if (tu.syms[sym].kind === SY_GLOBAL) {
      const standIn = gsymOf(tu, sym);
      const tu2 = tu.index;
      const isFn = kind(tu, tu.syms[sym].ty) === KFUNC;
      const name2: Bytes = identName(tu.idents[name], tu.longNames.bytes());
      const of = linkGlobal(tu.g.link, name2, isFn);
      tu.g.link.provisional.push(new Provisional(of, standIn, tu2, sym));
    }
  }
}

/** What is defined in place of a weak symbol. */
export function standInIfWeak(tu: Tu, s: u32): u32 {
  const d = tu.syms[s].copy();
  if ((d.fl & (SF_WEAK | SF_STATIC)) !== SF_WEAK) return s;
  const of = gsymOf(tu, s);
  const tu2 = tu.index;
  const l = tu.g.link;
  if ((l.syms[of].fl & G_PROVISIONAL) !== 0) {
    let found: Provisional | null = null;
    for (let i = l.provisional.length - 1; i >= 0; i--) {
      const item = l.provisional[i];
      if (item.of === of && item.tu === tu2) {
        found = item;
        break;
      }
    }
    if (found !== null) {
      tu.syms[found.sym].ty = d.ty;
      return found.sym;
    }
  }
  l.syms[of].fl = (l.syms[of].fl | G_PROVISIONAL) >>> 0;
  const isOpaque = (d.fl & SF_ALIKE) === 0;
  const fl = (d.fl & (~SF_WEAK & 0xffff)) | SF_STATIC | (bitOf(isOpaque) * SF_NOINLINE);
  const sym = uVecAddSym(tu.syms, new Sym(d.ident, d.prev, d.ty, 0, d.val, d.kind, fl, d.depth, d.body));
  const standIn = gsymOf(tu, sym);
  tu.g.link.syms[standIn].align = tu.g.link.syms[of].align;
  if (kind(tu, d.ty) === KFUNC) passFeaturesOn(tu, s, sym, isOpaque ? FEATURES_OPAQUE : new Wide(0n, 0n));
  tu.g.link.provisional.push(new Provisional(of, standIn, tu2, sym));
  return sym;
}

/** However often a function is read, it has the same objects, but for those that lead to its labels. */
export function staticLocal(tu: Tu, s: u32, at: Attr, initializer: Initializer): void {
  const body = tu.f.body;
  if (body !== 0 && (tu.g.bodies[body].state & B_READ) !== 0) {
    const x = tu.g.statics[tu.f.nextStatic];
    const known = x[0];
    const len = x[1];
    const next2 = x[2];
    tu.f.nextStatic = next2;
    if (known === 0) {
      defineObject(tu, s, at, initializer);
      tu.g.link.syms[tu.syms[s].v].fl = (tu.g.link.syms[tu.syms[s].v].fl | G_LABELS) >>> 0;
      return;
    }
    tu.syms[s].v = known;
    const t = tu.types[tu.syms[s].ty >>> 2].copy();
    if (t.size < 0n) {
      const next3 = (arrayOf(tu, t.base, i64(len)) | (tu.syms[s].ty & 3)) >>> 0;
      tu.syms[s].ty = next3;
    }
    if (tokK(tu.tok) === LC) {
      skipBraces(tu);
      return;
    }
    let depth: i32 = 0;
    while (depth !== 0 || (tokK(tu.tok) !== LEX_COMMA && tokK(tu.tok) !== SEMI)) {
      const x3 = tokK(tu.tok);
      const x4 = tokK(tu.tok);
      depth += bitOf(x3 === LC || x3 === LP) - bitOf(x4 === RC || x4 === RP);
      next(tu);
    }
    return;
  }
  const before = tu.g.link.labels.length;
  const before2 = tu.f.pointersToTables;
  defineObject(tu, s, at, initializer);
  const leadsToLabels = !(before === tu.g.link.labels.length && before2 === tu.f.pointersToTables);
  if (leadsToLabels) tu.g.link.syms[tu.syms[s].v].fl = (tu.g.link.syms[tu.syms[s].v].fl | G_LABELS) >>> 0;
  if (body !== 0) {
    const e = uVecAddFor13(tu.g.statics, [leadsToLabels ? 0 : tu.syms[s].v, int(tu.types[tu.syms[s].ty >>> 2].len & 0xffffffffn), 0]);
    if (tu.f.nextStatic === 0) {
      tu.g.bodies[body].statics = e;
    } else {
      const at6 = tu.f.nextStatic;
      tu.g.statics[at6] = [tu.g.statics[at6][0], tu.g.statics[at6][1], e];
    }
    tu.f.nextStatic = e;
  }
}

export function declareStatic(tu: Tu, name: u32, ty: u32, at: Attr): u32 {
  const kind = (at.fl & A_THREAD) !== 0 ? SY_TLS : SY_GLOBAL;
  const sym = declare(tu, name, kind, ty, 0);
  tu.syms[sym].fl = SF_STATIC;
  return sym;
}

export function staticLiteral(tu: Tu, s: Spec): Ex {
  "use cold";
  const sym = declareStatic(tu, 0, s.ty, s.at);
  if (isOutsideOfCode(tu)) {
    defineObject(tu, sym, s.at, { kind: InitializerKind.InText });
  } else {
    staticLocal(tu, sym, s.at, { kind: InitializerKind.InText });
  }
  const it = tu.syms[sym].copy();
  let x: Ex;
  if (it.kind === SY_TLS) {
    x = threadLocal(tu, sym);
  } else {
    const it2 = tu.syms[sym].copy();
    x = memx(gaddr(tu, it2.v, 0n), it2.ty);
  }
  return x;
}

export function finishTentative(tu: Tu): void {
  const end = tu.tentative.length;
  for (let i = 0; i < end; i++) {
    const s = tu.tentative[i];
    const g = tu.syms[s].v;
    const t = tu.types[tu.syms[s].ty >>> 2].copy();
    if ((tu.g.link.syms[g].fl & G_DEFINED) === 0) {
      requireInitializableType(tu, tu.syms[s].ty);
      const size: i64 = t.size >= 0n ? t.size : tu.types[t.base >>> 2].size;
      const l = tu.g.link;
      const align = Math.max(Math.max(t.align, l.syms[g].align), 16);
      if (tu.g.options.common && (tu.syms[s].fl & SF_STATIC) === 0) {
        l.common.push([g, wrapU64(size), align]);
      } else {
        linkPlace(l, g, wrapU64(size), u64(align), 0, Holds.ZerosSoFar);
      }
    }
  }
  tu.tentative.length = 0;
}

export function externalDeclaration(tu: Tu): void {
  const x = tokK(tu.tok);
  switch (x) {
    case SEMI: {
      next(tu);
      return;
    }
    case K_STATIC_ASSERT: {
      staticAssert(tu);
      return;
    }
    case K_ASM: {
      asmAtFileScope(tu);
      return;
    }
  }
  beginToplevel(tu);
  const s = specifiers(tu);
  if (eat(tu, SEMI)) return;
  if (tokK(tu.tok) === K_STATIC_ASSERT) {
    staticAssert(tu);
    return;
  }
  for (;;) {
    let name: u32 = 0;
    const at = s.at.copy();
    const first = tu.tok;
    const lent = new Ref<u32>(name);
    const result = declarator(tu, s.ty, lent, at);
    name = lent.value;
    let ty: u32 = result;
    if (name === 0) return err(tu, "identifier expected");
    let holds = (s.at.fl & A_NONE) !== 0;
    if (holds) {
      const x3 = tokK(tu.tok);
      holds = x3 === IDENT || x3 === STAR;
    }
    if (holds && tokK(first) === IDENT && ty === s.ty) {
      unknownType(tu, first);
      return;
    }
    if ((s.at.fl & (A_AUTO | A_AUTOTYPE)) >>> 0 === A_AUTO) return err(tu, "auto is for the variables of a function");
    const lent2 = new Ref<u32>(ty);
    afterDeclarator(tu, lent2, at);
    ty = lent2.value;
    let read: Ex | null = null;
    if ((at.fl & A_AUTOTYPE) !== 0) {
      const lent3 = new Ref<u32>(ty);
      const result2 = valueWithType(tu, lent3, true);
      ty = lent3.value;
      read = result2;
    }
    if (s.storage === K_TYPEDEF) {
      typedef(tu, name, ty, at);
    } else if (s.storage === K_REGISTER) {
      declareGlobalRegister(tu, name, ty, at.asmName);
    } else if ((at.fl & A_WEAKREF) !== 0 && at.alias !== 0) {
      const sym = declareGlobal(tu, name, ty, K_EXTERN, SF_WEAK);
      tu.syms[sym].val = i64(at.alias);
    } else if (!onlyAnnouncesIntrinsic(tu, name)) {
      const fl = symFlags(tu, name, at, s.storage);
      const isFn = kind(tu, ty) === KFUNC;
      if (isFn && (tu.types[ty >>> 2].fl & TF_OLD) !== 0 && tu.types[ty >>> 2].nall !== 0) {
        oldParameters(tu, ty);
        tu.types[ty >>> 2].nall *= bitOf(tokK(tu.tok) === LC);
      }
      if (isFn && (at.fl & A_THREAD) !== 0) return err(tu, "a function cannot be thread-local");
      if (isFn) ty = calledAsDeclared(tu, name, ty);
      checkGlobal(tu, name, ty, s.storage, at);
      if ((at.fl & A_INLINE) !== 0 && s.storage !== K_STATIC) tu.declaredInline.push(name);
      const sym = declareGlobal(tu, name, ty, s.storage, fl);
      if (at.asmName !== 0 && tu.syms[sym].v === 0) {
        tu.syms[sym].val = i64(at.asmName);
        if (s.storage === K_STATIC) {
          const g = gsymOf(tu, sym);
          const l = tu.g.link;
          const name2: Bytes = identName(tu.idents[at.asmName], tu.longNames.bytes());
          const label = symbolOfUnit(l, name2, tu.index);
          l.syms[label].alias = g;
          l.syms[g].fl = (l.syms[g].fl | G_POINTED_TO) >>> 0;
        }
      }
      unitStateNoteIfNaked(tu.asm, sym, at);
      if (isFn) noteFeatures(tu, sym, at.target);
      if ((at.fl & A_THREAD) !== 0) tu.syms[sym].kind = SY_TLS;
      if (at.alias !== 0) {
        const g = gsymOf(tu, sym);
        const target = tu.idents[at.alias].sym;
        const x3 = tu.syms[target].kind;
        const to =
          x3 === SY_GLOBAL || x3 === SY_TLS
            ? gsymOf(tu, target)
            : linkGlobal(tu.g.link, identName(tu.idents[at.alias], tu.longNames.bytes()), isFn);
        const standIn = standInIfWeak(tu, sym);
        if (isFn && (tu.syms[standIn].fl & SF_STATIC) === 0) tu.g.exported.push([g, tu.index, ty]);
        alias(tu.g.link, tu.syms[standIn].v, to);
      } else if (isFn) {
        if (at.align !== 0) {
          const g = gsymOf(tu, sym);
          tu.g.link.syms[g].align = at.align;
          noteAlignment(tu, sym, at.align);
        }
        if ((at.fl & (A_CONSTRUCTOR | A_DESTRUCTOR)) !== 0) {
          const g = gsymOf(tu, sym);
          const l = tu.g.link;
          const all: [u32, Gc<[u16, u32][]>][] = [
            [A_CONSTRUCTOR, l.ctors],
            [A_DESTRUCTOR, l.dtors],
          ];
          for (const item of all) {
            const kind2 = item[0];
            const noted = item[1];
            if ((at.fl & kind2) !== 0 && !noted.some(x2 => x2[1] === g)) {
              const x2: u16 | null = at.priority;
              noted.push([x2 !== null ? x2 : 0xffff, g]);
            }
          }
        }
        tu.g.hasAlwaysInline ||= (at.fl & A_ALWAYS_INLINE) !== 0;
        tu.syms[sym].fl |= ((at.fl & A_ALWAYS_INLINE) !== 0 ? SF_ALWAYS_INLINE : 0) | ((at.fl & A_NOINLINE) !== 0 ? SF_NOINLINE : 0);
        if (tokK(tu.tok) === LC) {
          const sym2 = standInIfWeak(tu, sym);
          functionDefinition(tu, sym2, ty, s.storage, at);
          return;
        }
        if ((tu.syms[sym].fl & SF_INLINE_ONLY) !== 0 && (fl & SF_SAW_EXTERN) !== 0) {
          makeInlineDefinitionExternal(tu, sym);
        }
      } else {
        const initializer: Initializer = beginInitializer(tu, read);
        if (s.storage !== K_EXTERN || initializer.kind !== InitializerKind.Absent) {
          const standIn = standInIfWeak(tu, sym);
          defineObject(tu, standIn, at, initializer);
          tu.syms[sym].ty = tu.syms[standIn].ty;
        } else if (at.align !== 0) {
          const g = gsymOf(tu, sym);
          const it = tu.g.link.syms[g];
          it.align = Math.max(it.align, at.align);
        }
        const section = at.section;
        if (section !== null && s.storage === K_EXTERN) {
          const g = gsymOf(tu, sym);
          tu.sectionsDeclared.push([g, section]);
        }
        noteAlignment(tu, sym, at.align);
      }
    }
    if (!eat(tu, LEX_COMMA)) {
      expect(tu, SEMI);
      return;
    }
  }
}
