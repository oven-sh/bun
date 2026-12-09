// Made by tools/from-rust/cc.sh.
import { bitOf, bitsOf, bitsOf32, i64, int, load64, rawOf, u64, wrapU64 } from "dough";
import { truncate } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { bytesOf16, bytesOf32, bytesOf64, oneByte, zeros } from "../rust/buf.ts";
import { maxI64, minI64, saturatingAddI64, saturatingMulI64, saturatingSubI64, usizeOf } from "../rust/integers.ts";
import { AGG, ASSIGN, BITCAST, BYTES_OF_PROGRAM, COLON, CONST, C_NE, DOT } from "./constants.ts";
import {
  ELLIPSIS,
  EXT,
  F32,
  F64,
  F80,
  FCONST,
  FN_ONE_CODE,
  GADDR,
  G_CONSTANT,
  G_LABELS,
  I16,
  I32,
  I64,
  I8,
  IDENT,
  INITIALIZES,
  KARRAY,
  KBOOL,
  KCOMPLEX,
  KHALF,
  KUNION,
  KVECTOR,
  LABELADDR,
  LB,
  LC,
  LEX_COMMA,
  LITERALS,
  LOAD,
} from "./constants-2.ts";
import { MOST_IN_A_ROW, Q_CONST, RB, RC, SEXT, SUB } from "./constants-3.ts";
import { S_BRT, TRUNC, T_INT, U16, U8, V128, X_MADE_HERE, X_STRING, ZEXT } from "./constants-4.ts";
import { Dest, Ex, ExKind } from "./records-2.ts";
import { Format } from "./records-3.ts";
import { Level, LongDouble, Node } from "./records-4.ts";
import { Tu, TypesMember } from "./records-7.ts";
import { MT_SIZE } from "./tables.ts";
import { AREAS, NO_MEMBER } from "./tables-2.ts";
import { tokK, tokV } from "./lex.ts";
import { headOfLoopInExpression, label, mark, rewind, stmt, temp, tuEval } from "./stmt.ts";
import { uVecAddLevel } from "./util.ts";
import { nodeImm } from "./ir.ts";
import { vectorInBraces } from "./vector.ts";
import { tuBytesOfConstant } from "./vector-2.ts";
import { longDoubleFromBytes, longDoubleFromF64, longDoubleToBytes } from "./float.ts";
import { bytesOfUnit } from "./init-2.ts";
import { complexInBraces } from "./complex.ts";
import { err } from "./pp.ts";
import { addOff, escapes, exprMemberAt, fval, iconst, isConst, rvx, setVar, varNode } from "./expr.ts";
import { bin, cmp, rv, tuCopy, zero } from "./expr-2.ts";
import { cast, conv, discard } from "./expr-3.ts";
import { assign, assignment } from "./expr-4.ts";
import { constInt } from "./expr-6.ts";
import { targetLongDouble } from "./target.ts";
import { compatible, holdTheSame, isInt, isPair, isRecord, isVector, isWide, kind } from "./types.ts";
import { linkCopy, linkRead, linkWrite, newNotes, readArray16 } from "./link.ts";
import { dropString, linkAddress, linkClear, linkLiteral, linkPointer, noteEnd, noted, replicate } from "./link-2.ts";
import { checkDepth, eat, expect, next, peek } from "./unit.ts";

export function literal(tu: Tu, bytes: Bytes, align: u64): u32 {
  return linkLiteral(tu.g.link, bytes, align);
}

/** The symbol and the offset that a node stands for. */
export function staticValue(tu: Tu, n: u32): [u32, i64] | null {
  const d = tu.ir.nodes[n];
  switch (d.op) {
    case CONST: {
      return [0xffffffff, nodeImm(d)];
    }
    case GADDR: {
      return [d.a, nodeImm(d)];
    }
    case TRUNC:
    case SEXT:
    case ZEXT: {
      return staticValue(tu, d.a);
    }
    default: {
      return null;
    }
  }
}

export function writePointer(tu: Tu, p: u32, g: u32, offset: i64): void {
  if ((tu.g.link.syms[g].fl & G_LABELS) !== 0) {
    tu.f.flags = (tu.f.flags | FN_ONE_CODE) >>> 0;
    tu.f.pointersToTables++;
  }
  linkPointer(tu.g.link, p, g, offset);
}

export function writeStatic(tu: Tu, p: u32, mt: u8, n: u32): void {
  const d = tu.ir.nodes[n];
  const l = tu.g.link;
  matched: {
    switch (d.op) {
      case CONST: {
        const v: i64 = nodeImm(d);
        switch (mt) {
          case I8:
          case U8: {
            linkWrite(l, p, oneByte(int(v & 255n)));
            break;
          }
          case I16:
          case U16: {
            linkWrite(l, p, bytesOf16(int(v & 0xffffn)));
            break;
          }
          case I32: {
            linkWrite(l, p, bytesOf32(int(v & 0xffffffffn)));
            break;
          }
          default: {
            linkWrite(l, p, bytesOf64(wrapU64(v)));
          }
        }
        break matched;
      }
      case GADDR: {
        if (mt === I64) {
          writePointer(tu, p, d.a, nodeImm(d));
          break matched;
        }
        break;
      }
      case FCONST: {
        const v: raw64 = rawOf(wrapU64(nodeImm(d)));
        if (mt === F32) {
          linkWrite(l, p, bytesOf32(bitsOf32(Math.fround(v))));
        } else if (mt === F64) {
          linkWrite(l, p, bytesOf64(bitsOf(v)));
        } else {
          writeRare(tu, p, mt, n);
          return;
        }
        break matched;
      }
      case LABELADDR: {
        l.labels.push([p, d.a, 0]);
        break matched;
      }
    }
    writeRare(tu, p, mt, n);
  }
}

export function writeRare(tu: Tu, p: u32, mt: u8, n: u32): void {
  "use cold";
  let d: Node = tu.ir.nodes[n];
  if (mt >= V128 || d.op === BITCAST || (d.op === LOAD && mt !== F80)) {
    const bytes: Bytes | null = tuBytesOfConstant(tu, n);
    if (bytes === null) return err(tu, "initializer is not constant");
    linkWrite(tu.g.link, p, bytes.subarray(0, MT_SIZE[mt]));
    return;
  }
  if (mt === F80) {
    const v: LongDouble | null = knownLongDouble(tu, n);
    if (v === null) return err(tu, "initializer is not constant");
    linkWrite(tu.g.link, p, longDoubleToBytes(v));
    return;
  }
  while (d.op === TRUNC || d.op === EXT || d.op === SEXT) {
    d = tu.ir.nodes[d.a];
  }
  if (d.op === SUB && tu.ir.nodes[d.a].op === LABELADDR && tu.ir.nodes[d.b].op === LABELADDR) {
    const label = tu.ir.nodes[d.a].a;
    const other = tu.ir.nodes[d.b].a;
    const size = MT_SIZE[mt];
    tu.g.link.labels.push([p, label, (other | (size << 24)) >>> 0]);
    return;
  }
  const x: [u32, i64] | null = staticValue(tu, n);
  done: {
    if (x !== null) {
      const g = x[0];
      const off: i64 = x[1];
      if (mt === I64 && g !== 0xffffffff) {
        writePointer(tu, p, g, off);
        break done;
      }
    }
    return err(tu, "initializer is not constant");
  }
}

export function knownLongDouble(tu: Tu, n: u32): LongDouble | null {
  const d = tu.ir.nodes[n];
  const x: Format | null = targetLongDouble(tu.g.options.target);
  if (!(x !== null && d.ty === F80)) return null;
  if (d.op === FCONST) return longDoubleFromF64(x, fval(tu, n));
  if (d.op === LOAD && tu.ir.nodes[d.a].op === GADDR && tu.ir.nodes[d.a].a === 0) {
    const x2: u32 | null = literalAt(tu, d.a, 16);
    if (x2 === null) return null;
    return longDoubleFromBytes(x, readArray16(tu.g.link, x2));
  }
  return null;
}

/** The place that an address of a literal stands for, unless arithmetic has led it astray. */
export function literalAt(tu: Tu, address: u32, size: u32): u32 | null {
  const x = nodeImm(tu.ir.nodes[address]);
  if (!(x >= 0n && x <= 0xffffffffn)) return null;
  const at = int(x);
  const x2 = tu.g.link.top[LITERALS];
  if (!(x2 >= size)) return null;
  const from = AREAS[LITERALS];
  const to = x2 - size;
  return at >= from && at <= to ? at : null;
}

export function isCharArray(tu: Tu, ty: u32, e: Ex): boolean {
  return (
    (e.fl & X_STRING) !== 0 &&
    kind(tu, ty) === KARRAY &&
    isInt(tu, tu.types[ty >>> 2].base) &&
    kind(tu, tu.types[ty >>> 2].base) !== KBOOL &&
    tu.types[tu.types[ty >>> 2].base >>> 2].size === tu.types[tu.types[e.ty >>> 2].base >>> 2].size
  );
}

export function isArrayLike(tu: Tu, ty: u32, e: Ex): boolean {
  const from = tu.types[e.ty >>> 2];
  const to = tu.types[ty >>> 2];
  return (
    e.k === ExKind.E_MEM &&
    (e.fl & (X_MADE_HERE | X_STRING)) !== 0 &&
    from.kind === KARRAY &&
    from.size >= 0n &&
    compatible(tu, (from.base & 0xfffffffc) >>> 0, (to.base & 0xfffffffc) >>> 0)
  );
}

export function copyStatic(tu: Tu, to: u32, e: Ex, size: i64): void {
  const d = tu.ir.nodes[e.n];
  const l = tu.g.link;
  if (d.op !== GADDR || linkAddress(l, d.a) === 0n) return err(tu, "initializer is not constant");
  const from: u64 = wrapU64(wrapU64(linkAddress(l, d.a) + wrapU64(nodeImm(d))) - l.base);
  if (from >= wrapU64(i64(BYTES_OF_PROGRAM) - size)) return err(tu, "bad initializer");
  const x = tu.lastLiteral;
  const g = x[0];
  const since2 = x[1];
  const since: [u32, u32, u32] = g === d.a ? since2 : (l.syms[d.a].fl & G_CONSTANT) !== 0 ? noted(l) : [0, 0, 0];
  const from2 = int(from & 0xffffffffn);
  const notes = newNotes([from2, from2 + int(size & 0xffffffffn)], since);
  replicate(l, from2, to, usizeOf(wrapU64(size)), notes);
}

export function checkRoom(tu: Tu, d: Dest, off: i64, size: i64): void {
  "use inline";
  if (off + size > d.room) return err(tu, "object is too large");
  noteEnd(tu.g.link, d.at, off + size);
}

/** Returns the length of an array. */
export function initStore(tu: Tu, d: Dest, ty: u32, off: i64, m: TypesMember, e: Ex): i64 {
  const t = tu.types[ty >>> 2].copy();
  checkRoom(tu, d, off, t.size < 0n ? tu.types[e.ty >>> 2].size : t.size);
  if (off < d.high) {
    d.revisits = true;
    if (!m.isBf && t.size > 0n && (d.at !== 0 || t.mt === AGG)) clear(tu, d, off, t.size);
  }
  const isString = isCharArray(tu, ty, e);
  if (isString || (t.kind === KARRAY && isArrayLike(tu, ty, e))) {
    const have = tu.types[e.ty >>> 2].size;
    const n: i64 = t.size < 0n ? have : minI64(have, t.size);
    d.end = maxI64(d.end, off + n);
    d.high = maxI64(d.high, off + n);
    if (d.at !== 0 && !isString) {
      copyStatic(tu, d.at + int(off & 0xffffffffn), e, n);
    } else if (d.at !== 0) {
      const from = int(nodeImm(tu.ir.nodes[e.n]) & 0xffffffffn);
      linkCopy(tu.g.link, from, d.at + int(off & 0xffffffffn), usizeOf(wrapU64(n)));
      dropString(tu.g.link, from, int(have & 0xffffffffn));
    } else {
      const to = addOff(tu, d.base, off);
      const c = tuCopy(tu, to, e.n, n);
      tuEval(tu, c);
      d.covered += n;
    }
    return tu.types[e.ty >>> 2].len;
  }
  d.high = maxI64(d.high, off + (m.isBf ? i64(0) : t.size));
  d.end = maxI64(d.end, d.high);
  if (d.at === 0) {
    const l = exprMemberAt(addOff(tu, d.base, off), (ty & ~Q_CONST) >>> 0, m);
    const e2 = rv(tu, e);
    if (t.kind === KARRAY) return err(tu, "bad initializer");
    if (!m.isBf) {
      d.covered += t.size;
      d.constants += bitOf(e2.k === ExKind.E_RV && isConst(tu, e2.n));
    }
    const s = assign(tu, l, e2);
    const at = tu.ir.stmts.length;
    discard(tu, s);
    if (tu.ir.stmts.length === at + 1) tu.ir.stmts[at] = tu.ir.stmts[at].withX(INITIALIZES);
    return 0n;
  }
  const p = d.at + int(off & 0xffffffffn);
  if (t.mt < AGG) {
    const n = conv(tu, e, ty);
    if (!m.isBf) {
      writeStatic(tu, p, t.mt, n);
    } else if (isConst(tu, n)) {
      writeBits(tu, p, m, wrapU64(nodeImm(tu.ir.nodes[n])));
    } else {
      return err(tu, "initializer is not constant");
    }
  } else if (isPair(tu, ty)) {
    const w = cast(tu, e, ty);
    const mt = t.kind === KCOMPLEX ? tu.types[t.base >>> 2].mt : I64;
    writeStatic(tu, p, mt, w.n);
    writeStatic(tu, p + (0 + Math.trunc(int(t.size & 0xffffffffn) / 2)), mt, w.aux);
  } else if (e.k === ExKind.E_MEM && t.size >= 0n && (holdTheSame(tu, e.ty, ty) || t.kind === KVECTOR)) {
    copyStatic(tu, p, e, t.size);
  } else {
    return err(tu, "bad initializer");
  }
  return 0n;
}

export function element(tu: Tu, l: Level): [u32, i64, TypesMember] {
  const t = tu.types[l.ty >>> 2];
  if (t.kind === KARRAY || t.kind === KVECTOR) {
    const base = (t.base | (l.ty & 3)) >>> 0;
    return [base, l.off + minI64(saturatingMulI64(l.i, tu.types[base >>> 2].size), 0x10000000000n), NO_MEMBER];
  }
  const m = tu.members[t.first + int(l.i & 0xffffffffn)];
  return [(m.ty | (l.ty & 3)) >>> 0, l.off + i64(m.off), m];
}

/** Moves past unnamed bit-fields. False if there is no element left. */
export function hasElement(tu: Tu): boolean {
  const last = tu.levels.length - 1;
  const l = tu.levels[last].copy();
  const t = tu.types[l.ty >>> 2].copy();
  if (t.kind === KARRAY || t.kind === KVECTOR) return t.len < 0n || l.i < t.len;
  let i: u32 = int(l.i & 0xffffffffn);
  while (i < t.n && tu.members[t.first + i].isBf && tu.members[t.first + i].name === 0) {
    i++;
  }
  const last2 = tu.levels.length - 1;
  tu.levels[last2].i = i64(i);
  return i < t.n;
}

export function advance(tu: Tu): void {
  const last = tu.levels.length - 1;
  const l = tu.levels[last].copy();
  const last2 = tu.levels.length - 1;
  tu.levels[last2].i = kind(tu, l.ty) === KUNION ? i64(0x7fffffff) : l.i + 1n;
}

export function designateMember(tu: Tu, name: u32): boolean {
  const last = tu.levels.length - 1;
  const l = tu.levels[last].copy();
  const t = tu.types[l.ty >>> 2].copy();
  const end = t.n;
  for (let i = 0; i < end; i++) {
    const m = tu.members[t.first + i];
    const last2 = tu.levels.length - 1;
    tu.levels[last2].i = i64(i);
    if (m.name === name) return true;
    if (m.name === 0 && !m.isBf) {
      tu.levels.push(new Level(m.ty, l.off + i64(m.off), 0n));
      if (designateMember(tu, name)) return true;
      tu.levels.pop()!;
    }
  }
  return false;
}

/** A range stands for its last element. */
export function designation(tu: Tu, ranges: [i64, i64][]): void {
  "use noinline";
  let isLoneIndex: boolean = tokK(tu.tok) === LB;
  for (;;) {
    if (eat(tu, LB)) {
      const i: i64 = constInt(tu);
      const more: i64 = eat(tu, ELLIPSIS) ? saturatingSubI64(constInt(tu), i) : i64(0);
      expect(tu, RB);
      const t = tu.types[tu.levels[tu.levels.length - 1].ty >>> 2];
      if (t.kind !== KARRAY || i < 0n || more < 0n || saturatingAddI64(i, more) >= (t.len >= 0n ? t.len : i64(0x10000000)))
        return err(tu, "bad array designator");
      if (more !== 0n) ranges.push([tu.types[t.base >>> 2].size, more]);
      const last = tu.levels.length - 1;
      tu.levels[last].i = i + more;
    } else {
      const old = !eat(tu, DOT);
      if (!isRecord(tu, tu.levels[tu.levels.length - 1].ty) || tokK(tu.tok) !== IDENT || !designateMember(tu, tokV(tu.tok)))
        return err(tu, "bad member designator");
      next(tu);
      if (old) {
        expect(tu, COLON);
        return;
      }
    }
    if (tokK(tu.tok) !== LB && tokK(tu.tok) !== DOT) {
      if (isLoneIndex && tokK(tu.tok) !== ASSIGN) return;
      expect(tu, ASSIGN);
      return;
    }
    isLoneIndex = false;
    const x: [u32, i64, TypesMember] = element(tu, tu.levels[tu.levels.length - 1].copy());
    const ty = x[0];
    const off: i64 = x[1];
    tu.levels.push(new Level(ty, off, 0n));
  }
}

export function clear(tu: Tu, d: Dest, off: i64, size: i64): void {
  if (d.at === 0) {
    const a = addOff(tu, d.base, off);
    const z = zero(tu, a, size);
    tuEval(tu, z);
    return;
  }
  linkClear(tu.g.link, d.at + int(off & 0xffffffffn), usizeOf(wrapU64(size)), d.notes);
}

export function initializer(tu: Tu, d: Dest, ty: u32, off: i64, m: TypesMember): i64 {
  checkDepth(tu);
  if (tokK(tu.tok) !== LC) {
    const e = assignment(tu);
    return initStore(tu, d, ty, off, m, e);
  }
  next(tu);
  const t = tu.types[ty >>> 2].copy();
  if (t.kind === KVECTOR && t.mt < AGG && d.at === 0) {
    const e = vectorInBraces(tu, ty);
    return initStore(tu, d, ty, off, m, e);
  }
  if (t.kind === KCOMPLEX) {
    const e = complexInBraces(tu, ty);
    return initStore(tu, d, ty, off, m, e);
  }
  if ((t.mt < AGG && t.kind !== KVECTOR) || isWide(tu, ty)) {
    if (tokK(tu.tok) === RC) {
      const z = rvx(iconst(tu, I32, 0n), T_INT);
      initStore(tu, d, ty, off, m, z);
    } else {
      initializer(tu, d, ty, off, m);
    }
    endBracesOfScalar(tu);
    return 0n;
  }
  if (off < d.high && t.size > 0n) {
    d.revisits = true;
    clear(tu, d, off, t.size);
  }
  const base = uVecAddLevel(tu.levels, new Level(ty, off, 0n));
  let len: i64 = 0n;
  while (tokK(tu.tok) !== RC) {
    const ranges: Gc<[i64, i64][]> = [];
    const nodes = tu.ir.nodes.length;
    if (tokK(tu.tok) === DOT || tokK(tu.tok) === LB || (tokK(tu.tok) === IDENT && t.kind !== KARRAY && tokK(peek(tu)) === COLON)) {
      truncate(tu.levels, base + 1);
      designation(tu, ranges);
    } else {
      let room: boolean = hasElement(tu);
      while (!room && tu.levels.length > base + 1) {
        tu.levels.pop()!;
        advance(tu);
        room = hasElement(tu);
      }
      if (!room) {
        const mark2 = mark(tu);
        if (tokK(tu.tok) === LC) {
          skipBraces(tu);
        } else {
          assignment(tu);
        }
        rewind(tu, mark2);
        if (!eat(tu, LEX_COMMA)) break;
        continue;
      }
    }
    const level = tu.levels.length - 1;
    const x: [u32, i64, TypesMember] = element(tu, tu.levels[level].copy());
    let ety: u32 = x[0];
    let eoff: i64 = x[1];
    let em: TypesMember = x[2];
    if (tokK(tu.tok) === LC) {
      initializer(tu, d, ety, eoff, em);
    } else {
      const mark2 = mark(tu);
      let hasRoom: boolean = true;
      const e = assignment(tu);
      if (level === base && tu.levels[base].i === 0n && isCharArray(tu, ty, e)) {
        len = initStore(tu, d, ty, off, m, e);
        eat(tu, LEX_COMMA);
        break;
      }
      while (hasRoom) {
        const k = kind(tu, ety);
        if (
          k < KARRAY ||
          k >= KHALF ||
          isCharArray(tu, ety, e) ||
          (k === KVECTOR && e.k !== ExKind.E_COND && isVector(tu, e.ty)) ||
          (k !== KARRAY && e.k === ExKind.E_MEM && holdTheSame(tu, ety, e.ty))
        )
          break;
        tu.levels.push(new Level(ety, eoff, 0n));
        hasRoom = hasElement(tu);
        if (hasRoom) {
          const x2: [u32, i64, TypesMember] = element(tu, tu.levels[tu.levels.length - 1].copy());
          const lhs = x2[0];
          const lhs2: i64 = x2[1];
          const lhs3 = x2[2];
          ety = lhs;
          eoff = lhs2;
          em = lhs3;
        }
      }
      if (hasRoom) {
        initStore(tu, d, ety, eoff, em, e);
      } else {
        tu.levels.pop()!;
        rewind(tu, mark2);
      }
    }
    if (ranges.length !== 0) repeat(tu, d, ranges, ety, eoff, em);
    len = maxI64(len, tu.levels[base].i + 1n);
    advance(tu);
    if (d.at !== 0 && tu.depth === 0) truncate(tu.ir.nodes, nodes);
    if (!eat(tu, LEX_COMMA)) break;
  }
  expect(tu, RC);
  truncate(tu.levels, base);
  if (t.kind === KARRAY && t.len < 0n) {
    d.end = maxI64(d.end, off + minI64(saturatingMulI64(len, tu.types[t.base >>> 2].size), 0x10000000000n));
    checkRoom(tu, d, d.end, 0n);
  }
  return len;
}

export function endBracesOfScalar(tu: Tu): void {
  const mark2 = mark(tu);
  while (eat(tu, LEX_COMMA) && tokK(tu.tok) !== RC) {
    assignment(tu);
    rewind(tu, mark2);
  }
  expect(tu, RC);
}

/** What the last elements of the ranges have been given goes to the others. */
export function repeat(tu: Tu, d: Dest, ranges: [i64, i64][], ty: u32, off: i64, m: TypesMember): void {
  "use cold";
  const size: i64 = maxI64(tu.types[ty >>> 2].size, 0n);
  checkRoom(tu, d, off, size);
  let sum: i64 = 1n;
  for (const item of ranges) {
    sum = saturatingMulI64(sum, item[1] + 1n);
  }
  const next: i64 = maxI64(d.high, off + size);
  d.revisits = true;
  d.high = next;
  d.end = maxI64(d.end, d.high);
  if (d.at === 0 && sum > MOST_IN_A_ROW) {
    const from = addOff(tu, d.base, off);
    repeatInLoops(tu, from, from, ranges, 0, ranges.length, ty, m);
    return;
  }
  const end = minI64(sum, d.room);
  for (let i: i64 = 1n; i < end; i++) {
    let i2: i64 = i;
    let to: i64 = off;
    for (const item of ranges) {
      const distance = item[0];
      const more = item[1];
      to -= (i2 % (more + 1n)) * distance;
      i2 /= more + 1n;
    }
    if (d.at === 0) {
      const to2 = addOff(tu, d.base, to);
      const from = addOff(tu, d.base, off);
      const all: [i64, i64][] = [];
      repeatInLoops(tu, to2, from, all, 0, 0, ty, m);
    } else if (m.isBf) {
      const bytes: Bytes = zeros(8);
      const size2 = bytesOfUnit(m.unit);
      linkRead(tu.g.link, d.at + int(off & 0xffffffffn), bytes.subarray(0, size2));
      writeBits(tu, d.at + int(to & 0xffffffffn), m, load64(bytes, 0) >> u64(m.bfo));
    } else {
      clear(tu, d, to, size);
      const from = d.at + int(off & 0xffffffffn);
      const to2 = d.at + int(to & 0xffffffffn);
      replicate(tu.g.link, from, to2, usizeOf(wrapU64(size)), d.notes);
    }
  }
}

/** `last` is the address of the last element. */
export function repeatInLoops(
  tu: Tu,
  last: u32,
  from: u32,
  ranges: [i64, i64][],
  rangesFrom: usize,
  rangesTo: usize,
  ty: u32,
  m: TypesMember,
): void {
  if (!(rangesTo - rangesFrom > 0)) {
    if (m.isBf) {
      const s = assign(tu, exprMemberAt(last, (ty & 0xfffffffc) >>> 0, m), exprMemberAt(from, (ty & 0xfffffffc) >>> 0, m));
      discard(tu, s);
      return;
    }
    const c = tuCopy(tu, last, from, maxI64(tu.types[ty >>> 2].size, 0n));
    tuEval(tu, c);
    return;
  }
  const distance = ranges[rangesFrom][0];
  const more = ranges[rangesFrom][1];
  const from2 = rangesFrom + 1;
  checkDepth(tu);
  escapes(tu, last);
  const at = temp(tu, I64);
  const left = temp(tu, I64);
  const top = label(tu);
  const count = iconst(tu, I64, more + 1n);
  const all: [u32, u32][] = [
    [at, last],
    [left, count],
  ];
  for (const item of all) {
    const v = item[0];
    const first = item[1];
    const n = setVar(tu, v, first);
    tuEval(tu, n);
  }
  headOfLoopInExpression(tu, top);
  const here = varNode(tu, at);
  repeatInLoops(tu, here, from, ranges, from2, rangesTo, ty, m);
  let n: u32 = 0;
  const all2: [u32, i64][] = [
    [at, distance],
    [left, 1n],
  ];
  for (const item of all2) {
    const v = item[0];
    const step = item[1];
    const old = varNode(tu, v);
    const step2 = iconst(tu, I64, step);
    const new_ = bin(tu, SUB, I64, old, step2);
    n = setVar(tu, v, new_);
    tuEval(tu, n);
    n = varNode(tu, v);
  }
  const zero = iconst(tu, I64, 0n);
  const goesOn = cmp(tu, C_NE, n, zero);
  stmt(tu, S_BRT, 0, goesOn, top);
}

export function writeBits(tu: Tu, p: u32, m: TypesMember, v: u64): void {
  const mask: u64 = wrapU64((0xffffffffffffffffn >> u64(64 - m.bfw)) << u64(m.bfo));
  const size = bytesOfUnit(m.unit);
  const old: Bytes = zeros(8);
  linkRead(tu.g.link, p, old.subarray(0, size));
  const new_: u64 = (load64(old, 0) & wrapU64(~mask)) | (wrapU64(v << u64(m.bfo)) & mask);
  linkWrite(tu.g.link, p, bytesOf64(new_).subarray(0, size));
}

export function skipBraces(tu: Tu): void {
  let depth: i32 = 0;
  for (;;) {
    depth += bitOf(tokK(tu.tok) === LC) - bitOf(tokK(tu.tok) === RC);
    next(tu);
    if (depth === 0) return;
  }
}
