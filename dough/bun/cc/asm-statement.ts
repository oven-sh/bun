// Made by tools/from-rust/cc.sh.
import { bitOf, ch, i64, int, latin1, u64 } from "dough";
import { isAsciiDigit, isSame, isText, startsWith } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, lowered } from "./own/buf.ts";
import { hasByte, indexOfAnyChar, indexOfChar, memmem, trimAscii, utf8Of, withSign } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { allFrom, positionFrom } from "../rust/lists.ts";
import { maxI64, nextMultipleOf, parseUsize, unsignedAbsI64 } from "../rust/integers.ts";
import { ADD, AGG, ASM, COLON, CONST } from "./constants.ts";
import {
  F32,
  F80,
  FENCE,
  FN_NAKED,
  FN_STRICT,
  F_SIDE,
  F_VOL,
  GADDR,
  GIVEN,
  I64,
  KARRAY,
  KFUNC,
  KPTR,
  KVLA,
  KVOID,
  K_ASM,
  K_CONST,
  K_GOTO,
  K_INLINE,
  K_VOLATILE,
  LABELADDR,
  LADDR,
  LB,
  LC,
  LEX_COMMA,
  LP,
} from "./constants-2.ts";
import { MOST_OPERANDS, NOREG, PINNED, Q_CONST, RB, RP, SEMI, SETVAR, STR } from "./constants-3.ts";
import { S_EVAL, S_NOP, T_CHAR, T_U128, T_UCHAR, T_UINT, T_ULLONG, T_USHORT, VAR, VOID, X_TEMP } from "./constants-4.ts";
import { Allowed, Arch, AsmText } from "./records.ts";
import { Ex, ExKind } from "./records-2.ts";
import { Lowering, Node } from "./records-4.ts";
import { Parsed } from "./records-5.ts";
import { StatementOperand } from "./records-6.ts";
import { Tu, Use } from "./records-7.ts";
import { BYTES_23, BYTES_2E_P2ALIGN, BYTES_3D_2B } from "./literals.ts";
import { STATE_OF_FLOATING_POINT_UNIT } from "./tables-2.ts";
import { asmTextItem } from "./asm-text.ts";
import { requireDifferentNames, requireModifiable } from "./checks.ts";
import { rounded } from "./half.ts";
import { tokK } from "./lex.ts";
import { name } from "./lex-2.ts";
import { placeInText } from "./asm-unit.ts";
import { endExpr, exprScope, newVar, stmt, tuEval } from "./stmt.ts";
import {
  allowedBy,
  allowedTakesNothingButConstants,
  allowedTakesNumber,
  allowedTakesSymbol,
  constraintOne,
  constraintRegistersFirstAmong,
  nameOfRegister,
  registerNamed,
} from "./asm-constraint.ts";
import { nodeImm } from "./ir.ts";
import { objectForLiteral } from "./vector.ts";
import { compoundLiteral } from "./init-2.ts";
import { withoutMarks } from "./asm.ts";
import { err } from "./pp.ts";
import { isConst, laddr, memx, mk, rvx } from "./expr.ts";
import { rv, stash } from "./expr-2.ts";
import { discard } from "./expr-3.ts";
import { addressOf, assign, expr } from "./expr-4.ts";
import { stringBytes } from "./expr-5.ts";
import { postfix } from "./expr-6.ts";
import { lowerAsm } from "./asm-statement-2.ts";
import { nodeForText, textWithOperands } from "./asm-statement-3.ts";
import { startsType } from "./decl.ts";
import { takeFromFrame, typeNameWithStorage } from "./decl-3.ts";
import { holdTheSame, isInt, isRecord, kind } from "./types.ts";
import { defines, mayBeNull } from "./link-2.ts";
import { eat, expect, identifier, identifierOrKeyword, next, peek } from "./unit.ts";

export function parsedDefault(): Parsed {
  return new Parsed(new Buf(), false, false, [], new Wide(0n, 0n), false, []);
}

export function loweringTake(lowering: Lowering, among: Wide, how: Use, isPair: boolean): u8 | null {
  const withNeighbor = (free: Wide): Wide => {
    if (isPair) return free.and(free.shr(1)).and(new Wide(0x55555555n, 0n));
    return free;
  };
  const x = lowering.taken;
  const read = x[0];
  const written = x[1];
  let inTheWay: Wide;
  switch (how) {
    case Use.Read: {
      inTheWay = read;
      break;
    }
    case Use.Written: {
      inTheWay = written;
      break;
    }
    default: {
      inTheWay = read.or(written);
      break;
    }
  }
  const apart = among.and(withNeighbor(read.or(written).not())).and(new Wide(0xffffffffffffffffn, 0xffffn));
  const first = (set: Wide): u8 | null => constraintRegistersFirstAmong(lowering.registers, set);
  const x2: u8 | null = first(apart);
  const x3: u8 | null = x2 !== null ? x2 : first(among.and(withNeighbor(inTheWay.not())));
  if (x3 === null) return null;
  loweringNote(lowering, constraintOne(x3).mul(new Wide(1n, 0n).add(new Wide(2n, 0n).mul(new Wide(u64(bitOf(isPair)), 0n)))), how);
  return x3;
}

export function loweringNote(lowering: Lowering, set: Wide, how: Use): void {
  lowering.taken = [lowering.taken[0].or(how === Use.Written ? new Wide(0n, 0n) : set), lowering.taken[1]];
  lowering.taken = [lowering.taken[0], lowering.taken[1].or(how === Use.Read ? new Wide(0n, 0n) : set)];
}

export function loweringNode(lowering: Lowering, n: u32): u8 {
  lowering.nodes.push(n);
  return (lowering.nodes.length & 255) - 1;
}

export function loweringLabel(lowering: Lowering, l: u32): usize {
  lowering.labels.push(l);
  return lowering.labels.length - 1;
}

/** The instructions that load and store a register. None if it does not hold that. */
export function loweringMoves(lowering: Lowering, register: u8, mt: u8, size: u32, at: string): [string, string] | null {
  const name = (size2: u32, modifier: u8): string | null => nameOfRegister(register, size2, modifier, lowering.arch);
  if (lowering.arch === Arch.Arm64) {
    let name2: string;
    if (register < ch(" ") && size <= 4) {
      const x: string | null = name(0, ch("w"));
      if (x === null) return null;
      name2 = x;
    } else if (register < ch(" ") && size === 8) {
      const x: string | null = name(0, ch("x"));
      if (x === null) return null;
      name2 = x;
    } else if (register >= ch(" ") && size <= 16) {
      const x: string | null = name(0, ch("q"));
      if (x === null) return null;
      name2 = x;
    } else {
      return null;
    }
    return [`${"ldr"} ${name2}, ${at}\n`, `${"str"} ${name2}, ${at}\n`];
  }
  let instruction: string;
  let size2: u32;
  if (register < 32 && size <= 8) {
    instruction = "mov";
    size2 = Math.max(size, 4);
  } else if (register < 48 && size <= 16) {
    instruction = "movups";
    size2 = size;
  } else if (register < 64 && (size <= 16 || size === 32 || size === 64)) {
    instruction = "vmovups";
    size2 = size;
  } else if (register >= 64 && register < 72 && size <= 8) {
    instruction = "movq";
    size2 = size;
  } else if (register >= 72 && register < 80 && size <= 2) {
    instruction = "kmovw";
    size2 = size;
  } else if (register >= 72 && register < 80 && size === 4) {
    instruction = "kmovd";
    size2 = size;
  } else if (register >= 72 && register < 80 && size === 8) {
    instruction = "kmovq";
    size2 = size;
  } else {
    if (register >= 80 && mt >= F32 && mt <= F80) {
      const suffix = "slt".charCodeAt(mt - F32);
      return [`${"fld"}${utf8Of(suffix)} ${at}\n`, `${"fstp"}${utf8Of(suffix)} ${at}\n`];
    }
    return null;
  }
  const x: string | null = name(size2, 0);
  if (x === null) return null;
  return [`${instruction} ${at}, ${x}\n`, `${instruction} ${x}, ${at}\n`];
}

export function nameOfMemory(offset: i64, base: string, arch: Arch): string {
  switch (arch) {
    case Arch.X64: {
      return `${withSign(String(offset))}${base}`;
    }
    default: {
      if (offset === 0n) {
        return `[${base}]`;
      }
      return `[${base}, #${offset}]`;
    }
  }
}

/** For `extend_with_given`, since a string cannot hold `GIVEN`. */
export function given(kind: u32, number: usize): string {
  return `\u0001${utf8Of(kind)}${number}`;
}

export function extendWithGiven(text: Buf, more: string): void {
  for (let i = 0; i < more.length; i++) {
    const c = more.charCodeAt(i);
    text.push(c === 1 ? GIVEN : c);
  }
}

export function readAsm(tu: Tu): Parsed {
  next(tu);
  let isVolatile: boolean = false;
  for (;;) {
    const x2 = tokK(tu.tok);
    if (!(x2 === K_VOLATILE || x2 === K_INLINE || x2 === K_GOTO || x2 === K_CONST)) break;
    isVolatile ||= tokK(tu.tok) === K_VOLATILE;
    next(tu);
  }
  expect(tu, LP);
  const base = parsedDefault();
  const it = new Parsed(textOfAsm(tu), tokK(tu.tok) !== COLON, isVolatile, base.operands, base.clobbered, base.clobbersMemory, base.labels);
  for (let part = 0; part < 4; part++) {
    if (!eat(tu, COLON)) break;
    for (;;) {
      const x2 = tokK(tu.tok);
      if (!!(x2 === COLON || x2 === RP)) break;
      if (part < 2) {
        const operand = operandOfAsm(tu, part === 0);
        it.operands.push(operand);
      } else if (part === 2) {
        const name = textOfAsm(tu);
        it.clobbersMemory ||= isText(name.bytes(), "memory");
        const register: u8 | null = registerNamed(name.bytes(), tu.g.options.target);
        if (register !== null) {
          it.clobbered = it.clobbered.or(constraintOne(register));
        } else if (!(
          register === null &&
          (isText(name.bytes(), "memory") ||
            isText(name.bytes(), "cc") ||
            isText(name.bytes(), "flags") ||
            isText(name.bytes(), "dirflag") ||
            isText(name.bytes(), "fpsr") ||
            isText(name.bytes(), "fpcr") ||
            isText(name.bytes(), "redzone") ||
            isText(name.bytes(), "unwind") ||
            isText(name.bytes(), "ffr") ||
            (name.length >= 1 && (name.room[0] === ch("p") || name.room[0] === ch("t"))))
        )) {
          return err(tu, `there is no register "${latin1(name.bytes())}"`);
        }
      } else {
        it.labels.push(identifier(tu));
        next(tu);
      }
      if (!eat(tu, LEX_COMMA)) break;
    }
  }
  if (it.operands.length > MOST_OPERANDS) return err(tu, "too many operands");
  const base2 = tu.args.length;
  for (const operand of it.operands) {
    tu.args.push(operand.name);
  }
  requireDifferentNames(tu, base2, "operands");
  expect(tu, RP);
  return it;
}

export function textOfAsm(tu: Tu): Buf {
  const text = new Buf();
  if (tokK(tu.tok) !== STR || stringBytes(tu, text) !== T_CHAR) return err(tu, "string required");
  text.length > 0 ? text.pop() : null;
  return withoutMarks(text);
}

/** A cast that does not change the size is ignored. */
export function outputOfAsm(tu: Tu): Ex {
  let size: i64 | null = null;
  let literal: Ex | null = null;
  let holds = tokK(tu.tok) === LP;
  if (holds) {
    const x: u64 = peek(tu);
    holds = startsType(tu, x);
  }
  if (holds) {
    next(tu);
    const s = typeNameWithStorage(tu);
    expect(tu, RP);
    if (tokK(tu.tok) === LC) {
      const e = compoundLiteral(tu, s);
      literal = postfix(tu, e);
    } else {
      size = tu.types[s.ty >>> 2].size;
    }
  }
  const x: Ex | null = literal;
  let e: Ex = x !== null ? x : expr(tu);
  if (e.k === ExKind.E_RV && (e.fl & X_TEMP) !== 0) e = objectForLiteral(tu, e);
  const x3 = e.k;
  let holds2 = !(x3 === ExKind.E_VAR || x3 === ExKind.E_MEM);
  if (!holds2) {
    const x2: i64 | null = size;
    holds2 = x2 !== null && x2 !== tu.types[e.ty >>> 2].size;
  }
  if (holds2) return err(tu, "lvalue required");
  if (kind(tu, e.ty) !== KARRAY) requireModifiable(tu, e);
  return e;
}

export function operandOfAsm(tu: Tu, isOutput: boolean): StatementOperand {
  let name: u32 = 0;
  if (eat(tu, LB)) {
    name = identifierOrKeyword(tu);
    next(tu);
    expect(tu, RB);
  }
  const constraint = textOfAsm(tu);
  const x: usize | null = indexOfAnyChar(constraint.bytes(), BYTES_3D_2B);
  const sign: u8 | null = x !== null ? constraint.room[x] : null;
  if (isOutput !== (sign !== null)) return err(tu, "the constraints of outputs have = or +, and only they do");
  expect(tu, LP);
  let e: Ex = isOutput ? outputOfAsm(tu) : expr(tu);
  if (e.k === ExKind.E_COND) e = rv(tu, e);
  if (e.k === ExKind.E_RV && kind(tu, e.ty) === KVOID) return err(tu, "an operand needs a value");
  e = rounded(tu, e);
  if (e.k === ExKind.E_MEM && (isRecord(tu, e.ty) || (isOutput && kind(tu, e.ty) === KARRAY))) {
    const x3 = tu.types[e.ty >>> 2].size;
    let x2: u32;
    switch (x3) {
      case 1n: {
        x2 = T_UCHAR;
        break;
      }
      case 2n: {
        x2 = T_USHORT;
        break;
      }
      case 4n: {
        x2 = T_UINT;
        break;
      }
      case 8n: {
        x2 = T_ULLONG;
        break;
      }
      case 16n: {
        x2 = T_U128;
        break;
      }
      default: {
        x2 = e.ty;
      }
    }
    e = e.withTy((x2 | (e.ty & 3)) >>> 0);
  }
  const x3 = e.k;
  if ((x3 === ExKind.E_RV || x3 === ExKind.E_MEM) && (tu.ir.nodes[e.n].fl & F_SIDE) !== 0) {
    const next2 = stash(tu, e.n);
    e = e.withN(next2);
  }
  expect(tu, RP);
  const first: Ex | null = sign === ch("+") ? e : null;
  return new StatementOperand(name, constraint, e, isOutput, first);
}

/** Those that follow one another may share labels. */
export function asmStatements(tu: Tu, most: usize): void {
  const plain = new Buf();
  let origin: u32 = 0;
  let plain2: Buf = plain;
  for (let i = 0; i < most; i++) {
    if (tokK(tu.tok) !== K_ASM) break;
    const ownOrigin = placeInText(tu);
    const slot = stmt(tu, S_NOP, 0, 0, 0);
    exprScope(tu);
    const it = readAsm(tu);
    const text = lowered(it.text.bytes());
    const names = (word: Bytes): boolean => memmem(text.bytes(), word) !== null;
    const more = bitOf(STATE_OF_FLOATING_POINT_UNIT.some(x => names(x))) * FN_STRICT;
    tu.f.flags = (tu.f.flags | more) >>> 0;
    if (it.operands.length === 0 && it.labels.length === 0 && it.clobbered.isZero() && !needsNoCode(tu, it)) {
      origin = plain2.length === 0 ? ownOrigin : origin;
      if (it.isBasic) {
        plain2.add(it.text.bytes());
      } else {
        const buffer = textWithOperands(tu, it, [], []);
        plain2.add(buffer.bytes());
      }
      plain2.push(10);
    } else {
      if (plain2.length !== 0) {
        const old = plain2;
        plain2 = new Buf();
        const n = nodeForText(tu, old.bytes(), origin, [], []);
        tu.ir.stmts[slot] = tu.ir.stmts[slot].withOp(S_EVAL);
        tu.ir.stmts[slot] = tu.ir.stmts[slot].withA(n);
      }
      if (!replaceAsm(tu, it)) lowerAsm(tu, it, ownOrigin);
    }
    endExpr(tu);
    expect(tu, SEMI);
  }
  if (plain2.length !== 0) {
    const n = nodeForText(tu, plain2.bytes(), origin, [], []);
    tuEval(tu, n);
  }
}

export function pinned(tu: Tu, e: Ex): u8 | null {
  const x = e.k;
  let v: u32;
  if (x === ExKind.E_VAR) {
    v = e.n;
  } else if (x === ExKind.E_MEM && tu.ir.nodes[e.n].op === LADDR && tu.ir.nodes[e.n].b === 0) {
    v = tu.ir.nodes[e.n].a;
  } else {
    return null;
  }
  if (tu.ir.vars[v].hint === NOREG) return null;
  const x2 = tu.ir.vars[v].hint;
  return x2 >= PINNED ? x2 - PINNED : null;
}

export function needsNoCode(tu: Tu, it: Parsed): boolean {
  const text: Bytes = trimAscii(it.text.bytes());
  const isOne = (start: Bytes): boolean => {
    let holds = startsWith(text, start);
    if (holds) {
      const all = ";\n";
      holds = allFrom(0, 2, i => indexOfChar(text, all.charCodeAt(i)) === null);
    }
    return holds;
  };
  const isFree = (operand: StatementOperand): boolean => {
    const isFree = (c: u8): boolean => isAsciiDigit(c) || hasByte("=+&,rmgXxwi", c);
    return operand.constraint.bytes().every(x => isFree(x)) && pinned(tu, operand.e) === null;
  };
  const isInteger = (e: Ex): boolean => {
    let holds = isInt(tu, e.ty);
    if (!holds) {
      const x2 = kind(tu, e.ty);
      holds = x2 === KPTR || x2 === KARRAY || x2 === KVLA || x2 === KFUNC;
    }
    return holds;
  };
  const keepsBits = (input: StatementOperand): boolean => {
    const output: usize | null = indexOfOperand(tu, input.constraint.bytes(), it.operands);
    const x: StatementOperand | null = output !== null ? (output < it.operands.length ? it.operands[output] : null) : null;
    return x === null || (isInteger(x.e) && isInteger(input.e)) || holdTheSame(tu, x.e.ty, input.e.ty);
  };
  return (
    (text.length === 0 || isOne(BYTES_23) || isOne(BYTES_2E_P2ALIGN)) &&
    (tu.f.flags & FN_NAKED) === 0 &&
    it.labels.length === 0 &&
    it.operands.every(x => isFree(x) && keepsBits(x))
  );
}

/** False if it takes the assembler. */
export function replaceAsm(tu: Tu, it: Parsed): boolean {
  if (tu.g.tier.isOptimizing || !needsNoCode(tu, it)) return false;
  const results: Gc<[Ex, Ex][]> = [];
  for (let i = 0; i < it.operands.length; i++) {
    const operand = it.operands[i];
    let holds =
      (operand.constraint.length === 1 && operand.constraint.room[0] === ch("m")) ||
      (operand.constraint.length === 2 &&
        (operand.constraint.room[0] === ch("=") || operand.constraint.room[0] === ch("+")) &&
        operand.constraint.room[1] === ch("m"));
    if (holds) {
      const x2 = operand.e.k;
      holds = x2 === ExKind.E_VAR || x2 === ExKind.E_MEM;
    }
    if (holds) {
      const address = addressOf(tu, operand.e).n;
      const address2 = stash(tu, address);
      const n = mk(tu, ASM, I64, F_SIDE | 16, 0, address2, 0, 0);
      tuEval(tu, n);
      continue;
    }
    let found: StatementOperand | null = null;
    for (const item of it.operands) {
      if (isText(item.constraint.bytes(), String(i))) {
        found = item;
        break;
      }
    }
    const value: Ex | null = operand.isOutput
      ? found !== null
        ? found.e
        : operand.first
      : !(operand.constraint.length >= 1 && operand.constraint.room[0] >= ch("0") && operand.constraint.room[0] <= ch("9"))
        ? operand.e
        : null;
    if (value === null) continue;
    let value2: Ex = rv(tu, value);
    if (value2.k === ExKind.E_RV) {
      const d = tu.ir.nodes[value2.n];
      const next = mk(tu, ASM, d.ty, (d.fl & (~F_VOL & 255)) | F_SIDE | 16, 0, value2.n, 0, 0);
      value2 = value2.withN(next);
    }
    if (!operand.isOutput) {
      discard(tu, value2);
      continue;
    }
    if (value2.k === ExKind.E_RV && 1 < it.operands.length && it.operands[1].isOutput) {
      const next = stash(tu, value2.n);
      value2 = value2.withN(next);
    }
    results.push([operand.e, value2]);
  }
  for (const item of results) {
    const to = item[0];
    const value = item[1];
    const n = assign(tu, to, value);
    discard(tu, n);
  }
  const n = mk(tu, FENCE, VOID, F_SIDE, 0, 0, 0, 0);
  tuEval(tu, n);
  return true;
}

export function sizeOfOperand(tu: Tu, e: Ex): u32 {
  const x = kind(tu, e.ty);
  if (x === KARRAY || x === KVLA || x === KFUNC) return 8;
  return int(maxI64(tu.types[e.ty >>> 2].size, 0n) & 0xffffffffn);
}

export function indexOfOperand(tu: Tu, name2: Bytes, operands: StatementOperand[]): usize | null {
  const named = (): usize | null =>
    positionFrom(0, operands.length, i => {
      const it = operands[i];
      return it.name !== 0 && isSame(name(tu, it.name), name2);
    });
  const x: usize | null = parseUsize(latin1(name2), 10);
  return x !== null ? x : named();
}

export function valueOrInitializer(tu: Tu, e: Ex): Ex {
  if (e.k === ExKind.E_VAR && (e.ty & 3) === Q_CONST) {
    let found: Node | null = null;
    for (let i = tu.ir.stmts.length - 1; i >= 0; i--) {
      const item = tu.ir.stmts[i];
      if (item.op !== S_EVAL) continue;
      const item2 = tu.ir.nodes[item.a];
      if (item2.op === SETVAR && item2.a === e.n) {
        found = item2;
        break;
      }
    }
    if (found !== null) return rvx(found.b, (e.ty & 0xfffffffc) >>> 0);
  }
  return rv(tu, e);
}

/** The value, if it is one that the text can have. */
export function constantFor(tu: Tu, it: StatementOperand, allowed: Allowed): u32 | null {
  const x = kind(tu, it.e.ty);
  const isAddress = x === KARRAY || x === KFUNC;
  if (it.isOutput || !(it.e.k === ExKind.E_RV || isAddress || allowedTakesNothingButConstants(allowed) || (it.e.ty & Q_CONST) !== 0))
    return null;
  const value = valueOrInitializer(tu, it.e);
  const d = tu.ir.nodes[value.n];
  const fits =
    d.op === CONST
      ? allowedTakesNumber(allowed, nodeImm(d), tu.g.options.target)
      : (d.op === GADDR || d.op === LABELADDR) &&
        allowedTakesSymbol(allowed) &&
        (allowed.registers.isZero() || isText(it.constraint.bytes(), "X"));
  return value.k === ExKind.E_RV && fits ? value.n : null;
}

/** The first alternative that suits all operands, or else the last one. */
export function chooseAlternative(tu: Tu, constraints: Buf[], operands: StatementOperand[]): Gc<Allowed[]> {
  const all: Gc<AsmText[]> = [];
  for (const item of constraints) {
    all.push(new AsmText(item.bytes()));
  }
  for (;;) {
    const all2: Gc<Allowed[]> = [];
    let suits: boolean = true;
    const count = Math.min(all.length, operands.length);
    for (let i = 0; i < count; i++) {
      const rest = all[i];
      const operand = operands[i];
      const allowed: Allowed | null = allowedBy(asmTextItem(rest), tu.g.options.target);
      if (allowed === null) {
        return err(tu, `unsupported: the constraint "${latin1(operand.constraint.bytes())}"`);
      }
      const more = !allowedTakesNothingButConstants(allowed) || constantFor(tu, operand, allowed) !== null;
      suits &&= more;
      all2.push(allowed);
    }
    if (suits || all.some(x => x.rest.length === 0)) return all2;
  }
}

export function leaf(tu: Tu, n: u32): u32 {
  const d = tu.ir.nodes[n];
  if (d.op === VAR && d.fl === 0) return n;
  return stash(tu, n);
}

export function registerWithAddress(tu: Tu, l: Lowering, address: u32, how: Use): string {
  const address2 = leaf(tu, address);
  const isSame2 = (a: Node, b: Node): boolean => a.op === b.op && a.ty === b.ty && a.a === b.a && a.b === b.b && a.c === b.c;
  let found: [u8, u32] | null = null;
  for (const item of l.inputs) {
    if (how === Use.Read && isSame2(tu.ir.nodes[item[1]], tu.ir.nodes[address2])) {
      found = item;
      break;
    }
  }
  let register: u8;
  if (found !== null) {
    register = found[0];
  } else {
    const register2: u8 | null = loweringTake(l, l.registers.ofVariables.and(new Wide(0xffffffffn, 0n)), how, false);
    if (register2 === null) return err(tu, "there are not enough registers for the operands");
    l.inputs.push([register2, address2]);
    register = register2;
  }
  const name = nameOfRegister(register, 8, 0, l.arch) ?? "";
  return l.arch === Arch.X64 ? `(${name})` : name;
}

export function formOfAddress(tu: Tu, l: Lowering, address: u32, how: Use): [i64, string] {
  const d = tu.ir.nodes[address];
  if (l.arch === Arch.Arm64) return [0n, registerWithAddress(tu, l, address, how)];
  const link = tu.g.link;
  let x: [i64, string];
  matched: {
    switch (d.op) {
      case LADDR: {
        if (!l.changesFramePointer && tu.ir.vars[d.a].align <= 16) {
          x = [0n, `+${given(ch("v"), loweringNode(l, address))}(%rbp)`];
          break matched;
        }
        break;
      }
      case GADDR: {
        if (defines(link, d.a) && !mayBeNull(link, d.a)) {
          x = [nodeImm(d), `+${given(ch("g"), d.a)}(%rip)`];
          break matched;
        }
        break;
      }
      case ADD: {
        if (isConst(tu, d.b) && unsignedAbsI64(nodeImm(tu.ir.nodes[d.b])) < 0x40000000n) {
          x = [nodeImm(tu.ir.nodes[d.b]), registerWithAddress(tu, l, d.a, how)];
          break matched;
        }
        break;
      }
    }
    x = [0n, registerWithAddress(tu, l, address, how)];
  }
  return x;
}

/** Returns the place as an object of this type, and for the text. */
export function roomOnStage(tu: Tu, l: Lowering, ty: u32): [Ex, i64, string] {
  let v: u32;
  let base: string;
  const known: [u32, string] | null = l.stage;
  if (known !== null) {
    v = known[0];
    base = known[1];
  } else {
    const v2 = newVar(tu, AGG, 0, 16);
    const address = laddr(tu, v2, 0);
    const x: [i64, string] = formOfAddress(tu, l, address, Use.Both);
    const base2 = x[1];
    const inserted2: [u32, string] = [v2, base2];
    l.stage = inserted2;
    v = inserted2[0];
    base = inserted2[1];
  }
  const at = tu.ir.vars[v].size;
  takeFromFrame(tu, tu.types[ty >>> 2].size);
  tu.ir.vars[v].size += nextMultipleOf(int(maxI64(tu.types[ty >>> 2].size, 1n) & 0xffffffffn), 16);
  return [memx(laddr(tu, v, at | 0), (ty & 0xfffffffc) >>> 0), i64(at), base];
}

export function putOnStage(tu: Tu, l: Lowering, value: Ex): [i64, string] {
  const value2 = rv(tu, value);
  const x: [Ex, i64, string] = roomOnStage(tu, l, value2.ty);
  const room = x[0];
  const at: i64 = x[1];
  const base = x[2];
  const n = assign(tu, room, value2);
  discard(tu, n);
  return [at, base];
}
