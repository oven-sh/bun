// Made by tools/from-rust/cc.sh.
import { bitOf, i64, int, latin1 } from "dough";
import { allFrom, anyFrom, at4, positionFrom, resize, with4 } from "../rust/lists.ts";
import { checkedMulI64, nextPowerOfTwo, rotateLeftU32 } from "../rust/integers.ts";
import { AGG } from "./constants.ts";
import {
  F32,
  F64,
  F80,
  I16,
  I32,
  I64,
  I8,
  KARRAY,
  KBOOL,
  KCHAR,
  KCOMPLEX,
  KDOUBLE,
  KFLOAT,
  KFUNC,
  KHALF,
  KI128,
  KINT,
  KLDOUBLE,
  KLLONG,
  KLONG,
  KPTR,
  KSCHAR,
  KSHORT,
  KSTRUCT,
  KU128,
  KUCHAR,
  KUINT,
  KULLONG,
  KULONG,
  KUNION,
  KUSHORT,
  KVECTOR,
  KVLA,
  KVOID,
} from "./constants-2.ts";
import { MEMBERS_TO_SEARCH, MUL } from "./constants-3.ts";
import {
  TF_AS_ON_WINDOWS,
  TF_ATOMIC,
  TF_BLOCK,
  TF_ENUM,
  TF_NULLPTR,
  TF_OLD,
  TF_TRANSPARENT,
  TF_UNSIGNED,
  TF_VARIADIC,
  T_BRAIN,
  T_DOUBLE,
  T_FP16,
  T_HALF,
  T_INT,
  T_LONG,
  T_UINT,
  T_USHORT,
  T_VOID,
  U16,
  U8,
  VOID,
} from "./constants-4.ts";
import { Format } from "./records-3.ts";
import { Steps } from "./records-6.ts";
import { Tu, Type, TypesMember } from "./records-7.ts";
import { MT_SIZE } from "./tables.ts";
import { errAboutTrue, errAboutTypesMember, errAboutU32 } from "./checks.ts";
import { name } from "./lex-2.ts";
import { tuEval } from "./stmt.ts";
import { uVecAddType } from "./util.ts";
import { typeOfUnnamedArguments } from "./abi-2.ts";
import { blockVar } from "./init-2.ts";
import { optionsCharIsUnsigned } from "./flags.ts";
import { err } from "./pp.ts";
import { iconst, setVar, varNode } from "./expr.ts";
import { bin } from "./expr-2.ts";
import { targetCharactersAreUnsigned, targetLongDouble } from "./target.ts";

export function newSteps(): Steps {
  return new Steps(20000, [], false);
}

export function stepsTake(steps: Steps): boolean {
  steps.left = Math.max(steps.left - 1, 0);
  return steps.left !== 0;
}

export function hasSameTag(x: Type, y: Type): boolean {
  return x.len !== 0n && x.len === y.len;
}

export function kind(tu: Tu, ty: u32): u8 {
  "use inline";
  return tu.types[ty >>> 2].kind;
}

export function newType(tu: Tu, kind: u8, mt: u8, size: i64, align: u32, base: u32): u32 {
  const origin = tu.types.length;
  return (
    (uVecAddType(tu.types, new Type(kind, 0, mt, 0, align, size, base, 0, 0, 0, origin, Math.min(align, 16), 0, 0n, [0, 0, 0, 0], 0, 0)) <<
      2) >>>
    0
  );
}

export function initTypes(tu: Tu): void {
  const target = tu.g.options.target;
  let character: u8;
  let isUnsigned: u8;
  if (optionsCharIsUnsigned(tu.g.options)) {
    character = U8;
    isUnsigned = 1;
  } else {
    character = I8;
    isUnsigned = 0;
  }
  const x: Format | null = targetLongDouble(target);
  const longDouble = x !== null ? F80 : F64;
  const long = I64;
  const all: [u8, u8, i64, u8][] = [
    [KVOID, VOID, 1n, 0],
    [KBOOL, U8, 1n, 1],
    [KCHAR, character, 1n, isUnsigned],
    [KSCHAR, I8, 1n, 0],
    [KUCHAR, U8, 1n, 1],
    [KSHORT, I16, 2n, 0],
    [KUSHORT, U16, 2n, 1],
    [KINT, I32, 4n, 0],
    [KUINT, I32, 4n, 1],
    [KLONG, long, i64(MT_SIZE[long]), 0],
    [KULONG, long, i64(MT_SIZE[long]), 1],
    [KLLONG, I64, 8n, 0],
    [KULLONG, I64, 8n, 1],
    [KI128, AGG, 16n, 0],
    [KU128, AGG, 16n, 1],
    [KFLOAT, F32, 4n, 0],
    [KDOUBLE, F64, 8n, 0],
    [KLDOUBLE, longDouble, i64(MT_SIZE[longDouble]), 0],
  ];
  for (const item of all) {
    const k = item[0];
    const mt = item[1];
    const size = item[2];
    const u = item[3];
    const t = newType(tu, k, mt, size, int(size & 0xffffffffn), 0);
    tu.types[t >>> 2].fl = u;
  }
  const all2: [u8, u32][] = [
    [U16, T_HALF],
    [F32, T_HALF],
    [U16, T_BRAIN],
    [F32, T_BRAIN],
    [U16, T_FP16],
  ];
  for (const item of all2) {
    const mt = item[0];
    const base = item[1];
    newType(tu, KHALF, mt, 2n, 2, base);
  }
  tu.tVoidp = ptrTo(tu, T_VOID);
  tu.tNullptr = newType(tu, KPTR, I64, 8n, 8, T_VOID);
  tu.types[tu.tNullptr >>> 2].fl = TF_UNSIGNED | TF_NULLPTR;
  tu.tValist = typeOfUnnamedArguments(tu);
  const x3 = targetCharactersAreUnsigned(target);
  tu.tWchar = x3 ? T_UINT : T_INT;
  tu.tPtrdiff = T_LONG;
  tu.asLargeAsNext = KULONG;
  if (tu.g.options.shortWchar) tu.tWchar = T_USHORT;
  tu.tSize = tu.tPtrdiff + 4;
}

export function ptrTo(tu: Tu, ty: u32): u32 {
  "use inline";
  const p = at4(tu.types[ty >>> 2].ptr, ty & 3);
  if (p !== 0) return p;
  const p2 = newType(tu, KPTR, I64, 8n, 8, ty);
  tu.types[p2 >>> 2].fl = TF_UNSIGNED;
  const at = ty & 3;
  tu.types[ty >>> 2].ptr = with4(tu.types[ty >>> 2].ptr, at, p2);
  return p2;
}

export function arrayOf(tu: Tu, base: u32, len: i64): u32 {
  const b = tu.types[base >>> 2].copy();
  const isLeftOpen = b.kind === KARRAY && b.len !== -1n;
  if (b.kind === KVOID || b.kind === KFUNC || (isIncomplete(tu, base) && !isLeftOpen))
    return errAboutU32(tu, "an array cannot have elements of type", base);
  if (b.kind === KVLA) {
    const size = sizeNode(tu, base);
    const n = iconst(tu, I64, len);
    const n2 = bin(tu, MUL, I64, size, n);
    return vlaOf(tu, base, n2, len);
  }
  const size: i64 | null = checkedMulI64(b.size, len);
  if (size === null) return err(tu, "type is too large");
  const t = newType(tu, KARRAY, AGG, len < 0n || b.size < 0n ? -1n : size, b.align, base);
  tu.types[t >>> 2].len = len;
  tu.types[t >>> 2].insistsOn = b.insistsOn;
  return t;
}

export function isIncomplete(tu: Tu, ty: u32): boolean {
  "use inline";
  const t = tu.types[ty >>> 2];
  return t.size < 0n || ((t.fl & TF_ENUM) !== 0 && tu.types[t.origin].nall === 0);
}

export function requireObjectType(tu: Tu, ty: u32): void {
  const t = tu.types[ty >>> 2];
  if (isIncomplete(tu, ty) || t.kind === KVOID || t.kind === KFUNC) {
    errAboutTrue(tu, "incomplete type", ty);
    return;
  }
}

/** An array of unknown size is completed by its initializer. */
export function requireInitializableType(tu: Tu, ty: u32): void {
  const t = tu.types[ty >>> 2];
  requireObjectType(tu, t.kind === KARRAY && t.len < 0n ? t.base : ty);
}

export function vlaOf(tu: Tu, base: u32, bytes: u32, known: i64 | null): u32 {
  const align = tu.types[base >>> 2].align;
  const t = newType(tu, KVLA, AGG, 0n, align, base);
  const v = blockVar(tu, I64, 8, 8);
  const n = setVar(tu, v, bytes);
  tuEval(tu, n);
  const it = tu.types[t >>> 2];
  it.first = v;
  it.n = bitOf(known !== null);
  it.len = known ?? i64(0);
  return t;
}

/** If the lengths are known. Clang allows that where they may not vary. */
export function withFixedLength(tu: Tu, ty: u32): u32 {
  "use cold";
  const lengths: Gc<i64[]> = [];
  let fixed: u32 = ty;
  while (kind(tu, fixed) === KVLA) {
    const t = tu.types[fixed >>> 2];
    if (t.n === 0) return ty;
    lengths.push(t.len);
    fixed = (t.base | (fixed & 3)) >>> 0;
  }
  let sum: u32 = fixed;
  for (let i = lengths.length - 1; i >= 0; i--) {
    const base = sum;
    const len = lengths[i];
    sum = arrayOf(tu, base, len);
  }
  return sum;
}

export function sizeNode(tu: Tu, ty: u32): u32 {
  const t = tu.types[ty >>> 2].copy();
  if (t.kind === KVLA) return varNode(tu, t.first);
  return iconst(tu, I64, t.size);
}

export function cloneType(tu: Tu, ty: u32): u32 {
  const t = tu.types[ty >>> 2].copy();
  t.ptr = [0, 0, 0, 0];
  if (t.size < 0n && (t.kind === KSTRUCT || t.kind === KUNION)) return ty;
  return ((uVecAddType(tu.types, t.copy()) << 2) | (ty & 3)) >>> 0;
}

export function atomicType(tu: Tu, ty: u32): u32 {
  const t = tu.types[ty >>> 2].copy();
  if (t.kind === KARRAY || t.kind === KVLA || t.kind === KFUNC) return err(tu, "this type cannot be atomic");
  if ((t.fl & TF_ATOMIC) !== 0 || t.kind === KVOID) return ty;
  const atomic =
    ((uVecAddType(
      tu.types,
      new Type(
        t.kind,
        t.fl,
        t.mt,
        t.abi,
        t.align,
        t.size,
        t.base,
        t.first,
        t.n,
        t.nall,
        t.origin,
        t.alignOfMembers,
        t.insistsOn,
        t.len,
        [0, 0, 0, 0],
        t.shape,
        t.numbers,
      ),
    ) <<
      2) |
      (ty & 3)) >>>
    0;
  makeAtomic(tu, atomic);
  if (t.size < 0n) tu.atomicButIncomplete.push(atomic);
  return atomic;
}

export function makeAtomic(tu: Tu, ty: u32): void {
  const t = tu.types[ty >>> 2];
  t.fl |= TF_ATOMIC;
  if (t.size >= 1n && t.size <= 16n) {
    const size = nextPowerOfTwo(int(t.size & 0xffffffffn));
    if (i64(size) === t.size) {
      const next = Math.max(t.align, size);
      t.size = i64(size);
      t.align = next;
      t.abi = 0;
      return;
    }
    return;
  }
}

export function completeAtomicTypes(tu: Tu, record: u32): void {
  "use cold";
  const old = tu.atomicButIncomplete;
  tu.atomicButIncomplete = [];
  for (const atomic of old) {
    const x = tu.types[atomic >>> 2];
    const origin = x.origin;
    const ptr = x.ptr;
    if (origin === record >>> 2) {
      tu.types[atomic >>> 2] = new Type(
        tu.types[record >>> 2].kind,
        tu.types[record >>> 2].fl,
        tu.types[record >>> 2].mt,
        tu.types[record >>> 2].abi,
        tu.types[record >>> 2].align,
        tu.types[record >>> 2].size,
        tu.types[record >>> 2].base,
        tu.types[record >>> 2].first,
        tu.types[record >>> 2].n,
        tu.types[record >>> 2].nall,
        tu.types[record >>> 2].origin,
        tu.types[record >>> 2].alignOfMembers,
        tu.types[record >>> 2].insistsOn,
        tu.types[record >>> 2].len,
        ptr,
        tu.types[record >>> 2].shape,
        tu.types[record >>> 2].numbers,
      );
      makeAtomic(tu, atomic);
    } else {
      tu.atomicButIncomplete.push(atomic);
    }
  }
}

/** And without qualifiers. */
export function withoutAtomic(tu: Tu, ty: u32): u32 {
  const t = tu.types[ty >>> 2];
  if ((t.fl & TF_ATOMIC) === 0) return (ty & 0xfffffffc) >>> 0;
  return (t.origin << 2) >>> 0;
}

export function isInt(tu: Tu, ty: u32): boolean {
  "use inline";
  const x = kind(tu, ty);
  return x >= KBOOL && x <= KU128;
}

export function isFloat(tu: Tu, ty: u32): boolean {
  "use inline";
  const x = kind(tu, ty);
  return x >= KFLOAT && x <= KLDOUBLE;
}

export function isWide(tu: Tu, ty: u32): boolean {
  "use inline";
  const x = kind(tu, ty);
  if (x === KI128 || x === KU128) return true;
  return false;
}

/** A value takes two nodes. */
export function isPair(tu: Tu, ty: u32): boolean {
  "use inline";
  const x = kind(tu, ty);
  if (x === KI128 || x === KU128 || x === KCOMPLEX) return true;
  return false;
}

export function isUnsigned(tu: Tu, ty: u32): boolean {
  "use inline";
  return (tu.types[ty >>> 2].fl & TF_UNSIGNED) !== 0;
}

export function isVector(tu: Tu, ty: u32): boolean {
  "use inline";
  return kind(tu, ty) === KVECTOR;
}

export function isRecord(tu: Tu, ty: u32): boolean {
  "use inline";
  const x = kind(tu, ty);
  if (x === KSTRUCT || x === KUNION) return true;
  return false;
}

export function entryForMember(tu: Tu, first: u32, n: u32, name: u32): u32 {
  const mask = tu.memberTable.length - 1;
  let at: u32 = (Math.imul((name ^ rotateLeftU32(first, 13)) >>> 0, 0x9e3779b1) >>> 8) & mask;
  for (;;) {
    const it = tu.memberTable[at];
    if (it === 0 || (tu.memberNames[it] === name && (it - first) >>> 0 < n)) return at;
    at = (at + 1) & mask;
  }
}

export function enterMembers(tu: Tu, first: u32, n: u32): void {
  const end = first + n;
  for (let it = first; it < end; it++) {
    const at = entryForMember(tu, first, n, tu.memberNames[it]);
    if (tu.memberTable[at] === 0) tu.memberTable[at] = it;
  }
}

export function noteMembers(tu: Tu, first: u32, n: u32): void {
  if (n <= MEMBERS_TO_SEARCH) return;
  if (tu.members.length * 2 > tu.memberTable.length) {
    tu.memberTable.length = 0;
    resize(tu.memberTable, nextPowerOfTwo(tu.members.length * 4), 0);
    const end = 0 + Math.trunc(tu.membersInTable.length / 2);
    for (let k = 0; k < end; k++) {
      enterMembers(tu, tu.membersInTable[k * 2], tu.membersInTable[k * 2 + 1]);
    }
  }
  enterMembers(tu, first, n);
  tu.membersInTable.push(first);
  tu.membersInTable.push(n);
}

export function findMember(tu: Tu, ty: u32, name2: u32): TypesMember {
  "use inline";
  const t = tu.types[ty >>> 2];
  const first = t.first;
  const n = t.nall;
  if (n > MEMBERS_TO_SEARCH) {
    const at = tu.memberTable[entryForMember(tu, first, n, name2)];
    if (at !== 0) {
      tu.memberFound = at;
      return tu.members[at];
    }
  }
  const to = first + n;
  const at: usize | null = positionFrom(first, to, i => tu.memberNames[i] === name2);
  if (at !== null) {
    tu.memberFound = first + (at >>> 0);
    return tu.members[first + (at >>> 0)];
  }
  requireObjectType(tu, ty);
  const name3 = latin1(name(tu, name2));
  return errAboutTypesMember(tu, `no member named ${name3} in`, ty);
}

export function compatible(tu: Tu, a: u32, b: u32): boolean {
  return a === b || alike(tu, a, b, newSteps());
}

/** Objects of these types. */
export function holdTheSame(tu: Tu, a: u32, b: u32): boolean {
  return compatible(tu, withoutAtomic(tu, a), withoutAtomic(tu, b));
}

/** A program that knows the first cannot tell that there is a second one. */
export function saysAllOf(tu: Tu, a: u32, b: u32): boolean {
  const steps = newSteps();
  return alike(tu, a, b, steps) && !steps.secondTypeIsNews;
}

export function alike(tu: Tu, a: u32, b: u32, steps: Steps): boolean {
  if (a === b) return true;
  const x = tu.types[a >>> 2];
  const y = tu.types[b >>> 2];
  steps.secondTypeIsNews ||=
    y.kind === KARRAY
      ? y.len >= 0n && x.len !== y.len
      : y.kind === KFUNC
        ? (x.fl & TF_OLD) !== 0 || x.len !== y.len
        : !(x.kind === y.kind && x.fl === y.fl && x.align === y.align);
  if (!stepsTake(steps) || ((x.fl ^ y.fl) & TF_ATOMIC) !== 0) return false;
  if ((x.kind === KARRAY || x.kind === KVLA) && (y.kind === KARRAY || y.kind === KVLA)) {
    const len = (it: Type): i64 => {
      if (it.kind === KVLA) return -1n;
      return it.len;
    };
    return (len(x) < 0n || len(y) < 0n || x.len === y.len) && alike(tu, (x.base | (a & 3)) >>> 0, (y.base | (b & 3)) >>> 0, steps);
  }
  if ((a & 3) !== (b & 3) && x.kind !== KFUNC) return false;
  if (x.kind !== y.kind) return (x.fl & y.fl & TF_ENUM) !== 0 && x.origin === y.origin;
  switch (x.kind) {
    case KPTR: {
      return ((x.fl ^ y.fl) & (TF_BLOCK | TF_NULLPTR)) === 0 && alike(tu, x.base, y.base, steps);
    }
    case KVECTOR: {
      return x.len === y.len && alike(tu, x.base, y.base, steps);
    }
    case KHALF:
    case KCOMPLEX: {
      return x.base === y.base;
    }
    case KSTRUCT:
    case KUNION: {
      return x.origin === y.origin || areDefinedAlike(tu, x, y, steps);
    }
    case KFUNC: {
      let holds = ((x.fl ^ y.fl) & TF_AS_ON_WINDOWS) === 0 && alike(tu, (x.base & 0xfffffffc) >>> 0, (y.base & 0xfffffffc) >>> 0, steps);
      if (holds) {
        const x3 = x.fl & TF_OLD;
        const x4 = y.fl & TF_OLD;
        holds =
          x3 === 0 && x4 === 0
            ? x.fl === y.fl && takeAlike(tu, x, y, steps)
            : x3 === 0
              ? goesWithPrototype(tu, y, x, steps)
              : x4 === 0
                ? goesWithPrototype(tu, x, y, steps)
                : true;
      }
      return holds;
    }
    default: {
      return (x.fl & y.fl & TF_ENUM) === 0 || x.origin === y.origin || hasSameTag(x, y);
    }
  }
}

export function takeAlike(tu: Tu, x: Type, y: Type, steps: Steps): boolean {
  let holds = x.nall === y.nall;
  if (holds) {
    const end = x.nall;
    holds = allFrom(0, end, i => {
      const p = withoutAtomic(tu, tu.params[x.first + i].ty);
      const q = withoutAtomic(tu, tu.params[y.first + i].ty);
      return (
        alike(tu, p, q, steps) ||
        standsFor(tu, p, q, steps) ||
        standsFor(tu, q, p, steps) ||
        ((x.fl & TF_OLD) !== 0 && mayBePassedFor(tu, p, q, steps))
      );
    });
  }
  return holds;
}

/** To a parameter of a definition in the old style. */
export function mayBePassedFor(tu: Tu, parameter: u32, ty: u32, steps: Steps): boolean {
  "use cold";
  const x = tu.types[parameter >>> 2];
  const y = tu.types[ty >>> 2];
  if (x.kind === KPTR && y.kind === KPTR) return alike(tu, (x.base | 3) >>> 0, (y.base | 3) >>> 0, steps);
  return alike(tu, promoted(tu, parameter), ty, steps);
}

/** A transparent union for any of its members. */
export function standsFor(tu: Tu, union: u32, ty: u32, steps: Steps): boolean {
  "use cold";
  const t = tu.types[union >>> 2];
  const end = t.first + t.n;
  return (
    t.kind === KUNION &&
    (t.fl & TF_TRANSPARENT) !== 0 &&
    anyFrom(t.first, end, i => {
      const it = (tu.members[i].ty & 0xfffffffc) >>> 0;
      return alike(tu, it, ty, steps);
    })
  );
}

/** As an argument for which there is no parameter. */
export function promoted(tu: Tu, ty: u32): u32 {
  const x = kind(tu, ty);
  switch (x) {
    case 1:
    case 2:
    case 3:
    case 4:
    case 5:
    case 6: {
      return T_INT;
    }
    case KFLOAT: {
      return T_DOUBLE;
    }
    default: {
      return ty;
    }
  }
}

export function goesWithPrototype(tu: Tu, old: Type, prototype: Type, steps: Steps): boolean {
  "use cold";
  if (old.nall !== 0) return takeAlike(tu, old, prototype, steps);
  const end = prototype.n;
  return (
    (prototype.fl & TF_VARIADIC) === 0 &&
    allFrom(0, end, i => {
      const it = tu.params[prototype.first + i].ty;
      return promoted(tu, it) === it;
    })
  );
}

export function areDefinedAlike(tu: Tu, x: Type, y: Type, steps: Steps): boolean {
  "use cold";
  if (!hasSameTag(x, y) || x.size < 0n || !(x.size === y.size && x.align === y.align && x.n === y.n)) return false;
  const x2 = x.origin;
  const x3 = y.origin;
  if (steps.structuresCompared.some(other => other[0] === x2 && other[1] === x3)) return true;
  steps.structuresCompared.push([x.origin, y.origin]);
  const from = x.first;
  const to = from + x.n;
  const from2 = y.first;
  const to2 = from2 + y.n;
  let found: boolean = true;
  for (let i = from; i < to; i++) {
    const p = tu.members[i];
    const place = (m: TypesMember): [u32, u32, u8, u8, boolean] => [m.name, m.off, m.bfo, m.bfw, m.isBf];
    let found2: boolean = false;
    for (let i2 = from2; i2 < to2; i2++) {
      const item = tu.members[i2];
      const pair: [u32, u32, u8, u8, boolean] = place(p);
      const pair2: [u32, u32, u8, u8, boolean] = place(item);
      if (!(pair[0] === pair2[0] && pair[1] === pair2[1] && pair[2] === pair2[2] && pair[3] === pair2[3] && pair[4] === pair2[4])) continue;
      if (alike(tu, p.ty, item.ty, steps)) {
        found2 = true;
        break;
      }
    }
    if (!found2) {
      found = false;
      break;
    }
  }
  return found;
}

/** The length of an array that is computed goes into it. */
export function isVariablyModified(tu: Tu, ty: u32): boolean {
  for (;;) {
    const x2 = kind(tu, ty);
    if (!(x2 === KPTR || x2 === KARRAY || x2 === KFUNC)) break;
    ty = tu.types[ty >>> 2].base;
  }
  return kind(tu, ty) === KVLA;
}
