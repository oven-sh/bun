// Made by tools/from-rust/cc.sh.
import { ch, i64, int, latin1, u64, wrapI64, wrapU64 } from "dough";
import { Ref, filled } from "../rust/core.ts";
import { isSame, isText, kept, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { indexOfAnyChar, indexOfChar, listed, twoBytes, utf8Of, zeros } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { fromU32, usizeOf } from "../rust/integers.ts";
import { AGG, AMP, ANDAND, ARROW, CARET, CHR, COLON, CONST, DEC, DOT } from "./constants.ts";
import {
  F32,
  F64,
  F80,
  FCONST,
  FN_LABELADDR,
  FN_ONE_CODE,
  GADDR,
  I32,
  I64,
  IDENT,
  INC,
  IR_NOT,
  KFUNC,
  KLDOUBLE,
  KU128,
  KUNION,
  K_ALIGNOF,
  K_DEFAULT,
  K_EXTENSION,
  K_EXTERN,
  K_FUNC,
  K_GENERIC,
  K_IMAG,
  K_REAL,
  K_SIZEOF,
  LABELADDR,
  LADDR,
  LB,
  LC,
  LEX_COMMA,
  LEX_NOT,
  LOAD,
  LP,
} from "./constants-2.ts";
import {
  MINUS,
  MOST_BYTES_OF_TEXT,
  NEG,
  NEVER,
  NUM,
  PLUS,
  Q_CONST,
  RP,
  SF_INLINE_ONLY,
  SF_NORETURN,
  SF_TWICE,
  SMALL,
  STAR,
  STEPS_OF_CHANCE,
  STR,
  SY_AGG,
  SY_BUILTIN,
  SY_ENUM,
  SY_GLOBAL,
  SY_REGISTER,
} from "./constants-3.ts";
import {
  SY_TLS,
  SY_VALUE,
  SY_VAR,
  SY_VLA,
  TF_OLD,
  TILDE,
  T_BOOL,
  T_BRAIN,
  T_CHAR,
  T_DOUBLE,
  T_FLOAT,
  T_FP16,
  T_HALF,
  T_INT,
  T_LDOUBLE,
  T_UCHAR,
  T_UINT,
  T_ULLONG,
  T_USHORT,
  X_BITFIELD,
  X_LIKELY,
  X_STRING,
  X_UNLIKELY,
} from "./constants-4.ts";
import { AtKind } from "./records.ts";
import { Ex, ExKind } from "./records-2.ts";
import { Format } from "./records-3.ts";
import { LongDouble } from "./records-4.ts";
import { Tu } from "./records-7.ts";
import { BYTES_0_2, BYTES_IIJJ } from "./literals.ts";
import { NUMBER_AT_TABLE } from "./tables.ts";
import { wideBinop } from "./wide.ts";
import { errAboutEx, requireModifiable } from "./checks.ts";
import { halfAsFloat, isHalf, negativeOfHalf } from "./half.ts";
import { isId, lexTextAdd, newTok, tokK, tokV } from "./lex.ts";
import { name } from "./lex-2.ts";
import { spell } from "./lex-4.ts";
import { mark, rewind, stmtExpr, userLabel } from "./stmt.ts";
import { valueNamed } from "./intrinsic-generic.ts";
import { nodeImm, vtOf } from "./ir.ts";
import { unopOfVector } from "./vector-2.ts";
import { intrinsic } from "./intrinsic.ts";
import {
  floatLiteralAt,
  literalIsWrittenAsFloat,
  literalLen,
  literalToF32,
  literalToF64,
  literalToHalf,
  literalToLongDouble,
  longDoubleFormat,
  longDoubleFromF64,
  longDoubleNeg,
  longDoubleToBytes,
  longDoubleToF64,
} from "./float.ts";
import { knownLongDouble, literal } from "./init.ts";
import { complexFrom, complexOf, isComplex, partOfNumber, unopOfComplex } from "./complex.ts";
import { err, errAt, namesNoCharacter } from "./pp.ts";
import { parseChar, parseInt, unescape, withoutSeparators } from "./pp-5.ts";
import { exIsOnlyValue, fconst, fval, gaddr, iconst, load, memx, mk, rvx, un, varNode } from "./expr.ts";
import { negate, rv } from "./expr-2.ts";
import { cast, promote, toRecord, truth, wrapBits } from "./expr-3.ts";
import { addressOf, assignOp, assignment, deref, expr, literalMadeHere, sizeOrAlign } from "./expr-4.ts";
import { postfix } from "./expr-6.ts";
import { globalRegister } from "./asm-statement-3.ts";
import { startsType } from "./decl.ts";
import { declareGlobal, gsymOf, holds, typeName, typeNameWithStorage } from "./decl-3.ts";
import { targetLongDouble } from "./target.ts";
import { arrayOf, compatible, isRecord, isUnsigned, isVector, kind, newType, withoutAtomic } from "./types.ts";
import { linkString } from "./link-2.ts";
import { libraryFunction, rareBuiltin, threadLocal } from "./builtin.ts";
import { builtin } from "./builtin-2.ts";
import { checkDepth, eat, expect, identifier, lookup, next } from "./unit.ts";

export function unary(tu: Tu): Ex {
  checkDepth(tu);
  const t = tu.tok;
  const x = tokK(t);
  let e: Ex;
  switch (x) {
    case IDENT: {
      e = ident(tu);
      break;
    }
    case SMALL: {
      next(tu);
      e = rvx(iconst(tu, I32, i64(tu.idents[tokV(t)].sym)), T_INT);
      break;
    }
    case NUM: {
      e = tuNumber(tu);
      break;
    }
    case LP: {
      next(tu);
      if (startsType(tu, tu.tok)) {
        const s = typeNameWithStorage(tu);
        expect(tu, RP);
        if (tokK(tu.tok) !== LC) {
          const e2 = unary(tu);
          if (kind(tu, s.ty) === KUNION) return toRecord(tu, e2, s.ty, true);
          return cast(tu, e2, s.ty);
        }
        e = literalMadeHere(tu, s);
      } else if (tokK(tu.tok) === LC) {
        e = stmtExpr(tu);
      } else {
        const e2 = expr(tu);
        expect(tu, RP);
        e = e2;
      }
      break;
    }
    case STAR: {
      next(tu);
      const e2 = unary(tu);
      const e3 = rv(tu, e2);
      return deref(tu, e3);
    }
    case AMP: {
      next(tu);
      const e2 = unary(tu);
      if (e2.k === ExKind.E_MEM && ((e2.fl & X_BITFIELD) !== 0 || exIsOnlyValue(e2)) && kind(tu, e2.ty) !== KFUNC)
        return err(tu, "this has no address");
      return addressOf(tu, e2);
    }
    case LEX_NOT: {
      next(tu);
      const e2 = unary(tu);
      const hint = e2.fl & (X_LIKELY | X_UNLIKELY);
      let hint2: u8 = hint;
      let bfo: u8 = 0;
      if (hint2 === (X_LIKELY | X_UNLIKELY)) {
        bfo = e2.bfo < NEVER ? e2.bfo : NEVER + STEPS_OF_CHANCE - (e2.bfo - NEVER);
      } else if (hint2 !== 0) {
        hint2 ^= X_LIKELY | X_UNLIKELY;
      }
      if (e2.k === ExKind.E_COND) return new Ex(negate(tu, e2.n), e2.aux, e2.ty, e2.path, e2.k, hint2, bfo, e2.bfw);
      const n = truth(tu, e2);
      const base = rvx(negate(tu, n), T_INT);
      return new Ex(base.n, base.ty, base.aux, base.path, base.k, hint2, bfo, base.bfw);
    }
    case STR: {
      e = tuString(tu);
      break;
    }
    case CHR: {
      const x2: [i64, u8] = parseChar(tu, tokV(t));
      const v: i64 = x2[0];
      const pfx = x2[1];
      next(tu);
      const x4 = iconst(tu, I32, v);
      let x3: u32;
      switch (pfx) {
        case ch("8"): {
          x3 = T_UCHAR;
          break;
        }
        case ch("u"): {
          x3 = T_USHORT;
          break;
        }
        case ch("U"): {
          x3 = T_UINT;
          break;
        }
        case ch("L"): {
          x3 = tu.tWchar;
          break;
        }
        default: {
          x3 = T_INT;
        }
      }
      e = rvx(x4, x3);
      break;
    }
    default: {
      return unaryRare(tu);
    }
  }
  const x3 = tokK(tu.tok);
  let x2: boolean;
  switch (x3) {
    case LP:
    case LB:
    case DOT:
    case ARROW:
    case INC:
    case DEC: {
      x2 = true;
      break;
    }
    default: {
      x2 = false;
    }
  }
  if (x2) return postfix(tu, e);
  return e;
}

export function unaryRare(tu: Tu): Ex {
  "use noinline";
  const k = tokK(tu.tok);
  {
    switch (k) {
      case MINUS:
      case TILDE:
      case PLUS: {
        next(tu);
        const e = unary(tu);
        return unop(tu, k, e);
      }
      case INC:
      case DEC: {
        next(tu);
        const e = unary(tu);
        requireModifiable(tu, e);
        const one = rvx(iconst(tu, I32, 1n), T_INT);
        return assignOp(tu, e, k === INC ? PLUS : MINUS, one, false);
      }
      case K_SIZEOF:
      case K_ALIGNOF: {
        next(tu);
        return sizeOrAlign(tu, k);
      }
      case K_EXTENSION: {
        next(tu);
        return unary(tu);
      }
      case ANDAND: {
        if (tu.f.isInBody) {
          next(tu);
          const l = identifier(tu);
          const l2 = userLabel(tu, l);
          next(tu);
          tu.f.flags = (tu.f.flags | FN_LABELADDR) >>> 0;
          tu.f.nlabels++;
          if (tu.inStatic === 0) tu.f.flags = (tu.f.flags | FN_ONE_CODE) >>> 0;
          return rvx(mk(tu, LABELADDR, I64, 16, 0, l2, 0, 0), tu.tVoidp);
        }
        break;
      }
      case K_FUNC: {
        if (takesNameOfFunctionForString(tu)) {
          const e = tuString(tu);
          return postfix(tu, e);
        }
        next(tu);
        const name2 = concat(name(tu, tu.f.name), BYTES_0_2);
        const g = linkString(tu.g.link, name2.bytes(), 1n);
        const ty = arrayOf(tu, T_CHAR | Q_CONST, i64(name2.length));
        const e = memx(gaddr(tu, 0, i64(g)), ty);
        return postfix(tu, e);
      }
      case K_GENERIC: {
        const e = generic(tu);
        return postfix(tu, e);
      }
      case K_REAL:
      case K_IMAG: {
        next(tu);
        const e = unary(tu);
        return partOfNumber(tu, e, k === K_IMAG);
      }
    }
    return err(tu, "expression expected");
  }
}

/** `-`, `~` or `+`. */
export function unop(tu: Tu, k: u8, e: Ex): Ex {
  let e2: Ex = promote(tu, e);
  if (isVector(tu, e2.ty)) return unopOfVector(tu, k, e2);
  if (isComplex(tu, e2.ty)) return unopOfComplex(tu, k, e2);
  if (isHalf(tu, e2.ty) && k !== TILDE) {
    if (tu.types[e2.ty >>> 2].base !== T_FP16) return k === PLUS ? e2 : negativeOfHalf(tu, e2);
    e2 = halfAsFloat(tu, e2);
  }
  if (kind(tu, e2.ty) > (k === TILDE ? KU128 : KLDOUBLE)) return errAboutEx(tu, "invalid operand of type", e2.ty);
  if (k === PLUS) return e2;
  if (e2.k === ExKind.E_PAIR) {
    const c = rvx(iconst(tu, I32, k === MINUS ? i64(0) : -1n), T_INT);
    return wideBinop(tu, k === MINUS ? MINUS : CARET, c, e2, e2.ty);
  }
  const d = tu.ir.nodes[e2.n];
  let n: u32;
  matched: {
    switch (d.op) {
      case CONST: {
        n = iconst(tu, d.ty, k === MINUS ? wrapI64(0n - nodeImm(d)) : ~nodeImm(d));
        break matched;
      }
      case FCONST: {
        n = fconst(tu, d.ty, -fval(tu, e2.n));
        break matched;
      }
      case LOAD: {
        const known: LongDouble | null = knownLongDouble(tu, e2.n);
        if (known !== null) {
          n = longDouble(tu, longDoubleNeg(known));
          break matched;
        }
        break;
      }
    }
    n = un(tu, k === MINUS ? NEG : IR_NOT, d.ty, 0, e2.n);
  }
  return (e2.fl & X_BITFIELD) !== 0 ? wrapBits(tu, rvx(n, e2.ty), e2.bfw) : rvx(n, e2.ty);
}

export function generic(tu: Tu): Ex {
  next(tu);
  expect(tu, LP);
  const mark2 = mark(tu);
  let ty: u32;
  if (startsType(tu, tu.tok)) {
    ty = typeName(tu);
  } else {
    const c = assignment(tu);
    const x = c.k === ExKind.E_MEM && (isRecord(tu, c.ty) || (c.fl & X_BITFIELD) !== 0);
    if (x) {
      ty = withoutAtomic(tu, c.ty);
    } else {
      ty = (rv(tu, c).ty & 0xfffffffc) >>> 0;
    }
  }
  rewind(tu, mark2);
  let found: Ex | null = null;
  let exact: boolean = false;
  let hasDefault: boolean = false;
  while (eat(tu, LEX_COMMA)) {
    let holds = tokK(tu.tok) === K_DEFAULT;
    if (holds) {
      const old = hasDefault;
      hasDefault = true;
      holds = old;
    }
    if (holds) return err(tu, "second default");
    const isDefault = eat(tu, K_DEFAULT);
    let holds2 = !isDefault;
    if (holds2) {
      const t = typeName(tu);
      holds2 = compatible(tu, t, ty);
    }
    const hit = holds2;
    expect(tu, COLON);
    const here = mark(tu);
    if (hit && !exact) rewind(tu, mark2);
    const e = assignment(tu);
    if (!exact && (hit || isDefault)) {
      found = e;
      exact = hit;
    } else {
      rewind(tu, here);
    }
  }
  expect(tu, RP);
  const x: Ex | null = found;
  return x !== null ? x : errAboutEx(tu, "no association of _Generic for", ty);
}

export function tuNumber(tu: Tu): Ex {
  "use inline";
  const at = tokV(tu.tok);
  next(tu);
  return numberAt(tu, at);
}

export function numberAt(tu: Tu, at: u32): Ex {
  "use inline";
  const x: [u64, u32] = parseInt(tu, at);
  const v: u64 = x[0];
  const fl = x[1];
  if ((fl & 11) === 0 && v <= 0x7fffffffn) return rvx(iconst(tu, I32, wrapI64(v)), T_INT);
  if ((fl & 8) !== 0) return floatNumber(tu, at);
  const first = NUMBER_AT_TABLE[((fl >>> 1) & 1) | ((fl >>> 3) & 2)];
  const mayBe = (ty: u32): boolean => {
    const x2 = isUnsigned(tu, ty);
    if (x2) return (fl & 1) !== 0 || (fl & 4) === 0;
    return (fl & 1) === 0;
  };
  const end = T_ULLONG + 1;
  let found: u32 | null = null;
  for (let item = first; item < end; item += 4) {
    if (mayBe(item) && holds(tu, item, new Wide(v, 0n))) {
      found = item;
      break;
    }
  }
  const ty = found !== null ? found : Math.max(first, tu.tPtrdiff) + 4;
  return rvx(iconst(tu, tu.types[ty >>> 2].mt, wrapI64(v)), ty);
}

export function longDouble(tu: Tu, v: LongDouble): u32 {
  if (longDoubleFromF64(longDoubleFormat(v), longDoubleToF64(v)).equals(v)) return fconst(tu, F80, longDoubleToF64(v));
  const g = literal(tu, longDoubleToBytes(v), 16n);
  const a = gaddr(tu, 0, i64(g));
  return load(tu, F80, a, false);
}

export function longDoubleNumber(tu: Tu, at: u32): Ex {
  const literal = floatLiteralAt(tu.g.text.room.subarray(at, tu.g.text.length));
  const format: Format | null = targetLongDouble(tu.g.options.target);
  if (format === null) return rvx(fconst(tu, F64, literalToF64(literal)), T_LDOUBLE);
  const v = literalToLongDouble(literal, format);
  return rvx(longDouble(tu, v), T_LDOUBLE);
}

export function floatNumber(tu: Tu, at: u32): Ex {
  "use noinline";
  const text: Bytes = spell(tu, newTok(NUM, 0, at));
  if (indexOfChar(text, ch("'")) !== null) {
    const at6 = withoutSeparators(tu, at);
    return numberAt(tu, at6);
  }
  const mark: usize | null = indexOfAnyChar(text, BYTES_IIJJ);
  if (mark !== null) {
    const without = concat(text.subarray(0, mark), text.subarray(mark + 1));
    const at6 = lexTextAdd(tu.g.text, [without.bytes()]);
    const real = rvx(iconst(tu, I32, 0n), T_INT);
    const imaginary = numberAt(tu, at6);
    const ty = complexOf(tu, imaginary.ty);
    return complexFrom(tu, real, imaginary, ty);
  }
  const literal = floatLiteralAt(tu.g.text.room.subarray(at, tu.g.text.length));
  const at6 = at + literalLen(literal);
  const x = tu.g.text.room.subarray(at6, at6 + 5);
  const suffix = x[0];
  const next = x[1];
  const third = x[2];
  const fourth = x[3];
  const fifth = x[4];
  const x2 = suffix | 32;
  {
    if (!literalIsWrittenAsFloat(literal) || text.length > literalLen(literal) + 5) return err(tu, "bad number");
    switch (x2) {
      case ch("f"): {
        if (isText(twoBytes(next, third), "16") && !isId(fourth))
          return rvx(iconst(tu, I32, wrapI64(literalToHalf(literal, false))), T_HALF);
        if ((next === 51 && third === 50) || (next === 54 && third === 52)) {
          if (next === ch("6") && fourth === ch("x") && !isId(fifth)) return longDoubleNumber(tu, at);
          let ty: u32;
          if (fourth === ch("x") && !isId(fifth)) {
            ty = T_DOUBLE;
          } else {
            if (isId(fourth)) return err(tu, "bad number");
            if (next === ch("3")) {
              ty = T_FLOAT;
            } else {
              ty = T_DOUBLE;
            }
          }
          const v: raw64 = ty === T_FLOAT ? +literalToF32(literal) : literalToF64(literal);
          return rvx(fconst(tu, tu.types[ty >>> 2].mt, v), ty);
        }
        if (text.length !== literalLen(literal) + 1) return err(tu, "bad number");
        return rvx(fconst(tu, F32, +literalToF32(literal)), T_FLOAT);
      }
      case ch("b"): {
        if (isText(listed([next | 32, third, fourth]), "f16") && !isId(fifth))
          return rvx(iconst(tu, I32, wrapI64(literalToHalf(literal, true))), T_BRAIN);
        break;
      }
      case ch("l"): {
        if (text.length !== literalLen(literal) + 1) return err(tu, "bad number");
        return longDoubleNumber(tu, at);
      }
    }
    if (text.length !== literalLen(literal)) return err(tu, "bad number");
    return rvx(fconst(tu, F64, literalToF64(literal)), T_DOUBLE);
  }
}

/** The bytes of adjacent string literals, and the type of an element. */
export function takesNameOfFunctionForString(tu: Tu): boolean {
  return false;
}

export function stringBytes(tu: Tu, out: Buf): u32 {
  const parts: Gc<u32[]> = filled<u32>(8, 0);
  const first = tu.tok;
  const more: Gc<u32[]> = [];
  let n: usize = 0;
  let ty: u32 = T_CHAR;
  let narrow: u32 = T_CHAR;
  let prefix: Bytes | null = null;
  while (tokK(tu.tok) === STR || takesNameOfFunctionForString(tu)) {
    if (n < 8) {
      parts[n] = tokV(tu.tok);
    } else {
      more.push(tokV(tu.tok));
    }
    n++;
    const at = tokV(tu.tok);
    const start = tu.g.text.room.subarray(at, at + 2);
    const start2 = kept(start);
    if (start2[0] === ch("L")) {
      ty = tu.tWchar;
    } else if (start2[0] === ch("U")) {
      ty = T_UINT;
    } else if (isText(start2, 'u"')) {
      ty = T_USHORT;
    } else if (isText(start2, "u8") && tu.g.options.isC23) {
      narrow = T_UCHAR;
    }
    let holds = start2[0] !== ch('"');
    if (holds) {
      if (prefix === null) prefix = kept(start2);
      holds = !isSame(prefix!, start2);
    }
    if (holds) return err(tu, "strings with different prefixes cannot be joined");
    next(tu);
  }
  const to = Math.min(n, 8);
  const all: Gc<u32[]> = [];
  for (let i = 0; i < to; i++) {
    all.push(parts[i]);
  }
  for (const item of more) {
    all.push(item);
  }
  const all2 = all;
  for (const at of all2) {
    if (out.length > MOST_BYTES_OF_TEXT) return err(tu, "the string is too long");
    const s = tu.g.text.bytes();
    let p: usize = at;
    while (s[p] !== ch('"')) {
      p++;
    }
    p++;
    while (s[p] !== ch('"')) {
      if (s[p] === 10 || s[p] === 0) return err(tu, "unterminated string");
      if (s[p] !== ch("\\") && ty === T_CHAR) {
        out.push(s[p]);
        p++;
        continue;
      }
      let ucn: boolean = false;
      const lent = new Ref<usize>(p);
      const lent2 = new Ref<boolean>(ucn);
      const result = unescape(s, lent, ty !== T_CHAR, lent2);
      p = lent.value;
      ucn = lent2.value;
      if (result === null) continue;
      if (ucn && namesNoCharacter(result)) {
        return errAt(tu, { kind: AtKind.Previous, value: first }, "bad escape sequence");
      }
      if (ty === T_CHAR) {
        if (ucn) {
          out.addText(utf8Of(fromU32(result) ?? 0xfffd));
        } else {
          out.push(result & 255);
        }
      } else if (ty === T_USHORT) {
        if (result > 0xffff) {
          out.add16((55232 + (result >>> 10)) & 0xffff);
          out.add16(56320 | (result & 0x3ff));
        } else {
          out.add16(result & 0xffff);
        }
      } else {
        out.add32(result);
      }
    }
  }
  out.add(zeros(4).subarray(0, usizeOf(wrapU64(tu.types[ty >>> 2].size))));
  return ty === T_CHAR ? narrow : ty;
}

export function tuString(tu: Tu): Ex {
  const old = tu.g.link.strbuf;
  tu.g.link.strbuf = new Buf();
  old.length = 0;
  const ty = stringBytes(tu, old);
  const size = tu.types[ty >>> 2].size;
  const g = linkString(tu.g.link, old.bytes(), wrapU64(size));
  const aty = arrayOf(tu, ty, i64(old.length) / size);
  tu.g.link.strbuf = old;
  const base = memx(gaddr(tu, 0, i64(g)), aty);
  return new Ex(base.n, base.ty, base.aux, base.path, base.k, X_STRING, base.bfo, base.bfw);
}

export function ident(tu: Tu): Ex {
  "use inline";
  const name = tu.tok;
  const id = tokV(name);
  const si = lookup(tu, id);
  const s = tu.syms[si].copy();
  next(tu);
  switch (s.kind) {
    case SY_VAR: {
      const base = rvx(s.v, s.ty);
      return new Ex(base.n, base.ty, int(s.val & 0xffffffffn), base.path, ExKind.E_VAR, base.fl, base.bfo, base.bfw);
    }
    case SY_AGG: {
      const base = memx(mk(tu, LADDR, I64, 0, 0, s.v, 0, 0), s.ty);
      return new Ex(base.n, base.ty, id, base.path, base.k, base.fl, base.bfo, base.bfw);
    }
    case SY_GLOBAL: {
      let g: u32 = s.v !== 0 ? s.v : gsymOf(tu, si);
      if ((s.fl & SF_INLINE_ONLY) !== 0 && tokK(tu.tok) === LP && tu.g.bodies[s.body].forCalls !== 0) g = tu.g.bodies[s.body].forCalls;
      let e: Ex = memx(mk(tu, GADDR, I64, 0, 0, g, 0, 0), s.ty);
      if ((s.fl & (SF_NORETURN | SF_TWICE)) !== 0 && kind(tu, s.ty) === KFUNC) e = e.withFl((s.fl & 255 & (SF_NORETURN | SF_TWICE)) << 2);
      e = e.withAux(id);
      return e;
    }
    case SY_ENUM: {
      return rvx(iconst(tu, vtOf(tu.types[s.ty >>> 2].mt), s.val), s.ty);
    }
    case SY_VLA: {
      return memx(varNode(tu, s.v), s.ty);
    }
    case SY_BUILTIN: {
      return builtin(tu, id, s.v);
    }
    case SY_TLS: {
      const base = threadLocal(tu, si);
      return new Ex(base.n, base.ty, id, base.path, base.k, base.fl, base.bfo, base.bfw);
    }
    case SY_REGISTER: {
      return globalRegister(tu, s.v & 255, s.ty);
    }
    case SY_VALUE: {
      return valueNamed(s);
    }
    default: {
      return undeclared(tu, name);
    }
  }
}

export function undeclared(tu: Tu, name2: u64): Ex {
  "use cold";
  const id = tokV(name2);
  const isCalled = tokK(tu.tok) === LP;
  if (isCalled || startsWithText(name(tu, id), "__builtin_")) {
    const e: Ex | null = libraryFunction(tu, id);
    if (e !== null) return e;
  }
  const x: Bytes = name(tu, id);
  if (isText(x, "false")) return rvx(iconst(tu, I32, 0n), T_BOOL);
  if (isText(x, "true")) return rvx(iconst(tu, I32, 1n), T_BOOL);
  if (isText(x, "nullptr")) return rvx(iconst(tu, I64, 0n), tu.tNullptr);
  if (isText(x, "alignof")) return sizeOrAlign(tu, K_ALIGNOF);
  if (!isCalled) {
    const message = `${latin1(name(tu, id))} is not declared`;
    return errAt(tu, { kind: AtKind.Previous, value: name2 }, message);
  }
  const e: Ex | null = rareBuiltin(tu, id);
  if (e !== null) return e;
  const e2: Ex | null = intrinsic(tu, id);
  if (e2 !== null) return e2;
  const ty = newType(tu, KFUNC, AGG, 1n, 1, T_INT);
  tu.types[ty >>> 2].fl = TF_OLD;
  const si = declareGlobal(tu, id, ty, K_EXTERN, 0);
  const g = gsymOf(tu, si);
  const base = memx(gaddr(tu, g, 0n), ty);
  return new Ex(base.n, base.ty, id, base.path, base.k, base.fl, base.bfo, base.bfw);
}
