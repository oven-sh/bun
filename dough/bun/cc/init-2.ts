// Made by tools/from-rust/cc.sh.
import { bitOf, i64, int, u64, wrapU64 } from "dough";
import { NOTHING } from "../rust/bytes.ts";
import { maxI64 } from "../rust/integers.ts";
import { AGG, A_THREAD, DOES_NOT_FIT } from "./constants.ts";
import {
  F_VOL,
  G_CONSTANT,
  G_DEFINED,
  G_HOLDS_ADDRESSES,
  I32,
  INITIALIZES,
  KARRAY,
  KPTR,
  KSTRUCT,
  KVECTOR,
  KVLA,
  K_STATIC,
  LADDR,
  LC,
} from "./constants-2.ts";
import { Q_CONST, RC, STORE } from "./constants-3.ts";
import { S_EVAL, S_NOP, TF_HAS_POINTERS, T_INT, X_TEMP } from "./constants-4.ts";
import { Dest, Ex, ExKind } from "./records-2.ts";
import { Holds } from "./records-4.ts";
import { Spec, Stmt } from "./records-6.ts";
import { Tu } from "./records-7.ts";
import { MT_SIZE } from "./tables.ts";
import { NO_MEMBER } from "./tables-2.ts";
import { tokK } from "./lex.ts";
import { isOutsideOfCode, mark, namedVar, rewind, stmt } from "./stmt.ts";
import { nodeImm } from "./ir.ts";
import { vectorInBraces } from "./vector.ts";
import { endBracesOfScalar, initStore, initializer, writeStatic } from "./init.ts";
import { err } from "./pp.ts";
import { ofType } from "./more.ts";
import { gaddr, iconst, isConst, laddr, memx, rvx } from "./expr.ts";
import { tuCopy, zero } from "./expr-2.ts";
import { discard } from "./expr-3.ts";
import { assign, assignment } from "./expr-4.ts";
import { takeFromFrame } from "./decl-3.ts";
import { qualifiersOfElements, staticLiteral } from "./decl-4.ts";
import { arrayOf, isRecord, kind, requireInitializableType, withFixedLength } from "./types.ts";
import { back, local, newNotes, notesDefault, roomAt } from "./link.ts";
import { extend, fetchFromAside, linkPlace, literalSpace, noted, placeAside, placeUnlessPlaced, takeNoRoomForZeros } from "./link-2.ts";
import { checkLinking } from "./link-3.ts";
import { eat, next } from "./unit.ts";

export function hasFlexibleMember(tu: Tu, ty: u32): boolean {
  const t = tu.types[ty >>> 2];
  return t.kind === KSTRUCT && t.n !== 0 && tu.types[tu.members[t.first + t.n - 1].ty >>> 2].size < 0n;
}

export function mayHoldAddress(tu: Tu, ty: u32): boolean {
  while (kind(tu, ty) === KARRAY) {
    ty = tu.types[ty >>> 2].base;
  }
  return kind(tu, ty) === KPTR || (isRecord(tu, ty) && (tu.types[ty >>> 2].fl & TF_HAS_POINTERS) !== 0);
}

export function constantsIn(tu: Tu, ty: u32): Holds | null {
  if (qualifiersOfElements(tu, ty) !== Q_CONST) return null;
  const x2 = mayHoldAddress(tu, ty);
  return x2 ? Holds.ConstantAddresses : Holds.Constants;
}

/** Returns the type, which is complete by now. */
export function staticInit(tu: Tu, g: u32, ty: u32, align: u32, holds: Holds, read: Ex | null): u32 {
  requireInitializableType(tu, ty);
  const t = tu.types[ty >>> 2].copy();
  const open = t.size < 0n || hasFlexibleMember(tu, ty);
  const l = tu.g.link;
  const depth = tu.initDepth;
  const isNew = (l.syms[g].fl & G_DEFINED) === 0;
  if (open && isNew && depth !== 0) {
    placeAside(l, g);
  } else if (open && isNew) {
    linkPlace(l, g, 0n, u64(align), depth, holds);
  } else if (open || !placeUnlessPlaced(l, g, wrapU64(t.size), u64(align), depth, holds)) {
    return err(tu, DOES_NOT_FIT);
  }
  checkLinking(tu);
  const l2 = tu.g.link;
  const at = int((l2.syms[g].addr - l2.base) & 0xffffffffn);
  const noted2: [u32, u32, u32] = noted(l2);
  back(l2, at, l2.syms[g].size);
  const d = new Dest(at, 0, 0n, t.size, roomAt(l2, l2.syms[g].addr), 0n, false, 0, newNotes([at, 0xffffffff], noted2));
  const mark2 = mark(tu);
  tu.initDepth += bitOf(open);
  tu.inStatic++;
  const len: i64 = read !== null ? initStore(tu, d, ty, 0n, NO_MEMBER, read) : initializer(tu, d, ty, 0n, NO_MEMBER);
  tu.inStatic--;
  tu.initDepth -= bitOf(open);
  rewind(tu, mark2);
  if (open && depth !== 0) {
    fetchFromAside(tu.g.link, g, int(d.end & 0xffffffffn), u64(align), d.notes);
    checkLinking(tu);
  } else if (open) {
    extend(tu.g.link, g, wrapU64(d.end));
  }
  if (isNew) takeNoRoomForZeros(tu.g.link, g, u64(align), noted2);
  return t.size < 0n ? (arrayOf(tu, t.base, len) | (ty & 3)) >>> 0 : ty;
}

export function localInit(tu: Tu, l: Ex): u32 {
  const t = tu.types[l.ty >>> 2].copy();
  if (l.k === ExKind.E_VAR && t.kind === KVECTOR) {
    next(tu);
    const e = vectorInBraces(tu, l.ty);
    const s = assign(tu, l, e);
    discard(tu, s);
    return l.ty;
  }
  if (l.k === ExKind.E_VAR) {
    let depth: i32 = 0;
    while (eat(tu, LC)) {
      depth++;
    }
    const e = tokK(tu.tok) === RC ? rvx(iconst(tu, I32, 0n), T_INT) : assignment(tu);
    const s = assign(tu, l, e);
    discard(tu, s);
    const end = depth;
    for (let i = 0; i < end; i++) {
      endBracesOfScalar(tu);
    }
    return l.ty;
  }
  const slot = stmt(tu, S_NOP, 0, 0, 0);
  const d = new Dest(0, l.n, 0n, t.size, 0x40000000n, 0n, false, 0, notesDefault());
  const len: i64 = initializer(tu, d, l.ty, 0n, NO_MEMBER);
  let ty: u32 = l.ty;
  const base = tu.ir.nodes[l.n];
  if (t.size < 0n) {
    ty = (arrayOf(tu, t.base, len) | (l.ty & 3)) >>> 0;
    tu.ir.vars[base.a].size = int(d.end & 0xffffffffn);
  } else if (d.end > t.size) {
    return err(tu, "only a static object has room for its flexible array member");
  }
  const size = d.end;
  if (size === 0n || (d.covered === size && d.constants <= 12 && !d.revisits)) return ty;
  const many = d.constants > 12 && !d.revisits && base.op === LADDR;
  let template: u32 = 0;
  if (many) template = literalSpace(tu.g.link, wrapU64(size), 16n);
  if (!d.revisits && base.op === LADDR) {
    const from = slot + 1;
    const end = tu.ir.stmts.length;
    for (let i = from; i < end; i++) {
      const s = tu.ir.stmts[i];
      if (!(s.op === S_EVAL && s.x === INITIALIZES)) continue;
      const n = tu.ir.nodes[s.a];
      if (n.op !== STORE || (n.fl & F_VOL) !== 0 || !isConst(tu, n.b)) continue;
      const a = tu.ir.nodes[n.a];
      if (a.op === LADDR && a.a === base.a && (many || nodeImm(tu.ir.nodes[n.b]) === 0n)) {
        if (many) writeStatic(tu, template + a.b - base.b, n.x, n.b);
        tu.ir.stmts[i] = tu.ir.stmts[i].withOp(S_NOP);
      }
    }
  }
  let n: u32;
  if (many) {
    const from = gaddr(tu, 0, i64(template));
    n = tuCopy(tu, l.n, from, size);
  } else {
    n = zero(tu, l.n, size);
  }
  tu.ir.stmts[slot] = new Stmt(S_EVAL, 0, tu.f.weight & 0xffff, n, 0, 0);
  return ty;
}

export function compoundLiteral(tu: Tu, s: Spec): Ex {
  const ty = s.ty;
  const t = tu.types[s.ty >>> 2].copy();
  if (t.kind === KVLA) {
    const fixed = withFixedLength(tu, ty);
    if (fixed !== ty) return compoundLiteral(tu, new Spec(fixed, s.storage, s.at.copy()));
    return err(tu, "an array of variable length has no literal");
  }
  if ((s.at.fl & A_THREAD) !== 0 || (s.storage === K_STATIC && !isOutsideOfCode(tu))) return staticLiteral(tu, s);
  if (isOutsideOfCode(tu)) {
    const g = local(tu.g.link, NOTHING, false);
    const noted2: [u32, u32, u32] = noted(tu.g.link);
    const holds = constantsIn(tu, ty) ?? Holds.Variables;
    const ty2 = staticInit(tu, g, ty, Math.max(t.align, s.at.align), holds, null);
    const isConstant = t.mt !== AGG || t.kind === KVECTOR || (ty2 & Q_CONST) !== 0;
    const pair: [u32, u32, u32] = noted(tu.g.link);
    if (!(noted2[0] === pair[0] && noted2[1] === pair[1] && noted2[2] === pair[2])) {
      tu.g.link.syms[g].fl = (tu.g.link.syms[g].fl | G_HOLDS_ADDRESSES) >>> 0;
    } else if (isConstant) {
      tu.g.link.syms[g].fl = (tu.g.link.syms[g].fl | G_CONSTANT) >>> 0;
    }
    tu.lastLiteral = [g, noted2];
    return memx(gaddr(tu, g, 0n), ty2);
  }
  if (t.kind === KVECTOR && t.mt < AGG) {
    next(tu);
    const value = vectorInBraces(tu, ty);
    return new Ex(value.n, value.ty, value.aux, value.path, value.k, X_TEMP, value.bfo, value.bfw);
  }
  requireInitializableType(tu, ty);
  takeFromFrame(tu, t.size);
  const v = blockVar(tu, AGG, int(maxI64(t.size, 0n) & 0xffffffffn), Math.max(t.align, s.at.align));
  ofType(tu, v, ty);
  const l = memx(laddr(tu, v, 0), ty);
  const ty2 = localInit(tu, l);
  return new Ex(l.n, ty2, l.aux, l.path, l.k, l.fl, l.bfo, l.bfw);
}

/** A variable that outlives the expression that makes it. */
export function blockVar(tu: Tu, mt: u8, size: u32, align: u32): u32 {
  const v = namedVar(tu, mt, size, align);
  if (tu.f.exprScope !== 0) tu.ir.vars[v].scope = tu.ir.scopes[tu.f.exprScope].parent;
  return v;
}

export function bytesOfUnit(unit: u8): usize {
  if (unit < 16) return MT_SIZE[unit];
  return unit - 16;
}
