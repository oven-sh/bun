// Made by tools/from-rust/cc.sh.
import { bitOf, ch, i64, int, latin1, popcount64, u64, wrapU64 } from "dough";
import { unreachable } from "../rust/core.ts";
import { NOTHING, isAsciiDigit, isText, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { ctz32 } from "../rust/numbers.ts";
import { Buf, concat } from "./own/buf.ts";
import { stripPrefix, stripPrefixBytes, stripSuffix, twoBytes } from "../rust/buf.ts";
import { maxI64, parseU16 } from "../rust/integers.ts";
import {
  ATTR0,
  AT_ALIAS,
  AT_ALIGN,
  AT_ALIGNED,
  AT_ALLOCATE,
  AT_ALWAYS_INLINE,
  AT_CLEANUP,
  AT_COLD,
  AT_CONSTRUCTOR,
  AT_DESTRUCTOR,
  AT_EXT_VECTOR,
  AT_GCC_STRUCT,
  AT_GNU_INLINE,
  AT_HOT,
  AT_MAY_ALIAS,
  AT_MODE,
  AT_MS_ABI,
  AT_MS_STRUCT,
  AT_NAKED,
  AT_NEEDS_AVX,
  AT_NEON_POLYVECTOR,
  AT_NEON_VECTOR,
  AT_NOINLINE,
  AT_NOIPA,
  AT_NORETURN,
  AT_OPTIMIZE,
  AT_OPTNONE,
  AT_PACKED,
  AT_PTR32,
  AT_PURE,
  AT_SECTION,
  AT_SELECTANY,
  AT_SSO,
  AT_SYSV_ABI,
  AT_TARGET,
  AT_THREAD,
  AT_TRANSPARENT,
  AT_TWICE,
  AT_USED,
  AT_VECTOR_SIZE,
  AT_VISIBILITY,
  AT_WEAK,
  AT_WEAKREF,
  A_ALWAYS_INLINE,
  A_COLD,
  A_CONSTRUCTOR,
  A_COUNTS_ELEMENTS,
  A_DECLSPEC_ALIGN,
  A_DESTRUCTOR,
  A_GCC_STRUCT,
  A_GNU_INLINE,
  A_HIDDEN,
  A_HOT,
  A_MS_STRUCT,
  A_NAKED,
  A_NEEDS_AVX,
  A_NOINLINE,
  A_NORETURN,
  A_PACKED,
  A_PTR32,
  A_PURE,
  A_SPREADS,
  A_THREAD,
  A_TRANSPARENT,
  A_TWICE,
  A_USED,
  A_VISIBLE,
  A_WEAK,
  A_WEAKREF,
  COLON,
} from "./constants.ts";
import {
  EOF,
  IDENT,
  KARRAY,
  KCOMPLEX,
  KFUNC,
  KPTR,
  KVLA,
  KW0,
  K_ATTRIBUTE,
  K_LAST_TYPE,
  K_NORETURN,
  LB,
  LEX_COMMA,
  LP,
} from "./constants-2.ts";
import { MODE_OF_CALLS, MODE_OF_FLOAT, MODE_OF_VECTOR, M_ALIKE, M_MAY_ALIAS, RB, RP, STR } from "./constants-3.ts";
import {
  SY_TYPEDEF,
  TF_AS_ON_WINDOWS,
  TF_ATOMIC,
  TF_BLOCK,
  TF_SPREADS,
  T_FLOAT,
  T_HALF,
  T_I128,
  T_INT,
  T_SCHAR,
  T_SHORT,
} from "./constants-4.ts";
import { Attr } from "./records.ts";
import { Convention, DeclSectionKind } from "./records-2.ts";
import type { DeclSection } from "./records-2.ts";
import { Tu } from "./records-7.ts";
import { BYTES_20, BYTES_2E_CTORS, BYTES_2E_DTORS, BYTES_2E_FINI__ARRAY, BYTES_2E_INIT__ARRAY } from "./literals.ts";
import { BYTES_NOIPA, BYTES_O0 } from "./literals-2.ts";
import { identLengthOfName, tokK, tokV } from "./lex.ts";
import { internStr, name } from "./lex-2.ts";
import { sectionNamed } from "./object-sets.ts";
import { vectorOf } from "./vector.ts";
import { complexOf } from "./complex.ts";
import { err } from "./pp.ts";
import { attributeNamed } from "./more.ts";
import { stringBytes } from "./expr-5.ts";
import { constInt } from "./expr-6.ts";
import { alignment } from "./decl-3.ts";
import { arrayOf, atomicType, cloneType, isRecord, isUnsigned, ptrTo } from "./types.ts";
import { checkDepth, eat, expect, identifier, identifierOrKeyword, lookup, next, peek } from "./unit.ts";

export function attrDefault(): Attr {
  return new Attr(0, 0, 0, 0, 0, null, 0, 0, 0, null, 0);
}

export function declSectionNamed(name: Bytes): DeclSection {
  const number = (digits: Bytes): u16 | null => parseU16(latin1(digits), 10);
  const priority = (array: Bytes, older: Bytes): u16 | null => {
    const x: Bytes | null = stripPrefixBytes(name, array);
    const x2: Bytes | null = stripPrefixBytes(name, older);
    if ((x !== null && x.length === 0) || (x2 !== null && x2.length === 0)) return 0xffff;
    if (x !== null && x.length >= 1 && x[0] === ch(".")) {
      const digits: Bytes = x.subarray(1);
      return number(digits);
    }
    if (x2 !== null && x2.length >= 1 && x2[0] === ch(".")) {
      const digits: Bytes = x2.subarray(1);
      const x3: u16 | null = number(digits);
      return x3 !== null ? ~x3 & 0xffff : null;
    }
    return null;
  };
  if (
    name.length >= 8 &&
    name[0] === ch(".") &&
    name[1] === ch("C") &&
    name[2] === ch("R") &&
    name[3] === ch("T") &&
    name[4] === ch("$") &&
    name[5] === ch("X")
  ) {
    const kind = name[6];
    const order = name[7];
    if (kind === ch("I")) {
      return { kind: DeclSectionKind.OfConstructors, value: 0 };
    }
    if (kind === ch("C") && order < ch("U")) {
      return { kind: DeclSectionKind.OfConstructors, value: 1 };
    }
    if (kind === ch("C")) {
      return { kind: DeclSectionKind.OfConstructors, value: 0xffff };
    }
    if (kind === ch("P")) {
      return { kind: DeclSectionKind.OfDestructors, value: 1 };
    }
    if (kind === ch("T")) {
      return { kind: DeclSectionKind.OfDestructors, value: 0 };
    }
    if (kind === ch("L")) {
      return { kind: DeclSectionKind.OfCallbacksForThreads, value: order };
    }
    return { kind: DeclSectionKind.Other };
  }
  if (isText(name, ".preinit_array")) {
    return { kind: DeclSectionKind.OfConstructors, value: 0 };
  }
  if (startsWithText(name, "__DATA,__mod_init_func")) {
    return { kind: DeclSectionKind.OfConstructors, value: 0xffff };
  }
  if (startsWithText(name, "__DATA,__mod_term_func")) {
    return { kind: DeclSectionKind.OfDestructors, value: 0xffff };
  }
  const x: u16 | null = priority(BYTES_2E_INIT__ARRAY, BYTES_2E_CTORS);
  let x2: DeclSection | null;
  if (x !== null) {
    x2 = { kind: DeclSectionKind.OfConstructors, value: x };
  } else {
    const x3: u16 | null = priority(BYTES_2E_FINI__ARRAY, BYTES_2E_DTORS);
    x2 = x3 !== null ? { kind: DeclSectionKind.OfDestructors, value: x3 } : null;
  }
  return x2 !== null ? x2 : { kind: DeclSectionKind.Other };
}

export function isKnownVendor(name: Bytes): boolean {
  if (isText(name, "gnu") || isText(name, "__gnu__") || isText(name, "clang") || isText(name, "_Clang")) return true;
  return false;
}

/** What `__has_c_attribute` comes to. */
export function versionOfAttribute(tu: Tu, vendor: u32 | null, id: u32): u32 {
  if (vendor !== null) return bitOf(isKnownVendor(name(tu, vendor)) && knowsAttribute(tu, id));
  const name2: Bytes = name(tu, id);
  const x: Bytes | null = stripPrefix(name2, "__");
  const bare: Bytes | null = x !== null ? stripSuffix(x, "__") : null;
  const x2: Bytes = bare ?? name2;
  const isStandard =
    isText(x2, "deprecated") ||
    isText(x2, "fallthrough") ||
    isText(x2, "maybe_unused") ||
    isText(x2, "nodiscard") ||
    isText(x2, "noreturn") ||
    isText(x2, "_Noreturn") ||
    isText(x2, "reproducible") ||
    isText(x2, "unsequenced");
  return bitOf(isStandard) * 0x31647;
}

export function knowsAttribute(tu: Tu, id: u32): boolean {
  const s = tu.idents[id].special;
  return (s >= ATTR0 && s < AT_SSO) || (tu.g.lazy && attributeNamed(name(tu, id)) !== 0);
}

export function startsType(tu: Tu, t: u64): boolean {
  "use inline";
  if (tokK(t) === IDENT) return tu.syms[lookup(tu, tokV(t))].kind === SY_TYPEDEF;
  const x = tokK(t);
  return x >= KW0 && x <= K_LAST_TYPE;
}

export function skipParens(tu: Tu): void {
  let depth: i32 = 0;
  for (;;) {
    const x = tokK(tu.tok);
    switch (x) {
      case LP: {
        depth++;
        break;
      }
      case RP: {
        depth--;
        break;
      }
      case EOF: {
        return err(tu, "unexpected end");
      }
    }
    next(tu);
    if (depth === 0) return;
  }
}

export function stringIdent(tu: Tu): u32 {
  const b = new Buf();
  stringBytes(tu, b);
  b.length > 0 ? b.pop() : null;
  return internStr(tu, b.bytes());
}

export function attributes(tu: Tu, at: Attr): void {
  "use noinline";
  for (;;) {
    if (tokK(tu.tok) === LB && tokK(peek(tu)) === LB) {
      next(tu);
      standardAttributes(tu, at);
      continue;
    }
    if (tokK(tu.tok) !== K_ATTRIBUTE) return;
    const word = tokV(tu.tok);
    const isDeclspec = identLengthOfName(tu.idents[word]) === 10 && isText(name(tu, word), "__declspec");
    next(tu);
    expect(tu, LP);
    if (!isDeclspec) expect(tu, LP);
    while (tokK(tu.tok) !== RP) {
      if (!eat(tu, LEX_COMMA)) {
        const name2 = identifierOrKeyword(tu);
        next(tu);
        if (tu.g.lazy && tu.idents[name2].special === 0) at.more |= attributeNamed(name(tu, name2));
        attribute(tu, tu.idents[name2].special, isDeclspec, at);
        if (!isDeclspec && tokK(tu.tok) !== RP) expect(tu, LEX_COMMA);
      }
    }
    next(tu);
    if (!isDeclspec) expect(tu, RP);
  }
}

/** From the second bracket on. */
export function standardAttributes(tu: Tu, at: Attr): void {
  "use cold";
  next(tu);
  while (tokK(tu.tok) !== RB) {
    if (eat(tu, LEX_COMMA)) continue;
    const first = identifierOrKeyword(tu);
    const isKeyword = tokK(tu.tok) === K_NORETURN;
    const x2 = tu.idents[first].special;
    let sp: u8 = x2 === AT_NORETURN ? AT_NORETURN : isKeyword ? AT_NORETURN : 0;
    next(tu);
    if (eat(tu, COLON)) {
      expect(tu, COLON);
      const name2 = identifierOrKeyword(tu);
      next(tu);
      if (isKnownVendor(name(tu, first))) sp = tu.idents[name2].special;
    }
    attribute(tu, sp, false, at);
  }
  next(tu);
  expect(tu, RB);
}

/** The name has been read. */
export function attribute(tu: Tu, sp: u8, isDeclspec: boolean, at: Attr): void {
  matched: {
    switch (sp) {
      case AT_ALIGNED:
      case AT_ALIGN: {
        at.fl = (at.fl | (isDeclspec ? A_DECLSPEC_ALIGN : 0)) >>> 0;
        let n: u32 = 16;
        if (eat(tu, LP)) {
          n = alignment(tu);
          expect(tu, RP);
        }
        at.align = Math.max(at.align, n);
        break matched;
      }
      case AT_PACKED: {
        at.fl = (at.fl | A_PACKED) >>> 0;
        break matched;
      }
      case AT_NORETURN: {
        at.fl = (at.fl | A_NORETURN) >>> 0;
        break matched;
      }
      case AT_ALWAYS_INLINE: {
        at.fl = (at.fl | A_ALWAYS_INLINE) >>> 0;
        break matched;
      }
      case AT_NOINLINE: {
        at.fl = (at.fl | A_NOINLINE) >>> 0;
        break matched;
      }
      case AT_NOIPA:
      case AT_OPTNONE: {
        at.fl = (at.fl | A_NOINLINE) >>> 0;
        addToTarget(tu, at, sp === AT_NOIPA ? BYTES_NOIPA : BYTES_O0);
        break matched;
      }
      case AT_WEAK: {
        at.fl = (at.fl | A_WEAK) >>> 0;
        break matched;
      }
      case AT_SELECTANY: {
        at.fl = (at.fl | A_WEAK) >>> 0;
        at.more = at.more | M_ALIKE;
        break matched;
      }
      case AT_THREAD: {
        at.fl = (at.fl | A_THREAD) >>> 0;
        break matched;
      }
      case AT_PTR32: {
        at.fl = (at.fl | A_PTR32) >>> 0;
        break matched;
      }
      case AT_NAKED: {
        at.fl = (at.fl | A_NAKED) >>> 0;
        break matched;
      }
      case AT_CONSTRUCTOR:
      case AT_DESTRUCTOR: {
        at.fl = (at.fl | (sp === AT_CONSTRUCTOR ? A_CONSTRUCTOR : A_DESTRUCTOR)) >>> 0;
        if (eat(tu, LP)) {
          const x = int(constInt(tu) & 0xffffn);
          at.priority = x !== 0 ? x : null;
          expect(tu, RP);
        }
        break matched;
      }
      case AT_TRANSPARENT: {
        at.fl = (at.fl | A_TRANSPARENT) >>> 0;
        break matched;
      }
      case AT_TWICE: {
        at.fl = (at.fl | A_TWICE) >>> 0;
        break matched;
      }
      case AT_GNU_INLINE: {
        at.fl = (at.fl | A_GNU_INLINE) >>> 0;
        break matched;
      }
      case AT_USED: {
        at.fl = (at.fl | A_USED) >>> 0;
        break matched;
      }
      case AT_COLD: {
        at.fl = (at.fl | A_COLD) >>> 0;
        break matched;
      }
      case AT_MAY_ALIAS: {
        at.more |= M_MAY_ALIAS;
        break matched;
      }
      case AT_PURE: {
        at.fl = (at.fl | A_PURE) >>> 0;
        break matched;
      }
      case AT_HOT: {
        at.fl = (at.fl | A_HOT) >>> 0;
        break matched;
      }
      case AT_VISIBILITY: {
        expect(tu, LP);
        const name2 = stringIdent(tu);
        const x: Bytes = name(tu, name2);
        const isHidden = isText(x, "hidden") || isText(x, "internal");
        at.fl = (at.fl | (isHidden ? A_HIDDEN : A_VISIBLE)) >>> 0;
        expect(tu, RP);
        break matched;
      }
      case AT_ALIAS: {
        expect(tu, LP);
        at.alias = stringIdent(tu);
        expect(tu, RP);
        break matched;
      }
      case AT_WEAKREF: {
        at.fl = (at.fl | A_WEAKREF) >>> 0;
        if (eat(tu, LP)) {
          at.alias = stringIdent(tu);
          expect(tu, RP);
        }
        break matched;
      }
      case AT_SECTION:
      case AT_ALLOCATE: {
        expect(tu, LP);
        const name2 = new Buf();
        stringBytes(tu, name2);
        name2.length > 0 ? name2.pop() : null;
        at.section = sectionNamed(tu.g.link, name2.bytes());
        expect(tu, RP);
        break matched;
      }
      case AT_CLEANUP: {
        expect(tu, LP);
        at.cleanup = identifier(tu);
        next(tu);
        expect(tu, RP);
        break matched;
      }
      case AT_MODE: {
        expect(tu, LP);
        const n = identifier(tu);
        const n2: Bytes = name(tu, n);
        let n3: Bytes = stripPrefix(n2, "__") ?? n2;
        const x = n3;
        if (x.length >= 1 && x[0] === ch("V")) {
          const rest: Bytes = x.subarray(1);
          let count = 0;
          for (const item of rest) {
            if (!isAsciiDigit(item)) break;
            count++;
          }
          at.sizeOfVector = parseU16(latin1(rest.subarray(0, count)), 10) ?? 0;
          at.fl = (at.fl | A_COUNTS_ELEMENTS) >>> 0;
          at.mode |= MODE_OF_VECTOR;
          n3 = rest.subarray(count);
        }
        let real: Bytes;
        const x2 = n3;
        if ((x2.length >= 3 && x2[0] === ch("C") && x2[2] === ch("I")) || (x2.length >= 2 && x2[1] === ch("C"))) {
          const size =
            x2.length >= 3 && x2[0] === ch("C") && x2[2] === ch("I") ? x2[1] : x2.length >= 2 && x2[1] === ch("C") ? x2[0] : unreachable();
          real = twoBytes(size, n3[0] === ch("C") ? ch("I") : ch("F"));
          n3 = real;
        }
        let x3: u8;
        if (n3.length >= 2 && n3[0] === ch("H") && n3[1] === ch("F")) {
          x3 = MODE_OF_FLOAT;
        } else if (n3.length >= 2 && n3[0] === ch("B") && n3[1] === ch("F")) {
          x3 = MODE_OF_FLOAT | 1;
        } else if (isText(n3, "fp16")) {
          x3 = MODE_OF_FLOAT | 2;
        } else if (n3.length >= 2 && n3[0] === ch("S") && n3[1] === ch("F")) {
          x3 = MODE_OF_FLOAT | 4;
        } else if (n3.length >= 2 && n3[0] === ch("D") && n3[1] === ch("F")) {
          x3 = MODE_OF_FLOAT | 8;
        } else if (n3.length >= 2 && n3[0] === ch("X") && n3[1] === ch("F")) {
          x3 = MODE_OF_FLOAT | 16;
        } else if (
          (n3.length >= 2 && n3[0] === ch("u") && n3[1] === ch("n")) ||
          (n3.length >= 2 && n3[0] === ch("l") && n3[1] === ch("i"))
        ) {
          x3 = 8;
        } else if (
          (n3.length >= 2 && n3[0] === ch("Q") && n3[1] === ch("I")) ||
          (n3.length >= 2 && n3[0] === ch("b") && n3[1] === ch("y"))
        ) {
          x3 = 1;
        } else if (n3.length >= 2 && n3[0] === ch("H") && n3[1] === ch("I")) {
          x3 = 2;
        } else if (n3.length >= 2 && n3[0] === ch("S") && n3[1] === ch("I")) {
          x3 = 4;
        } else if (
          (n3.length >= 2 && n3[0] === ch("D") && n3[1] === ch("I")) ||
          (n3.length >= 2 && n3[0] === ch("w") && n3[1] === ch("o")) ||
          (n3.length >= 2 && n3[0] === ch("p") && n3[1] === ch("o"))
        ) {
          x3 = 8;
        } else if (n3.length >= 2 && n3[0] === ch("T") && n3[1] === ch("I")) {
          x3 = 16;
        } else {
          return err(tu, "unsupported: mode");
        }
        at.mode |= x3;
        next(tu);
        expect(tu, RP);
        break matched;
      }
      case AT_VECTOR_SIZE:
      case AT_EXT_VECTOR:
      case AT_NEON_VECTOR:
      case AT_NEON_POLYVECTOR: {
        expect(tu, LP);
        const x = constInt(tu);
        if (!(x >= 0n && x <= 0xffffn)) return err(tu, "bad size of a vector");
        const size = int(x);
        at.sizeOfVector = size;
        at.mode |= MODE_OF_VECTOR;
        at.fl = (at.fl | ((bitOf(sp !== AT_VECTOR_SIZE) * A_COUNTS_ELEMENTS) | (bitOf(sp === AT_EXT_VECTOR) * A_SPREADS))) >>> 0;
        expect(tu, RP);
        break matched;
      }
      case AT_NEEDS_AVX: {
        at.fl = (at.fl | A_NEEDS_AVX) >>> 0;
        break matched;
      }
      case AT_TARGET:
      case AT_OPTIMIZE: {
        expect(tu, LP);
        const names = new Buf();
        while (tokK(tu.tok) !== RP) {
          if (tokK(tu.tok) === STR) {
            stringBytes(tu, names);
          } else {
            const text = `O${constInt(tu)} `;
            for (let i = 0; i < text.length; i++) {
              names.push(text.charCodeAt(i));
            }
          }
          eat(tu, LEX_COMMA);
        }
        addToTarget(tu, at, names.bytes());
        expect(tu, RP);
        break matched;
      }
      case AT_MS_STRUCT: {
        at.fl = (at.fl | A_MS_STRUCT) >>> 0;
        break matched;
      }
      case AT_GCC_STRUCT: {
        at.fl = (at.fl | A_GCC_STRUCT) >>> 0;
        break matched;
      }
      case AT_MS_ABI: {
        if (tu.convention === Convention.SystemV) {
          at.mode |= MODE_OF_CALLS;
          break matched;
        }
        break;
      }
      case AT_SYSV_ABI: {
        if (tu.convention === Convention.WindowsX64) return err(tu, "unsupported: the calling convention of another system");
        break;
      }
      case AT_SSO: {
        return err(tu, "unsupported: scalar_storage_order");
      }
    }
  }
  if (tokK(tu.tok) === LP) skipParens(tu);
}

export function addToTarget(tu: Tu, at: Attr, names: Bytes): void {
  const former: Bytes = at.target !== 0 ? name(tu, at.target) : NOTHING;
  at.target = internStr(tu, concat(former, BYTES_20, names).bytes());
}

/** To what a pointer points to, an array consists of or a function returns. */
export function applyMode(tu: Tu, ty: u32, at: Attr): u32 {
  "use cold";
  checkDepth(tu);
  const t = tu.types[ty >>> 2].copy();
  if ((at.mode & MODE_OF_CALLS) !== 0) {
    at.mode &= ~MODE_OF_CALLS & 255;
    const ty2 = at.mode !== 0 ? applyMode(tu, ty, at) : ty;
    return calledAsOnWindows(tu, ty2);
  }
  if ((at.mode & MODE_OF_VECTOR) !== 0 && t.kind >= KPTR && t.kind <= KFUNC && !isRecord(tu, ty)) {
    const base = applyMode(tu, t.base, at);
    let new_: u32;
    switch (t.kind) {
      case KPTR: {
        new_ = ptrTo(tu, base);
        break;
      }
      case KARRAY: {
        new_ = arrayOf(tu, base, t.len);
        break;
      }
      case KVLA: {
        return err(tu, "unsupported: this way to declare vectors");
      }
      default: {
        const function_ = cloneType(tu, ty);
        tu.types[function_ >>> 2].base = base;
        new_ = function_;
      }
    }
    return (new_ | (ty & 3)) >>> 0;
  }
  if (t.kind === KCOMPLEX) {
    const real = applyMode(tu, t.base, at);
    return (complexOf(tu, real) | (ty & 3)) >>> 0;
  }
  const old = at.mode;
  at.mode = 0;
  const u = bitOf(isUnsigned(tu, ty)) * 4;
  const float = old & (~MODE_OF_VECTOR & 255);
  let scalar: u32;
  switch (float) {
    case 0: {
      scalar = (ty & 0xfffffffc) >>> 0;
      break;
    }
    case 1: {
      scalar = T_SCHAR + u;
      break;
    }
    case 2: {
      scalar = T_SHORT + u;
      break;
    }
    case 4: {
      scalar = T_INT + u;
      break;
    }
    case 8: {
      scalar = tu.tPtrdiff + u;
      break;
    }
    case 16: {
      scalar = T_I128 + u;
      break;
    }
    default: {
      const half = float & (~MODE_OF_FLOAT & 255);
      if (half < 3) {
        scalar = T_HALF + half * 8;
      } else {
        scalar = T_FLOAT + (0 + Math.trunc(half / 8)) * 4;
      }
    }
  }
  if ((old & MODE_OF_VECTOR) === 0 && (t.fl & TF_ATOMIC) !== 0) return atomicType(tu, (scalar | (ty & 3)) >>> 0);
  if ((old & MODE_OF_VECTOR) === 0) return (scalar | (ty & 3)) >>> 0;
  const size: i64 = maxI64(tu.types[scalar >>> 2].size, 1n);
  const len: i64 = i64(at.sizeOfVector);
  let len2: i64 = len;
  if ((at.fl & A_COUNTS_ELEMENTS) === 0) {
    len2 = len2 % size === 0n ? len2 / size : i64(0);
    if (popcount64(wrapU64(len2)) !== 1) return err(tu, "bad size of a vector");
  }
  let vector: u32 = vectorOf(tu, scalar, len2, (at.fl & A_NEEDS_AVX) !== 0);
  if ((at.fl & A_SPREADS) !== 0) {
    vector = cloneType(tu, vector);
    tu.types[vector >>> 2].fl |= TF_SPREADS;
  }
  return (vector | (ty & 3)) >>> 0;
}

export function calledAsDeclared(tu: Tu, name: u32, ty: u32): u32 {
  const former = tu.types[tu.syms[tu.idents[name].sym].ty >>> 2];
  const x = former.kind === KFUNC && (former.fl & TF_AS_ON_WINDOWS) !== 0;
  if (x) return calledAsOnWindows(tu, ty);
  return ty;
}

/** The function to which the type leads. */
export function calledAsOnWindows(tu: Tu, ty: u32): u32 {
  checkDepth(tu);
  const t = tu.types[ty >>> 2].copy();
  let new_: u32;
  matched: {
    switch (t.kind) {
      case KPTR: {
        if ((t.fl & TF_BLOCK) === 0) {
          const base = calledAsOnWindows(tu, t.base);
          new_ = ptrTo(tu, base);
          break matched;
        }
        break;
      }
      case KARRAY: {
        const base = calledAsOnWindows(tu, t.base);
        new_ = arrayOf(tu, base, t.len);
        break matched;
      }
      case KFUNC: {
        const function_ = cloneType(tu, ty);
        tu.types[function_ >>> 2].fl |= TF_AS_ON_WINDOWS;
        new_ = function_;
        break matched;
      }
    }
    new_ = ty;
  }
  return (new_ | (ty & 3)) >>> 0;
}

export function alignedType(tu: Tu, ty: u32, align: u32): u32 {
  const t = cloneType(tu, ty);
  tu.types[t >>> 2].align = align;
  tu.types[t >>> 2].insistsOn = ctz32(align);
  return t;
}
