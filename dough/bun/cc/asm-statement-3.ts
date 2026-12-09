// Made by tools/from-rust/cc.sh.
import { bitOf, ch, latin1, wrapI64 } from "dough";
import { append } from "../rust/core.ts";
import { NOTHING, isAsciiAlphanumeric, isAsciiDigit, isAsciiLetter, isSame, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "./own/buf.ts";
import { indexOfChar, memmem, trimAsciiStart, utf8Of, withSign } from "../rust/buf.ts";
import { anyFrom, positionFrom } from "../rust/lists.ts";
import { ASM, ASSIGN, CONST } from "./constants.ts";
import {
  FIRST_UNIQUE_NUMBER,
  FN_ADDS_TO_SET,
  FN_ASM,
  FN_FRAME,
  FN_NEEDS_CONSTANTS,
  FN_NO_TIER,
  FRAMEADDR,
  F_SIDE,
  GADDR,
  HAS_CODE,
  HOLE,
  I32,
  I64,
  K_ASM,
  LP,
} from "./constants-2.ts";
import { PINNED, SF_ALWAYS_INLINE, SPSAVE, STR, SY_REGISTER } from "./constants-3.ts";
import { VECTOR0, VOID } from "./constants-4.ts";
import { Arch, AsmText, Assembled, Body } from "./records.ts";
import { Ex, ExKind } from "./records-2.ts";
import { Parsed } from "./records-5.ts";
import { Statement, StatementOperand } from "./records-6.ts";
import type { StatementForm } from "./records-6.ts";
import { Tu } from "./records-7.ts";
import { ThrownString } from "./records-8.ts";
import { BYTES_ASM } from "./literals.ts";
import { MAY_NEED_CONSTANTS_TABLE, STATEMENT_TABLE } from "./tables.ts";
import { asmTextAt, asmTextTake, asmTextTakeWhile } from "./asm-text.ts";
import { lexTextEnd, tokK } from "./lex.ts";
import { name } from "./lex-2.ts";
import { spell } from "./lex-4.ts";
import { plainTextLate } from "./asm-late.ts";
import { assembleStatement } from "./asm-unit.ts";
import { closeScope, openScope, temp, tuEval } from "./stmt.ts";
import { constraintOne, constraintRegistersForGenerator, constraintRegistersOf, registerNamed } from "./asm-constraint.ts";
import { wouldAddToSet } from "./object-sets.ts";
import { uVecAddU32 } from "./util.ts";
import { nodeImm } from "./ir.ts";
import { assembledNamesCode } from "./object-assembled.ts";
import { err } from "./pp.ts";
import { mk, rvx, setVar, varNode } from "./expr.ts";
import { trunc } from "./expr-3.ts";
import { extendWithGiven, given, indexOfOperand } from "./asm-statement.ts";
import { nameOfOperand, variableIn } from "./asm-statement-2.ts";
import { gsymOf } from "./decl-3.ts";
import { declare, turnInto } from "./unit.ts";

export function textWithOperands(tu: Tu, it: Parsed, forms: StatementForm[], labels: string[]): Buf {
  const hasDialects = tu.g.options.target === Arch.X64;
  const isReadToo = (it2: StatementOperand): boolean => startsWithText(trimAsciiStart(it2.constraint.bytes()), "+");
  const x = forms.length;
  let count = 0;
  for (const item of it.operands) {
    if (!isReadToo(item)) continue;
    count++;
  }
  const firstLabel = x + count;
  const text = new Buf(it.text.length * 2);
  const rest = new AsmText(it.text.bytes());
  let isInBraces: boolean = false;
  tu.g.statementsRead++;
  for (;;) {
    const x2 = asmTextTake(rest, 1);
    if (!(x2.length === 1)) break;
    const c = x2[0];
    matched: {
      switch (c) {
        case ch("{"): {
          if (hasDialects) {
            isInBraces = true;
            break matched;
          }
          break;
        }
        case ch("|"): {
          if (isInBraces) {
            asmTextTakeWhile(rest, (c2: u8): boolean => c2 !== ch("}"));
            break matched;
          }
          break;
        }
        case ch("}"): {
          if (isInBraces) {
            isInBraces = false;
            break matched;
          }
          break;
        }
        case ch("%"): {
          const x4 = asmTextAt(rest, 0);
          if (x4 === 37 || x4 === 123 || x4 === 124 || x4 === 125) {
            text.add(asmTextTake(rest, 1));
            break matched;
          }
          if (asmTextAt(rest, 0) === ch("=")) {
            asmTextTake(rest, 1);
            const text2 = String(FIRST_UNIQUE_NUMBER + tu.g.statementsRead);
            for (let i = 0; i < text2.length; i++) {
              text.push(text2.charCodeAt(i));
            }
            break matched;
          }
          const all = asmTextTake(rest, bitOf(isAsciiLetter(asmTextAt(rest, 0))));
          const modifier = all.length > 0 ? all[0] : 0;
          const isNamed = asmTextAt(rest, 0) === ch("[");
          asmTextTake(rest, bitOf(isNamed));
          const name2: Bytes = asmTextTakeWhile(rest, (c2: u8): boolean => {
            if (isNamed) return c2 !== ch("]");
            return isAsciiDigit(c2);
          });
          asmTextTake(rest, bitOf(isNamed));
          const index: usize | null = indexOfOperand(tu, name2, it.operands);
          const label: usize | null =
            index !== null
              ? index >= firstLabel
                ? index - firstLabel
                : null
              : positionFrom(0, it.labels.length, i => isSame(name(tu, it.labels[i]), name2));
          const label2: string | null = label !== null ? (label < labels.length ? labels[label] : null) : null;
          if (label2 !== null) {
            extendWithGiven(text, label2);
            continue;
          }
          let x3: usize | null;
          if (index !== null) {
            let x5: usize | null;
            if (index >= forms.length) {
              const n = index - forms.length;
              const end = forms.length;
              let found: usize | null = null;
              let count2 = 0;
              for (let item = 0; item < end; item++) {
                if (!isReadToo(it.operands[item])) continue;
                if (!(count2++ >= n)) continue;
                found = item;
                break;
              }
              x5 = found;
            } else {
              x5 = index;
            }
            x3 = x5;
          } else {
            x3 = null;
          }
          const name3: Buf | null | undefined = x3 !== null ? nameOfOperand(tu, it, forms, x3, modifier) : undefined;
          if (name3 !== undefined && name3 !== null) {
            text.add(name3.bytes());
          } else {
            if (name3 !== undefined && name3 === null) {
              return err(tu, `%${utf8Of(modifier)} does not go with operand ${latin1(name2)}`);
            }
            return err(tu, `there is no operand "${latin1(name2)}"`);
          }
          break matched;
        }
      }
      text.push(c);
    }
  }
  return text;
}

/** None if something is not constant. */
export function fillHoles(tu: Tu, text: Bytes, nodes: u32[]): Buf | null {
  const filled2 = new Buf(text.length);
  let rest: Bytes = text;
  const isX64 = tu.g.options.target === Arch.X64;
  for (;;) {
    const at: usize | null = indexOfChar(rest, HOLE);
    if (at === null) break;
    if (!(rest.length - at >= 3)) break;
    const node = rest[at + 1];
    const modifier = rest[at + 2];
    if (!(node < nodes.length)) return null;
    const d = tu.ir.nodes[nodes[node]];
    let value: string;
    if (d.op === CONST && modifier === ch("n")) {
      value = String(wrapI64(0n - nodeImm(d)));
    } else if (d.op === CONST && (modifier === ch("w") || modifier === ch("x")) && !isX64 && nodeImm(d) === 0n) {
      value = `${utf8Of(modifier)}zr`;
    } else if (d.op === CONST) {
      value = String(nodeImm(d));
    } else if (d.op === GADDR) {
      value = `${given(ch("g"), d.a)}${withSign(String(nodeImm(d)))}`;
    } else {
      return null;
    }
    filled2.add(rest.subarray(0, at));
    let holds = isX64;
    if (holds) {
      let x: boolean;
      switch (modifier) {
        case 97:
        case 99:
        case 110:
        case 112:
        case 80: {
          x = true;
          break;
        }
        default: {
          x = false;
        }
      }
      holds = !x;
    }
    if (holds) filled2.push(ch("$"));
    extendWithGiven(filled2, value);
    if (isX64 && modifier === ch("a") && d.op === GADDR) filled2.addText("(%rip)");
    rest = rest.subarray(at + 3);
  }
  filled2.add(rest);
  return filled2;
}

export function addStatement(tu: Tu, unit: u32, text: Bytes, origin: u32, nodes: u32[]): u32 {
  const code: Assembled | ThrownString = new ThrownString("an operand has to be constant");
  let code2: Assembled | ThrownString = code;
  let waits: [u32, Buf] | null = null;
  const text2: Buf | null = fillHoles(tu, text, nodes);
  if (text2 !== null) {
    const me = turnInto(tu, unit);
    let result: Assembled | ThrownString;
    try {
      result = assembleStatement(tu, text2.bytes());
    } catch (e) {
      if (!(e instanceof ThrownString)) throw e;
      result = e;
    }
    code2 = result;
    turnInto(tu, me);
  } else {
    tu.f.flags = (tu.f.flags | FN_NEEDS_CONSTANTS) >>> 0;
    waits = [unit, Buf.of(text)];
  }
  const result: Assembled | ThrownString = code2;
  if (!(result instanceof ThrownString) && assembledNamesCode(result)) tu.f.flags = (tu.f.flags | (FN_FRAME | FN_NO_TIER)) >>> 0;
  const result2: Assembled | ThrownString = code2;
  if (!(result2 instanceof ThrownString) && wouldAddToSet(tu.g.link, result2))
    tu.f.flags = (tu.f.flags | (FN_ADDS_TO_SET | FN_NO_TIER)) >>> 0;
  const all = tu.g.link.statements;
  all.push(new Statement(origin, code2, waits));
  return all.length - 1;
}

export function nodeForStatement(tu: Tu, statement: u32, nodes: u32[], labels: u32[]): u32 {
  tu.f.flags = (tu.f.flags | (FN_ASM | (labels.length === 0 ? 0 : FN_NO_TIER))) >>> 0;
  const at = uVecAddU32(tu.ir.extra, labels.length);
  append(tu.ir.extra, nodes);
  append(tu.ir.extra, labels);
  return mk(tu, ASM, VOID, F_SIDE, HAS_CODE, statement, at, nodes.length);
}

export function nodeForText(tu: Tu, text: Bytes, origin: u32, nodes: u32[], labels: u32[]): u32 {
  if (tu.g.tier.isOptimizing) return plainTextLate(tu, text);
  const statement = addStatement(tu, tu.index, text, origin, nodes);
  return nodeForStatement(tu, statement, nodes, labels);
}

/** For a function that is being inlined. */
export function copyOfAsm(tu: Tu, statement: u32, nodes: u32[], labels: u32[]): u32 {
  const known = tu.g.link.statements[statement];
  const x: [u32, Buf] | null = known.waits === null ? null : [known.waits[0], known.waits[1].clone()];
  if (x !== null) {
    const unit = x[0];
    const text = x[1];
    const origin = known.origin;
    statement = addStatement(tu, unit, text.bytes(), origin, nodes);
  }
  return nodeForStatement(tu, statement, nodes, labels);
}

export function registerForVariable(tu: Tu, name2: u32): u8 {
  const register: u8 | null = registerNamed(name(tu, name2), tu.g.options.target);
  if (register !== null) return register;
  return err(tu, `there is no register "${latin1(name(tu, name2))}"`);
}

/** Gives the variable what the register holds. */
export function readRegister(tu: Tu, register: u8, v: u32): void {
  const registers = constraintRegistersOf(tu.g.options.target);
  const mt = tu.ir.vars[v].mt;
  let n: u32;
  if (register === registers.stackPointer) {
    n = mk(tu, SPSAVE, I64, F_SIDE | 16, 0, 0, 0, 0);
  } else if (register === registers.framePointer) {
    tu.f.flags = (tu.f.flags | FN_FRAME) >>> 0;
    n = mk(tu, FRAMEADDR, I64, 16, 0, 0, 0, 0);
  } else {
    if (register < VECTOR0 && !registers.ofVariables.and(constraintOne(register)).isZero()) {
      tu.f.flags = (tu.f.flags | (FN_ASM | FN_NO_TIER)) >>> 0;
      openScope(tu, false);
      tu.ir.scopes[tu.f.scope].own = constraintRegistersForGenerator(registers, constraintOne(register));
      const from = variableIn(tu, registers, register, mt);
      const n2 = varNode(tu, from);
      const n3 = setVar(tu, v, n2);
      tuEval(tu, n3);
      closeScope(tu);
      return;
    }
    return;
  }
  const n2 = mt === I64 ? n : trunc(tu, n);
  const n3 = setVar(tu, v, n2);
  tuEval(tu, n3);
}

/** `register long x asm("rax")` in a function */
export function pinVariable(tu: Tu, variable: Ex, name: u32): void {
  "use cold";
  const register = registerForVariable(tu, name);
  const v = variable.k === ExKind.E_VAR ? variable.n : tu.ir.nodes[variable.n].a;
  tu.ir.vars[v].hint = PINNED + register;
  let holds = tokK(tu.tok) !== ASSIGN;
  if (holds) {
    const x2 = tu.ir.vars[v].mt;
    holds = x2 === I32 || x2 === I64;
  }
  if (holds) readRegister(tu, register, v);
}

/** The same outside of functions. */
export function declareGlobalRegister(tu: Tu, name: u32, ty: u32, nameOfRegister: u32): void {
  "use cold";
  const register = registerForVariable(tu, nameOfRegister);
  const registers = constraintRegistersOf(tu.g.options.target);
  const isOfStack = register === registers.stackPointer || register === registers.framePointer;
  const x2 = tu.types[ty >>> 2].mt;
  if (!(x2 === I32 || x2 === I64) || register >= VECTOR0 || !(isOfStack || !registers.ofVariables.and(constraintOne(register)).isZero()))
    return err(tu, "unsupported: a variable in this register");
  tu.asm.reserved = tu.asm.reserved.or(constraintOne(register).and(registers.ofVariables));
  declare(tu, name, SY_REGISTER, ty, register);
}

export function globalRegister(tu: Tu, register: u8, ty: u32): Ex {
  "use cold";
  const registers = constraintRegistersOf(tu.g.options.target);
  const mt = tu.types[ty >>> 2].mt;
  let v: u32;
  if (!tu.asm.reserved.and(constraintOne(register)).isZero()) {
    v = variableIn(tu, registers, register, mt);
  } else {
    const v2 = temp(tu, mt);
    readRegister(tu, register, v2);
    v = v2;
  }
  tu.ir.vars[v].hint = PINNED + register;
  const base = rvx(v, ty);
  return new Ex(base.n, base.ty, base.aux, base.path, ExKind.E_VAR, base.fl, base.bfo, base.bfw);
}

export function keepGlobalRegisters(tu: Tu): void {
  "use cold";
  tu.f.flags = (tu.f.flags | (FN_ASM | FN_NO_TIER)) >>> 0;
  tu.ir.scopes[tu.f.scope].own = constraintRegistersForGenerator(constraintRegistersOf(tu.g.options.target), tu.asm.reserved);
}

/** Of a function that has been skipped. */
export function textFromAsmOn(tu: Tu, b: Body): Bytes {
  const to = b.p + b.bytes;
  let rest: Bytes = b.p <= to && to <= tu.g.text.length ? tu.g.text.room.subarray(b.p, to) : NOTHING;
  for (;;) {
    const at: usize | null = memmem(rest, BYTES_ASM);
    if (at === null) break;
    const isWord = at !== 0 && !isAsciiAlphanumeric(rest[at - 1]);
    rest = rest.subarray(at + 3);
    if (isWord) return rest;
  }
  return STATEMENT_TABLE;
}

/** Notes whether the function that has just been skipped has to be inlined, or may define labels, as far as its text tells. */
export function lookForAsm(tu: Tu, body: u32, isInline: boolean): void {
  const b = tu.g.bodies[body].copy();
  const from = b.toks;
  let text: Bytes = b.ntoks === 0 ? textFromAsmOn(tu, b) : STATEMENT_TABLE;
  if (!isInline) {
    if (text.length !== 0 || anyFrom(from, tu.captured.length, i => tokK(tu.captured[i]) === K_ASM)) {
      const g = gsymOf(tu, b.sym);
      tu.g.mayDefineLabels.push(g);
    }
    return;
  }
  const isConstraint = (it: Bytes): boolean => {
    if (
      it.length >= 3 &&
      it[0] === ch('"') &&
      (it[1] === ch("i") || it[1] === ch("n") || it[1] === ch("s") || (it[1] >= ch("I") && it[1] <= ch("O"))) &&
      it[2] === ch('"')
    )
      return true;
    return false;
  };
  const count = Math.max(tu.captured.length - from + 1 - 2, 0);
  let hasAny: boolean = anyFrom(0, count, i => {
    const from2 = from + i;
    const to = from2 + 2;
    const a = tu.captured[from2];
    return tokK(a) === STR && tokK(tu.captured[from2 + 1]) === LP && isConstraint(spell(tu, a));
  });
  while (!hasAny) {
    const at: usize | null = indexOfChar(text, ch('"'));
    if (at === null) break;
    const next = isConstraint(text.subarray(at));
    const from2 = at + 1;
    hasAny = next;
    text = text.subarray(from2);
  }
  if (hasAny) {
    tu.syms[b.sym].fl |= SF_ALWAYS_INLINE;
    tu.g.hasAlwaysInline = true;
    tu.g.mayNeedConstants = true;
    return;
  }
}

/** Macros may bring assembly into any function. */
export function mayNeedConstants(tu: Tu): boolean {
  const g = tu.g;
  const old = g.bytesSearched;
  g.bytesSearched = lexTextEnd(g.text);
  const unseen: Bytes = g.text.room.subarray(old, g.text.length);
  g.mayNeedConstants = g.mayNeedConstants || MAY_NEED_CONSTANTS_TABLE.some(x => memmem(unseen, x) !== null);
  return g.mayNeedConstants;
}
