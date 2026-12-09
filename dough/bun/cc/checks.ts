// Made by tools/from-rust/cc.sh.
import { bitOf, ch, int, latin1, u64 } from "dough";
import { truncate } from "../rust/core.ts";
import { utf8Of } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { appendPart, at4, sortPart } from "../rust/lists.ts";
import { isPowerOfTwo } from "../rust/integers.ts";
import { A_NO_TYPE, A_THREAD, DECLARATION_OF_MOST_BYTES } from "./constants.ts";
import {
  IDENT,
  KARRAY,
  KCOMPLEX,
  KFUNC,
  KHALF,
  KPTR,
  KSTRUCT,
  KUNION,
  KVECTOR,
  KVLA,
  K_CHAR,
  K_DOUBLE,
  K_EXTERN,
  K_INT,
  K_INT128,
  K_LONG,
  K_STATIC,
  K_TYPEDEF,
  K_VOID,
} from "./constants-2.ts";
import { Q_CONST, SF_SAW_EXTERN, SF_STATIC, SIGNS, SIZES, SY_BUILTIN, SY_GLOBAL } from "./constants-3.ts";
import {
  SY_TLS,
  SY_TYPEDEF,
  TF_AS_ON_WINDOWS,
  TF_ATOMIC,
  TF_BLOCK,
  TF_ENUM,
  TF_HAS_CONST,
  TF_NULLPTR,
  TF_OLD,
  TF_VARIADIC,
  T_INT,
  T_VOID,
} from "./constants-4.ts";
import { AtKind, Attr } from "./records.ts";
import { Ex, ExKind } from "./records-2.ts";
import { FnIr } from "./records-3.ts";
import { Places } from "./records-5.ts";
import { Spec, Sym } from "./records-6.ts";
import { Tu, TypesMember } from "./records-7.ts";
import { BASIC, LAST_QUALIFIERS, QUALIFIERS } from "./tables-2.ts";
import { tokK, tokV } from "./lex.ts";
import { name } from "./lex-2.ts";
import { lastPredefined } from "./intrinsic.ts";
import { err, errAt } from "./pp.ts";
import { exIsOnlyValue } from "./expr.ts";
import { qualifiersOfElements } from "./decl-4.ts";
import { x } from "./x64-2.ts";
import { compatible, isRecord, isVariablyModified, kind } from "./types.ts";
import { lookup, visibleFrom } from "./unit.ts";

export function checksOne(k: u8): u32 {
  return (1 << (k - K_VOID)) >>> 0;
}

/** Of a set of keywords from `void` on. */
export function goTogether(keywords: u32, longs: u32): boolean {
  const it = (keywords & ~(SIGNS | SIZES)) >>> 0;
  let allowed: u32;
  if (it === 0 || it === checksOne(K_INT)) {
    allowed = SIGNS | SIZES;
  } else if (it === checksOne(K_CHAR) || it === checksOne(K_INT128)) {
    allowed = SIGNS;
  } else if (it === checksOne(K_DOUBLE) && longs < 2) {
    allowed = checksOne(K_LONG);
  } else if (isPowerOfTwo(it)) {
    allowed = 0;
  } else {
    return false;
  }
  const modifiers = keywords & (SIGNS | SIZES);
  return (modifiers & ~allowed) === 0 && (modifiers & SIGNS) !== SIGNS && (modifiers & SIZES) !== SIZES && longs <= 2;
}

export function mayBeRepeated(k: u8): boolean {
  return (checksOne(k) & (SIGNS | SIZES)) !== 0;
}

/** As in a cast, and in quotes. */
export function spellType(tu: Tu, ty: u32): string {
  "use cold";
  return `"${declarationOf(tu, ty, 0)}"`;
}

export function declarationOf(tu: Tu, ty: u32, depth: u32): string {
  let inner: string = "";
  while (inner.length < DECLARATION_OF_MOST_BYTES && depth < 3) {
    const t = tu.types[ty >>> 2];
    const qualifiers = at4(QUALIFIERS, ty & 3);
    const tagged = (keyword: string): string => {
      if (t.len === 0n) {
        return `${keyword} {...}`;
      }
      const tag = t.len;
      return `${keyword} ${latin1(name(tu, int(tag & 0xffffffffn)))}`;
    };
    let name2: string;
    matched: {
      switch (t.kind) {
        case KPTR: {
          if ((t.fl & TF_NULLPTR) !== 0) {
            name2 = "nullptr_t";
            break matched;
          }
          const sign = (t.fl & TF_BLOCK) !== 0 ? ch("^") : ch("*");
          const last = inner === "" ? at4(LAST_QUALIFIERS, ty & 3) : qualifiers;
          inner = `${utf8Of(sign)}${last}${inner}`;
          const x2 = kind(tu, t.base);
          if (x2 === KARRAY || x2 === KVLA || x2 === KFUNC) {
            inner = `(${inner})`;
          }
          ty = t.base;
          continue;
        }
        case KARRAY:
        case KVLA: {
          let x: string;
          if (t.kind === KVLA) {
            x = "[*]";
          } else if (t.len < 0n) {
            x = "[]";
          } else {
            const len = t.len;
            x = `[${len}]`;
          }
          inner += x;
          ty = (t.base | (ty & 3)) >>> 0;
          continue;
        }
        case KFUNC: {
          const from = t.first;
          const to = from + Math.min(t.n, 20);
          const all: Gc<string[]> = [];
          for (let i = from; i < to; i++) {
            all.push(declarationOf(tu, tu.params[i].ty, depth + 1));
          }
          if ((t.fl & TF_VARIADIC) !== 0) all.push("...");
          if ((t.fl & (~TF_AS_ON_WINDOWS & 255)) === 0 && t.n === 0) all.push("void");
          const more = `(${all.join(", ")})`;
          inner += more;
          if ((t.fl & TF_AS_ON_WINDOWS) !== 0) inner += " __attribute__((ms_abi))";
          ty = t.base;
          continue;
        }
        case KSTRUCT: {
          name2 = tagged("struct");
          break matched;
        }
        case KUNION: {
          name2 = tagged("union");
          break matched;
        }
        case KVECTOR: {
          const element = declarationOf(tu, t.base, depth + 1);
          name2 = `${element} __attribute__((vector_size(${t.size})))`;
          break matched;
        }
        case KCOMPLEX: {
          name2 = `_Complex ${declarationOf(tu, t.base, depth + 1)}`;
          break matched;
        }
        case KHALF: {
          name2 = BASIC[t.base >>> 2];
          break matched;
        }
      }
      if ((t.fl & TF_ENUM) !== 0) {
        name2 = tagged("enum");
        break matched;
      }
      const kind2 = t.kind;
      name2 = BASIC[kind2];
    }
    const atomic = (t.fl & TF_ATOMIC) !== 0 ? "_Atomic " : "";
    const space = inner === "" || inner.startsWith(utf8Of(ch("["))) ? "" : " ";
    return `${qualifiers}${atomic}${name2}${space}${inner}`;
  }
  return "...";
}

export function errAbout(tu: Tu, message: string, ty: u32): FnIr {
  "use cold";
  return err(tu, `${message} ${spellType(tu, ty)}`);
}

export function errAboutEx(tu: Tu, message: string, ty: u32): Ex {
  "use cold";
  return err(tu, `${message} ${spellType(tu, ty)}`);
}

export function errAboutPlaces(tu: Tu, message: string, ty: u32): Places {
  "use cold";
  return err(tu, `${message} ${spellType(tu, ty)}`);
}

export function errAboutTrue(tu: Tu, message: string, ty: u32): void {
  "use cold";
  return err(tu, `${message} ${spellType(tu, ty)}`);
}

export function errAboutTypesMember(tu: Tu, message: string, ty: u32): TypesMember {
  "use cold";
  return err(tu, `${message} ${spellType(tu, ty)}`);
}

export function errAboutU32(tu: Tu, message: string, ty: u32): u32 {
  "use cold";
  return err(tu, `${message} ${spellType(tu, ty)}`);
}

export function errAboutWide(tu: Tu, message: string, ty: u32): Wide {
  "use cold";
  return err(tu, `${message} ${spellType(tu, ty)}`);
}

export function invalidOperands(tu: Tu, operator: string, l: u32, r: u32): Ex {
  "use cold";
  const l2 = spellType(tu, l);
  const r2 = spellType(tu, r);
  return err(tu, `invalid operands of ${operator}: ${l2} and ${r2}`);
}

export function invalidOperandsU32(tu: Tu, operator: string, l: u32, r: u32): u32 {
  "use cold";
  const l2 = spellType(tu, l);
  const r2 = spellType(tu, r);
  return err(tu, `invalid operands of ${operator}: ${l2} and ${r2}`);
}

export function badConversion(tu: Tu, from: u32, to: u32): Ex {
  "use cold";
  const from2 = spellType(tu, from);
  const to2 = spellType(tu, to);
  return err(tu, `cannot convert ${from2} to ${to2}`);
}

export function badConversionU32(tu: Tu, from: u32, to: u32): u32 {
  "use cold";
  const from2 = spellType(tu, from);
  const to2 = spellType(tu, to);
  return err(tu, `cannot convert ${from2} to ${to2}`);
}

export function unknownType(tu: Tu, name2: u64): void {
  "use cold";
  const message = `${latin1(name(tu, tokV(name2)))} is not the name of a type`;
  return errAt(tu, { kind: AtKind.Previous, value: name2 }, message);
}

export function unknownTypeSpec(tu: Tu, name2: u64): Spec {
  "use cold";
  const message = `${latin1(name(tu, tokV(name2)))} is not the name of a type`;
  return errAt(tu, { kind: AtKind.Previous, value: name2 }, message);
}

export function unknownTypeU32(tu: Tu, name2: u64): u32 {
  "use cold";
  const message = `${latin1(name(tu, tokV(name2)))} is not the name of a type`;
  return errAt(tu, { kind: AtKind.Previous, value: name2 }, message);
}

/** Where nothing has been read of a type. */
export function typeExpected(tu: Tu): u32 {
  "use cold";
  const x = tokK(tu.tok);
  if (x === IDENT) return unknownTypeU32(tu, tu.tok);
  return err(tu, "type expected");
}

/** Where nothing has been read of a type. */
export function typeExpectedSpec(tu: Tu): Spec {
  "use cold";
  const x = tokK(tu.tok);
  if (x === IDENT) return unknownTypeSpec(tu, tu.tok);
  return err(tu, "type expected");
}

export function redefinition(tu: Tu, name2: u32): void {
  "use cold";
  return err(tu, `redefinition of ${latin1(name(tu, name2))}`);
}

export function redefinitionBoolean(tu: Tu, name2: u32): boolean {
  "use cold";
  return err(tu, `redefinition of ${latin1(name(tu, name2))}`);
}

export function redefinitionU32(tu: Tu, name2: u32): u32 {
  "use cold";
  return err(tu, `redefinition of ${latin1(name(tu, name2))}`);
}

export function conflictingTypes(tu: Tu, name2: u32, former: u32, ty: u32): void {
  "use cold";
  const name3 = latin1(name(tu, name2));
  const former2 = spellType(tu, former);
  const ty2 = spellType(tu, ty);
  return err(tu, `${name3} has been declared as ${former2}, not ${ty2}`);
}

export function conflictingTypesBoolean(tu: Tu, name2: u32, former: u32, ty: u32): boolean {
  "use cold";
  const name3 = latin1(name(tu, name2));
  const former2 = spellType(tu, former);
  const ty2 = spellType(tu, ty);
  return err(tu, `${name3} has been declared as ${former2}, not ${ty2}`);
}

export function differs(tu: Tu, name2: u32, how: string): void {
  "use cold";
  const name3 = latin1(name(tu, name2));
  return err(tu, `${name3} is ${how} in one declaration, and not in another`);
}

/** The symbol, if the program has declared the name in this scope. */
export function declaredHere(tu: Tu, name: u32): Sym | null {
  "use inline";
  const s = tu.syms[lookup(tu, name)].copy();
  const isGiven = s.kind === SY_BUILTIN || (s.kind === SY_TYPEDEF && s.v !== 0);
  return s.depth === tu.depth && s.kind !== 0 && !isGiven ? s.copy() : null;
}

export function requireNewName(tu: Tu, name: u32): void {
  "use inline";
  const x: Sym | null = declaredHere(tu, name);
  if (x !== null) {
    redefinition(tu, name);
    return;
  }
}

/** For other compilers some of these are names like any other. */
export function isPredefined(tu: Tu, name: u32): boolean {
  "use cold";
  return lookup(tu, name) <= lastPredefined(tu);
}

/** False if it is no news. */
export function checkTypedef(tu: Tu, name: u32, ty: u32): boolean {
  const s: Sym | null = declaredHere(tu, name);
  if (s !== null && (s.kind !== SY_TYPEDEF || isVariablyModified(tu, ty))) return redefinitionBoolean(tu, name);
  if (s !== null && !agree(tu, s.ty, ty)) {
    const x = isPredefined(tu, name);
    if (x) return true;
    return conflictingTypesBoolean(tu, name, s.ty, ty);
  }
  return s === null || tu.depth !== 0;
}

/** The types of two declarations of a name. */
export function agree(tu: Tu, former: u32, ty: u32): boolean {
  if (compatible(tu, former, ty)) return true;
  return false;
}

/** Ahead of `declare_global`. */
export function checkGlobal(tu: Tu, name: u32, ty: u32, storage: u8, at: Attr): void {
  const isThreadLocal = (at.fl & A_THREAD) !== 0;
  const s: Sym | null = declaredHere(tu, name);
  if (s !== null && (!(s.kind === SY_GLOBAL || s.kind === SY_TLS) || hasNoLinkage(tu, s)) && !isPredefined(tu, name)) {
    redefinition(tu, name);
    return;
  }
  let s2: u32 = lookup(tu, name);
  for (;;) {
    const x2 = tu.syms[s2].kind;
    if (!(!(x2 === 0 || x2 === SY_GLOBAL || x2 === SY_TLS) || hasNoLinkage(tu, tu.syms[s2]))) break;
    s2 = visibleFrom(tu, tu.syms[s2].prev);
  }
  const s3 = tu.syms[s2].copy();
  if (s3.kind === 0) return;
  if (!agree(tu, s3.ty, ty) && !differByImplicitInt(tu, s3, ty, at)) {
    conflictingTypes(tu, name, s3.ty, ty);
    return;
  }
  if (isThreadLocal !== (s3.kind === SY_TLS)) {
    differs(tu, name, "thread-local");
    return;
  }
  const takesOver = storage === K_EXTERN || kind(tu, ty) === KFUNC;
  const isStatic = storage === K_STATIC || (takesOver && (s3.fl & SF_STATIC) !== 0);
  if (isStatic !== ((s3.fl & SF_STATIC) !== 0) && !tu.declaredInline.includes(name)) {
    differs(tu, name, "static");
    return;
  }
}

/** From `void`, which GCC lets pass. */
export function differByImplicitInt(tu: Tu, former: Sym, ty: u32, at: Attr): boolean {
  "use cold";
  const x = tu.types[former.ty >>> 2];
  const y = tu.types[ty >>> 2];
  return (
    x.kind === KFUNC &&
    y.kind === KFUNC &&
    (x.base === T_VOID && y.base === T_INT
      ? (at.fl & A_NO_TYPE) !== 0
      : x.base === T_INT && y.base === T_VOID && x.fl === TF_OLD && former.depth !== 0)
  );
}

export function hasNoLinkage(tu: Tu, s: Sym): boolean {
  return s.depth !== 0 && (s.fl & (SF_STATIC | SF_SAW_EXTERN)) === SF_STATIC;
}

export function checkMembers(tu: Tu, record: u32): void {
  const t = tu.types[record >>> 2].copy();
  const from = t.first;
  const to = from + t.n;
  const isFlexible = (it: TypesMember): boolean => kind(tu, it.ty) === KARRAY && tu.types[it.ty >>> 2].len < 0n;
  let holds = t.kind === KSTRUCT;
  if (holds) {
    let found: boolean = false;
    let count = 0;
    for (let i = to - 1; i >= from; i--) {
      if (!(count++ >= 1)) continue;
      if (isFlexible(tu.members[i])) {
        found = true;
        break;
      }
    }
    holds = found;
  }
  if (holds) return err(tu, "only the last member may be an array without a size");
  const base = tu.args.length;
  appendPart(tu.args, tu.memberNames, t.first, t.first + t.nall);
  requireDifferentNames(tu, base, "members");
}

export function checkParameters(tu: Tu, first: u32): void {
  const base = tu.args.length;
  for (let i = first; i < tu.paramStack.length; i++) {
    const it = tu.paramStack[i];
    tu.args.push(it.name);
  }
  requireDifferentNames(tu, base, "parameters");
}

/** They lie on `args` from `base` on, and are taken off. */
export function requireDifferentNames(tu: Tu, base: u32, of: string): void {
  sortPart(tu.args, base, tu.args.length, (x, y) => (x < y ? -1 : bitOf(x > y)));
  const count = Math.max(tu.args.length - base + 1 - 2, 0);
  let found: [u32, u32] | null = null;
  for (let i = 0; i < count; i++) {
    const from = base + i;
    const a = tu.args[from];
    const b = tu.args[from + 1];
    if (a === b && a !== 0) {
      found = [tu.args[base + i], tu.args[base + i + 1]];
      break;
    }
  }
  const twice: u32 | null = found !== null ? found[0] : null;
  truncate(tu.args, base);
  if (twice !== null) {
    return err(tu, `two ${of} are named ${latin1(name(tu, twice))}`);
  }
}

export function hasConstantParts(tu: Tu, ty: u32): boolean {
  return (qualifiersOfElements(tu, ty) & Q_CONST) !== 0 || (isRecord(tu, ty) && (tu.types[ty >>> 2].fl & TF_HAS_CONST) !== 0);
}

export function requireModifiable(tu: Tu, l: Ex): void {
  "use inline";
  if (
    ((l.k === ExKind.E_VAR && (l.ty & Q_CONST) !== 0) || (l.k === ExKind.E_MEM && hasConstantParts(tu, l.ty))) &&
    tu.builtinsBeingRead === 0
  ) {
    errAboutTrue(tu, "cannot assign to", l.ty);
    return;
  }
  if (l.k === ExKind.E_MEM && exIsOnlyValue(l)) return err(tu, "lvalue required");
}

export function checkStorageOfLocal(tu: Tu, s: Spec, ty: u32): void {
  const lasts = s.storage === K_STATIC || s.storage === K_EXTERN;
  const x = kind(tu, ty);
  if (s.storage === K_TYPEDEF) return;
  let message: string;
  if (x === KFUNC && s.storage !== 0 && s.storage !== K_EXTERN) {
    message = "a function that is declared in a block has to be extern";
  } else if (x === KVLA && lasts) {
    message = "an array of variable length cannot be static or extern";
  } else if ((s.at.fl & A_THREAD) !== 0 && !lasts) {
    message = "a thread-local variable in a block has to be static or extern";
  } else {
    return;
  }
  return err(tu, message);
}
