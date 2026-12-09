// Made by tools/from-rust/cc.sh.
import { bitOf, i64, int, wrapU64 } from "dough";
import { isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { stripPrefix, stripSuffix } from "../rust/buf.ts";
import { insert, remove } from "../rust/lists.ts";
import { divCeil, isPowerOfTwo, maxI64, minI64, rotateLeftU32, usizeOf } from "../rust/integers.ts";
import { AGG, BIT_INT, CALL, CLASS_OF_CHAR, CONVENTION } from "./constants.ts";
import {
  EXT,
  FIRST_PATH,
  FN_NOT_FOR_BASELINE,
  HIDES,
  I64,
  KARRAY,
  KBOOL,
  KCHAR,
  KCOMPLEX,
  KFUNC,
  KPTR,
  KSCHAR,
  KSTRUCT,
  KUCHAR,
  KULLONG,
  KULONG,
  KUNION,
} from "./constants-2.ts";
import {
  M_CONTEXT,
  M_NO_ESCAPE,
  M_TAIL,
  NO_BASE,
  ONE_BIT,
  PRESERVES_ALL,
  PRESERVES_MOST,
  PRESERVES_NONE,
  SHIFT_IN_CALL,
  SHIFT_OF_TAG,
  SWIFT,
} from "./constants-3.ts";
import { Attr } from "./records.ts";
import { Ex } from "./records-2.ts";
import { Link, Node } from "./records-4.ts";
import { Tu, TypesMember } from "./records-7.ts";
import { MT_SIZE, UNITS_OF_TABLE } from "./tables.ts";
import { name } from "./lex-2.ts";
import { tuEval } from "./stmt.ts";
import { uVecAddFor15 } from "./util.ts";
import { err } from "./pp.ts";
import { addOff, load } from "./expr.ts";
import { addressOfTemp, isSimple, stash, tuCopy } from "./expr-2.ts";
import { cloneType, kind, ptrTo } from "./types.ts";
import { hash } from "./link.ts";

export function attributeNamed(name: Bytes): u8 {
  const x: Bytes | null = stripPrefix(name, "__");
  const bare: Bytes | null = x !== null ? stripSuffix(x, "__") : null;
  const x2: Bytes = bare ?? name;
  if (isText(x2, "swiftcall")) return SWIFT;
  if (isText(x2, "preserve_none")) return PRESERVES_NONE;
  if (isText(x2, "preserve_most")) return PRESERVES_MOST;
  if (isText(x2, "preserve_all")) return PRESERVES_ALL;
  if (isText(x2, "swift_context")) return M_CONTEXT;
  if (isText(x2, "noescape")) return M_NO_ESCAPE;
  if (isText(x2, "musttail")) return M_TAIL;
  return 0;
}

export function moreMix(all: u32, it: u32): u32 {
  return rotateLeftU32(Math.imul((all ^ it) >>> 0, 0x9e3779b1) >>> 0, 15);
}

/** The path ahead, the shape of the structure, the offset of the member and its class. */
export function path(link: Link, it: [u32, u32, u32, u32]): u32 {
  if (link.paths.length * 2 >= link.tableOfPaths.length) {
    const size = Math.max(link.tableOfPaths.length * 2, 0x400);
    link.tableOfPaths.length = 0;
    for (let i = 0; i < size; i++) {
      link.tableOfPaths.push(0);
    }
    while (link.paths.length < FIRST_PATH) {
      const class_ = link.paths.length;
      link.paths.push([0, 0, 0, class_]);
    }
    const end = link.paths.length;
    for (let i = FIRST_PATH; i < end; i++) {
      const at = entryForPath(link, link.paths[i]);
      link.tableOfPaths[at] = i;
    }
  }
  const at = entryForPath(link, it);
  if (link.tableOfPaths[at] === 0) {
    const next = uVecAddFor15(link.paths, it);
    link.tableOfPaths[at] = next;
  }
  return link.tableOfPaths[at];
}

export function entryForPath(link: Link, it: [u32, u32, u32, u32]): u32 {
  const mask = link.tableOfPaths.length - 1;
  let at: u32 = moreMix(moreMix(moreMix(it[0], it[1]), it[2]), it[3]) & mask;
  for (;;) {
    let holds = link.tableOfPaths[at] !== 0;
    if (holds) {
      const pair: [u32, u32, u32, u32] = link.paths[link.tableOfPaths[at]];
      holds = !(pair[0] === it[0] && pair[1] === it[1] && pair[2] === it[2] && pair[3] === it[3]);
    }
    if (!holds) break;
    at = (at + 1) & mask;
  }
  return at;
}

export function tellsTypes(tu: Tu): boolean {
  return tu.g.tier.isOptimizing && !tu.g.options.anyTypeAliases;
}

/** Zero if it may be anything. */
export function classOf(tu: Tu, ty: u32): u32 {
  const t = tu.types[ty >>> 2];
  {
    if (t.shape === HIDES) return 0;
    if (t.shape === BIT_INT) return 12;
    switch (t.kind) {
      case KBOOL: {
        return 2;
      }
      case KCHAR:
      case KSCHAR:
      case KUCHAR: {
        return CLASS_OF_CHAR;
      }
      case 5:
      case 6:
      case 7:
      case 8:
      case 9:
      case 10:
      case 11:
      case 12:
      case 13:
      case 14: {
        return 0 + Math.trunc((t.kind + 1) / 2);
      }
      case 15:
      case 16:
      case 17:
      case 18: {
        return t.kind - 7;
      }
    }
    return 0;
  }
}

/** Structures with the same tag and the same members are taken for the same. */
export function shapeOfRecord(tu: Tu, ty: u32): u32 {
  const t = tu.types[ty >>> 2].copy();
  if (t.shape !== 0) return t.shape;
  let shape: u32 = hash(name(tu, int(t.len & 0xffffffffn)));
  const end = t.first + t.n;
  for (let i = t.first; i < end; i++) {
    const m = tu.members[i];
    const x = kind(tu, m.ty);
    const inner = x === KSTRUCT ? shapeOfRecord(tu, m.ty) : 0;
    const part = inner > BIT_INT ? inner : Math.max(classOf(tu, m.ty), CLASS_OF_CHAR);
    shape = moreMix(moreMix(shape, part), m.off);
  }
  const from = t.first;
  const to = from + t.n;
  const isFlexible = to - from > 0 && tu.types[tu.members[to - 1].ty >>> 2].size < 0n;
  shape = isFlexible ? NO_BASE : (shape | 4) >>> 0;
  tu.types[ty >>> 2].shape = shape;
  return shape;
}

/**
 * Bit `n`: the word at `8 * n` cannot have an address in it. A collector has to find the others in one piece.
 * An array in a union is taken for a way to move all of it.
 */
export function numbersIn(tu: Tu, ty: u32): u32 {
  const t = tu.types[ty >>> 2].copy();
  if (t.numbers !== 0 || t.size < 0n) return t.numbers;
  let others: u32 = 0;
  if (t.kind === KARRAY) {
    const each = ~numbersIn(tu, t.base) >>> 0;
    const size: i64 = tu.types[t.base >>> 2].size;
    let at: i64 = 0n;
    while (each !== 0 && size > 0n && at < minI64(t.size, 0x100n)) {
      others = (others | (each << int((at / 8n) & 0xffffffffn))) >>> 0;
      at += size;
    }
  } else if (t.kind === KSTRUCT || t.kind === KUNION) {
    const end = t.first + t.n;
    for (let i = t.first; i < end; i++) {
      const m = tu.members[i];
      if (m.off < 0x100 && !m.isBf && !(t.kind === KUNION && kind(tu, m.ty) === KARRAY)) {
        const more = (~numbersIn(tu, m.ty) << (0 + Math.trunc(m.off / 8))) >>> 0;
        others = (others | more) >>> 0;
      }
    }
  } else {
    return ~bitOf(t.size === 8n && (t.kind === KPTR || t.kind === KULONG || t.kind === KULLONG)) >>> 0;
  }
  tu.types[ty >>> 2].numbers = ~others >>> 0;
  return ~others >>> 0;
}

export function ofType(tu: Tu, v: u32, ty: u32): u32 {
  if (tu.ir.vars[v].mt === AGG) {
    const next = numbersIn(tu, ty);
    tu.ir.vars[v].numbers = next;
  }
  return v;
}

export function pathTo(tu: Tu, e: Ex, m: TypesMember): u32 {
  const t = tu.types[e.ty >>> 2].copy();
  if (e.path === HIDES || t.kind === KUNION || tu.memberFound >= t.first + t.n) return HIDES;
  const shape = shapeOfRecord(tu, e.ty);
  if (shape === HIDES) return HIDES;
  if (shape === NO_BASE) return bitOf(e.path !== 0) * HIDES;
  const class_ = classOf(tu, m.ty);
  return path(tu.g.link, [e.path, shape, m.off, class_]);
}

/** For `c` of a load or a store. */
export function tagOf(tu: Tu, e: Ex): u32 {
  if (!tellsTypes(tu) || e.path === HIDES) return 0;
  const class_ = classOf(tu, e.ty);
  let tag: u32;
  if (e.path === 0 && class_ === CLASS_OF_CHAR) {
    tag = 0;
  } else if (e.path === 0) {
    tag = class_;
  } else {
    const path = e.path;
    tag = bitOf(class_ !== 0) * path;
  }
  return (tag << SHIFT_OF_TAG) >>> 0;
}

export function withConvention(tu: Tu, ty: u32, at: Attr): u32 {
  const t = tu.types[ty >>> 2].copy();
  if (t.kind === KPTR && kind(tu, t.base) === KFUNC) {
    const to = withConvention(tu, t.base, at);
    return (ptrTo(tu, to) | (ty & 3)) >>> 0;
  }
  if (t.kind !== KFUNC || t.abi === (at.more & CONVENTION)) return ty;
  const function_ = cloneType(tu, ty);
  tu.types[function_ >>> 2].abi = at.more & CONVENTION;
  return function_;
}

/** The start, the end and the type. All integers count as `I64`. */
export function addParts(tu: Tu, ty: u32, off: u32, all: [u32, u32, u32][]): void {
  const t = tu.types[ty >>> 2].copy();
  if (t.kind === KSTRUCT || t.kind === KUNION) {
    const from = t.first;
    const to = from + t.n;
    for (let i = from; i < to; i++) {
      const m = tu.members[i];
      const first = (off + m.off) * 8 + m.bfo;
      if (!m.isBf) {
        addParts(tu, m.ty, off + m.off, all);
      } else if (m.bfw !== 0) {
        addPart(all, [0 + Math.trunc(first / 8), divCeil(first + m.bfw, 8), I64]);
      }
    }
    return;
  }
  if (t.kind === KARRAY || t.kind === KCOMPLEX) {
    const step = usizeOf(wrapU64(maxI64(tu.types[t.base >>> 2].size, 1n)));
    const end = off + int(maxI64(t.size, 0n) & 0xffffffffn);
    for (let at = off; at < end; at += step) {
      addParts(tu, t.base, at, all);
    }
    return;
  }
  const isOwn = t.mt > I64 && t.mt < AGG && off % int(t.size & 0xffffffffn) === 0;
  const mt = t.kind === KBOOL ? ONE_BIT : isOwn ? t.mt : I64;
  addPart(all, [off, off + int(t.size & 0xffffffffn), mt]);
}

/** The offset and the type of what each register holds. None if it is passed by reference. */
export function partsForSwift(tu: Tu, ty: u32): Gc<[u32, u8][]> | null {
  if (tu.types[ty >>> 2].size > 0x100n) return null;
  const all: Gc<[u32, u32, u32][]> = [];
  addParts(tu, ty, 0, all);
  if (tu.g.options.fieldsApart) {
    const parts: Gc<[u32, u8][]> = unitsOf(all, true);
    if (parts.length <= 4) return parts;
  }
  const parts: Gc<[u32, u8][]> = unitsOf(all, false);
  return parts.length <= 4 ? parts : null;
}

export function unitsOf(all: [u32, u32, u32][], areApart: boolean): Gc<[u32, u8][]> {
  const parts: Gc<[u32, u8][]> = [];
  const isUnit = (begin: u32, end: u32): boolean => isPowerOfTwo(end - begin) && begin % (end - begin) === 0;
  const isInteger = (it: [u32, u32, u32]): boolean => it[2] === I64 || it[2] === ONE_BIT;
  let i: usize = 0;
  while (i < all.length) {
    const x = all[i];
    let begin: u32 = x[0];
    let end: u32 = x[1];
    let mt: u32 = x[2];
    i++;
    if (!isInteger(all[i - 1])) {
      parts.push([begin, mt & 255]);
      continue;
    }
    while (i < all.length && isInteger(all[i]) && 0 + Math.trunc((end - 1) / 8) === 0 + Math.trunc(all[i][0] / 8)) {
      if (
        areApart &&
        isUnit(Math.max(begin, ((end - 1) & 0xfffffff8) >>> 0), end) &&
        isUnit(all[i][0], Math.min(all[i][1], ((all[i][0] | 7) >>> 0) + 1))
      )
        break;
      end = all[i][1];
      mt = I64;
      i++;
    }
    while (begin < end) {
      const stop = Math.min(end, ((begin | 7) >>> 0) + 1);
      let size: u32 = 1;
      while ((0 + Math.trunc(begin / size)) * size + size < stop) {
        size *= 2;
      }
      const unit = UNITS_OF_TABLE[size - 1];
      parts.push([(0 + Math.trunc(begin / size)) * size, unit | (mt & 255 & ONE_BIT)]);
      begin = stop;
    }
  }
  return parts;
}

/** An address from which each part can be read whole, for any number of uses. */
export function wholeParts(tu: Tu, e: Ex, parts: [u32, u8][]): u32 {
  const size = int(tu.types[e.ty >>> 2].size & 0xffffffffn);
  if (parts.every(x => x[0] + MT_SIZE[x[1] & (~ONE_BIT & 255)] <= size)) {
    if (isSimple(tu, e.n)) return e.n;
    return stash(tu, e.n);
  }
  const a = addressOfTemp(tu, e.ty);
  const c = tuCopy(tu, a, e.n, i64(size));
  tuEval(tu, c);
  return a;
}

export function partAt(tu: Tu, address: u32, part: [u32, u8]): u32 {
  const a = addOff(tu, address, i64(part[0]));
  return load(tu, part[1] & (~ONE_BIT & 255), a, false);
}

/** `return` has been read with `musttail`. */
export function hasToJump(tu: Tu, n: u32): void {
  let d: Node = tu.ir.nodes[n];
  if (d.op === EXT) d = tu.ir.nodes[d.a];
  if (d.op !== CALL) return err(tu, "musttail needs a call");
  const at6 = d.b + 1;
  tu.ir.extra[at6] = (tu.ir.extra[at6] | (M_TAIL << SHIFT_IN_CALL)) >>> 0;
  if (!tu.g.tier.isOptimizing) tu.f.flags = (tu.f.flags | FN_NOT_FOR_BASELINE) >>> 0;
}

export function addPart(all: [u32, u32, u32][], it: [u32, u32, u32]): void {
  let holds = it[0] === it[1];
  if (!holds) {
    const x: [u32, u32, u32] = it;
    holds = all.some(other => other[0] === x[0] && other[1] === x[1] && other[2] === x[2]);
  }
  if (holds) return;
  let at: usize = 0;
  while (at < all.length && all[at][0] < it[1]) {
    if (all[at][1] <= it[0]) {
      at++;
      continue;
    }
    const other: [u32, u32, u32] = remove(all, at);
    it = [Math.min(it[0], other[0]), Math.max(it[1], other[1]), I64];
  }
  insert(all, at, it);
}
