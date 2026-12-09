// Made by tools/from-rust/cc.sh.
import { ch, i64, int, latin1, wrapI64, wrapU64 } from "dough";
import { NOTHING, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { indexOfChar, stripPrefix } from "../rust/buf.ts";
import { usizeOf } from "../rust/integers.ts";
import { AVX } from "./constants.ts";
import { I64, KDOUBLE, KHALF, KLDOUBLE, KPTR, KVECTOR, KVOID, LEX_COMMA } from "./constants-2.ts";
import { RP } from "./constants-3.ts";
import { SY_TYPEDEF, SY_VALUE, TF_UNSIGNED, T_BRAIN, T_INT, T_VOID, X_TEMP } from "./constants-4.ts";
import { Arch } from "./records.ts";
import { Ex, ExKind, Failed } from "./records-2.ts";
import { Row } from "./records-5.ts";
import { Sym } from "./records-6.ts";
import { Tu } from "./records-7.ts";
import { BYTES_20, BYTES_3B, BYTES_BHWXO, BYTES_F, BYTES_L } from "./literals.ts";
import { BYTES_T, BYTES_U } from "./literals-2.ts";
import { GENERIC_TABLE, NAMES, VALUE_NAMED_TABLE } from "./tables.ts";
import { rounded } from "./half.ts";
import { tokK } from "./lex.ts";
import { internStr, name } from "./lex-2.ts";
import { mark, readingKeepStateOfFunction, rewind } from "./stmt.ts";
import { beginLate, endLate } from "./stmt-4.ts";
import { integerOfSize, tuFeaturesWith, vectorOf } from "./vector.ts";
import { bodyWith, indexFind, intrinsicIndexOf, replaced, splitAtChar } from "./intrinsic.ts";
import { err } from "./pp.ts";
import { isConst, rvx } from "./expr.ts";
import { rv, stash } from "./expr-2.ts";
import { cast } from "./expr-3.ts";
import { assignment, expr, tuTypeOf } from "./expr-4.ts";
import { typeName } from "./decl-3.ts";
import { isFloat, isInt, kind, withoutAtomic } from "./types.ts";
import { declare, eat, next, popSyms } from "./unit.ts";

export function genericRow(tu: Tu, name: Bytes, holds: (a: u8) => boolean): Row | null {
  if (tu.g.generics === null) tu.g.generics = intrinsicIndexOf(GENERIC_TABLE);
  const index = tu.g.generics!;
  return indexFind(index, GENERIC_TABLE, stripPrefix(name, "__builtin_") ?? name, holds);
}

export function isGeneric(tu: Tu, id: u32): boolean {
  const name2 = Buf.of(name(tu, id));
  return startsWithText(name2.bytes(), "__") && genericRow(tu, name2.bytes(), (given: u8): boolean => true) !== null;
}

/** For any number of uses. */
export function keptValue(tu: Tu, e: Ex): Ex {
  const e2 = rv(tu, e);
  let e3: Ex = rounded(tu, e2);
  if (e3.k !== ExKind.E_PAIR && kind(tu, e3.ty) !== KVOID) {
    const next = stash(tu, e3.n);
    e3 = e3.withN(next);
  }
  return e3;
}

/** Reads the arguments that follow these, up to the parenthesis. */
export function callOfGeneric(tu: Tu, id: u32, args: Gc<Ex[]>): Ex {
  const name2 = Buf.of(name(tu, id));
  const any_: Row | null = genericRow(tu, name2.bytes(), (given: u8): boolean => true);
  const first = any_ !== null ? any_.signature[0] : ch("v");
  while (tokK(tu.tok) !== RP) {
    let e: Ex;
    if (first === ch("t") && args.length === 0) {
      e = rvx(0, typeName(tu));
    } else if (first === ch("u")) {
      const mark2 = mark(tu);
      const e2 = assignment(tu);
      const e3 = rv(tu, e2);
      rewind(tu, mark2);
      e = rvx(0, tuTypeOf(tu, e3));
    } else {
      const e2 = assignment(tu);
      e = keptValue(tu, e2);
    }
    args.push(e);
    if (!eat(tu, LEX_COMMA)) break;
  }
  return applyGeneric(tu, name2.bytes(), null, args);
}

/** The arguments have been kept. With a word of the caller's they are not converted. */
export function applyGeneric(tu: Tu, name: Bytes, word: Bytes | null, args: Gc<Ex[]>): Ex {
  const any_: Row | null = genericRow(tu, name, (given: u8): boolean => true);
  let subject: u32 = args.length > 0 ? args[0].ty : T_INT;
  if (any_ !== null && any_.signature[0] === ch("p")) {
    if (kind(tu, subject) !== KPTR) return err(tu, "pointer required");
    subject = tu.types[subject >>> 2].base;
  }
  const plain = withoutAtomic(tu, subject);
  const t = tu.types[subject >>> 2].copy();
  const target = tu.g.options.target;
  const isWord = isInt(tu, subject) || t.kind === KPTR;
  const isFloat2 = isFloat(tu, subject) || t.kind === KHALF;
  let x: boolean;
  switch (t.size) {
    case 1n:
    case 2n:
    case 4n:
    case 8n:
    case 16n: {
      x = true;
      break;
    }
    default: {
      x = false;
    }
  }
  const hasInteger = x && t.kind !== KVOID;
  const hasIntegers = t.kind === KVECTOR && isInt(tu, t.base);
  const isConstant = args.length > 0 && isConst(tu, args[0].n);
  const hasGrown = t.size > tu.types[plain >>> 2].size;
  const readsPairs = target === Arch.X64 && !tuFeaturesWith(tu, I64).and(AVX).isZero();
  const holds = (mark: u8): boolean => {
    switch (mark) {
      case ch("F"): {
        return isFloat2;
      }
      case ch("J"): {
        return t.base === T_BRAIN;
      }
      case ch("U"): {
        return isWord && (t.fl & TF_UNSIGNED) !== 0;
      }
      case ch("P"): {
        return t.kind === KPTR;
      }
      case ch("V"): {
        return t.kind === KVECTOR;
      }
      case ch("I"): {
        return hasIntegers;
      }
      case ch("R"): {
        return !isWord;
      }
      case ch("S"): {
        return !hasInteger;
      }
      case ch("M"): {
        return hasInteger && i64(t.align) < t.size;
      }
      case ch("G"): {
        return hasGrown;
      }
      case ch("E"): {
        return readsPairs;
      }
      case ch("C"): {
        return isConstant;
      }
      case ch("Y"): {
        return args.length === 2;
      }
      case ch("A"): {
        return target === Arch.Arm64;
      }
      case ch("N"): {
        return false;
      }
      case ch("Q"): {
        return isWord && t.size === 16n;
      }
      default: {
        const x2: usize | null = indexOfChar(BYTES_BHWXO, mark);
        const size: i64 | null = x2 !== null ? wrapI64(1n << i64(x2)) : null;
        return (isWord || isFloat2) && size === t.size;
      }
    }
  };
  const wordIsGiven = word !== null;
  const complaint = (): string => `bad arguments for ${latin1(name)}`;
  const row: Row | null = genericRow(tu, name, holds);
  if (row === null) return err(tu, complaint());
  const x2: [Bytes, Bytes | null] = splitAtChar(row.signature, ch("."));
  const letters: Bytes = x2[0];
  const rest: Bytes | null = x2[1];
  if (args.length < letters.length || (args.length > letters.length && rest === null)) return err(tu, complaint());
  for (let i = 0; i < letters.length; i++) {
    const letter = letters[i];
    if (letter === ch("c") && !wordIsGiven) {
      const e = cast(tu, args[i], plain);
      const next2 = keptValue(tu, e);
      args[i] = next2;
    }
  }
  let unsigned: u32;
  if (t.kind === KVECTOR && !startsWithText(letters, "p")) {
    const element = integerOfSize(tu, tu.types[t.base >>> 2].size) + 4;
    unsigned = vectorOf(tu, element, t.len, false);
  } else if (hasInteger) {
    unsigned = integerOfSize(tu, t.size) + 4;
  } else {
    unsigned = T_VOID;
  }
  const own: Bytes = stripPrefix(name, "__builtin_") ?? name;
  const word2 = replaced(word ?? row.word ?? own, ch("`"), BYTES_20);
  const suffix = t.kind === KDOUBLE ? NOTHING : t.kind === KLDOUBLE ? BYTES_L : BYTES_F;
  const buffer = replaced(replaced(row.body, ch("@"), word2.bytes()).bytes(), ch("$"), suffix);
  const text = concat(buffer.bytes(), BYTES_3B);
  const body = bodyWith(tu, text.bytes());
  const syms = tu.syms.length;
  const depth = tu.depth;
  const outer = beginLate(tu, body);
  tu.depth = depth;
  tu.f.atStatement = false;
  const all: [Bytes, u32][] = [
    [BYTES_T, plain],
    [BYTES_U, unsigned],
  ];
  for (const item of all) {
    const name2 = item[0];
    const ty = item[1];
    const name3 = internStr(tu, name2);
    declare(tu, name3, SY_TYPEDEF, ty, 0);
  }
  const count = Math.trunc((NAMES.length + 1 - 1) / 1);
  const count2 = Math.min(args.length, count);
  for (let i = 0; i < count2; i++) {
    const name2 = NAMES.subarray(i * 1, Math.min(i * 1 + 1, NAMES.length));
    const e = args[i];
    const name3 = name2;
    const name4 = internStr(tu, name3);
    const s = declare(tu, name4, SY_VALUE, e.ty, e.n);
    tu.syms[s].val = wrapI64(i64(e.k) << 32n) | i64(e.aux);
  }
  tu.builtinsBeingRead++;
  let result: Ex | Failed;
  try {
    const x3 = next(tu);
    result = expr(tu);
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    result = e;
  }
  tu.builtinsBeingRead--;
  let result2: Ex | Failed;
  try {
    if (result instanceof Failed) throw result;
    const it = result;
    result2 = it.k === ExKind.E_COND ? it : rv(tu, it);
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    result2 = e;
  }
  popSyms(tu, syms);
  readingKeepStateOfFunction(outer, tu.f);
  endLate(tu, outer);
  let result3: Ex;
  try {
    if (result2 instanceof Failed) throw result2;
    result3 = result2;
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    if (wordIsGiven) return err(tu, "bad operands");
    return err(tu, complaint());
  }
  return result3;
}

export function valueNamed(s: Sym): Ex {
  const k = VALUE_NAMED_TABLE[usizeOf(wrapU64(wrapI64(s.val >> 32n)))];
  const base = rvx(s.v, s.ty);
  return new Ex(base.n, base.ty, int(s.val & 0xffffffffn), base.path, k, k === ExKind.E_MEM ? X_TEMP : 0, base.bfo, base.bfw);
}
