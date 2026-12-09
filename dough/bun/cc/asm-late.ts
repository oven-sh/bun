// Made by tools/from-rust/cc.sh.
import { bitOf, ch, ctz64, latin1, u64 } from "dough";
import { append, filled, truncate } from "../rust/core.ts";
import { bytesOf, isAsciiAlphanumeric, isAsciiLetter, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, chunkBy, concat } from "./own/buf.ts";
import { listed } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { anyFrom } from "../rust/lists.ts";
import {
  F32,
  F64,
  F80,
  FN_NAKED,
  FN_NO_TIER,
  GADDR,
  HOLE,
  H_ANY,
  H_APART,
  H_CONTINUES,
  H_MEMORY,
  H_NUMBER,
  H_OR_MEMORY,
  H_OR_NUMBER,
  I32,
  I64,
  LABELADDR,
} from "./constants-2.ts";
import { P_IS_STATEMENT, P_READS, P_STAYS, P_WRITES } from "./constants-3.ts";
import { VECTOR0, VOID, X_BITFIELD } from "./constants-4.ts";
import { Allowed, Arch } from "./records.ts";
import { Ex, ExKind } from "./records-2.ts";
import { Lowering } from "./records-4.ts";
import { Parsed } from "./records-5.ts";
import { StatementFormKind } from "./records-6.ts";
import type { StatementForm } from "./records-6.ts";
import { Tu, Use } from "./records-7.ts";
import { BYTES_2C, BYTES_A_CSET_20, BYTES_A_MOVZBL_20 } from "./literals.ts";
import { instructionFrom, tuSameBits } from "./vector-lanes.ts";
import { unitStateReadsAsItIs } from "./asm-unit.ts";
import { temp, tuEval } from "./stmt.ts";
import {
  allowedTakesNothingButConstants,
  constraintOne,
  constraintRegistersForGenerator,
  constraintRegistersForOptimizer,
  registerNamed,
} from "./asm-constraint.ts";
import { sortIndices } from "./util.ts";
import { vtOf } from "./ir.ts";
import { patternsAdd } from "./asm-pattern.ts";
import { rvx, setVar, varNode } from "./expr.ts";
import { rv, stash } from "./expr-2.ts";
import { discard, tuExt } from "./expr-3.ts";
import { addressOf, assign } from "./expr-4.ts";
import { chooseAlternative, constantFor, indexOfOperand, loweringNote, loweringTake, pinned, valueOrInitializer } from "./asm-statement.ts";
import { textWithOperands } from "./asm-statement-3.ts";

/** Whether the text counts on the frame of the baseline, or uses registers of which it has not told. */
export function takesLiberties(text: Bytes, tellsOfRegisters: boolean, arch: Arch): boolean {
  const words: Gc<Bytes[]> = chunkBy(text, (a: u8, b: u8): boolean => isAsciiAlphanumeric(a) === isAsciiAlphanumeric(b));
  let found: boolean = false;
  for (const item of words) {
    if (!isAsciiLetter(item[0])) continue;
    if (
      isText(item, "ret") ||
      isText(item, "retq") ||
      isText(item, "leave") ||
      isText(item, "leaveq") ||
      (!tellsOfRegisters && registerNamed(item, arch) !== null)
    ) {
      found = true;
      break;
    }
  }
  return found;
}

export function suitsTheOptimizer(tu: Tu, text: Bytes, tellsOfRegisters: boolean): boolean {
  return (
    (tu.f.flags & FN_NAKED) === 0 && unitStateReadsAsItIs(tu.asm, text) && !takesLiberties(text, tellsOfRegisters, tu.g.options.target)
  );
}

/** What has no operands. */
export function plainTextLate(tu: Tu, text: Bytes): u32 {
  if (!suitsTheOptimizer(tu, text, false)) {
    tu.f.flags = (tu.f.flags | FN_NO_TIER) >>> 0;
    return 0;
  }
  const effects = P_IS_STATEMENT | P_STAYS | P_READS | P_WRITES;
  const pattern = patternsAdd(tu.g.link.patterns, text, effects, 0n, [[], []]);
  return instructionFrom(tu, pattern, VOID, tu.args.length);
}

/** The type in which a register of this kind holds it. */
export function heldAs(tu: Tu, ty: u32, isGeneral: boolean): u8 | null {
  const vt = vtOf(tu.types[ty >>> 2].mt);
  if (vt === F80 || vt >= 12 || (vt >= 9 && isGeneral)) return null;
  if ((vt === F32 || vt === F64) && isGeneral) return vt - 2;
  if (vt <= 5 && !isGeneral) return vt + 2;
  return vt;
}

/** False if it cannot be done. */
export function lowerAsmLate(tu: Tu, it: Parsed, l: Lowering): boolean {
  const arch = l.arch;
  const registers = l.registers;
  const ofFrame = constraintOne(registers.framePointer).or(constraintOne(registers.stackPointer));
  if (it.labels.length !== 0 || !it.clobbered.and(ofFrame).isZero() || !suitsTheOptimizer(tu, it.text.bytes(), true)) return false;
  const all: Gc<Buf[]> = [];
  for (const item of it.operands) {
    all.push(item.constraint.clone());
  }
  const allowed: Gc<Allowed[]> = chooseAlternative(tu, all, it.operands);
  const count = it.operands.length;
  const how: Gc<u32[]> = filled<u32>(count, H_ANY);
  const types = Buf.filled(count, 0);
  const values: Gc<u32[]> = filled<u32>(count, 0);
  const sameAs: Gc<(usize | null)[]> = filled<usize | null>(count, null);
  for (let i = 0; i < count; i++) {
    const n: u32 | null = constantFor(tu, it.operands[i], allowed[i]);
    if (n !== null) {
      how[i] = H_ANY | H_NUMBER;
      values[i] = n;
    } else {
      const name = allowed[i].sameAs;
      if (name !== null) {
        const output: usize | null = indexOfOperand(tu, name, it.operands);
        if (!(output !== null && output < count && it.operands[output].isOutput)) return false;
        it.operands[output].first = it.operands[i].e;
        sameAs[i] = output;
      } else if (allowedTakesNothingButConstants(allowed[i])) {
        how[i] = H_ANY | H_NUMBER;
        const next = valueOrInitializer(tu, it.operands[i].e).n;
        values[i] = next;
      }
    }
    let holds = values[i] !== 0;
    if (holds) {
      const x2 = tu.ir.nodes[values[i]].op;
      holds = x2 === GADDR || x2 === LABELADDR;
    }
    if (holds) return false;
  }
  const general = new Wide(0xffffffffn, 0n);
  const restricted: Gc<[Wide, usize, Use][]> = [];
  for (let i = 0; i < count; i++) {
    if (!(values[i] === 0 && sameAs[i] === null)) continue;
    const operand = it.operands[i];
    const e = operand.e;
    const ty = operand.isOutput ? e.ty : rv(tu, e).ty;
    const among = allowed[i].registers.and(registers.ofVariables);
    const usage = !operand.isOutput
      ? Use.Read
      : operand.isOutput && (operand.first !== null || allowed[i].isWrittenEarly)
        ? Use.Both
        : Use.Written;
    const x: u8 | null = pinned(tu, operand.e);
    let x2: u8 | null;
    if (x !== null) {
      x2 = x;
    } else {
      const f = (): u8 | null => {
        const x3: Ex | null = operand.first;
        if (x3 === null) return null;
        return pinned(tu, x3);
      };
      x2 = f();
    }
    let isGeneral: boolean;
    if (x2 !== null) {
      const register = x2;
      isGeneral = register < VECTOR0;
    } else {
      isGeneral = !among.and(general).isZero() && (among.and(general.not()).isZero() || tu.types[ty >>> 2].mt <= I64);
    }
    const class_ = isGeneral ? general : general.not();
    const x3: u8 | null = heldAs(tu, ty, isGeneral);
    if (x3 !== null && !among.and(class_).isZero()) {
      types.room[i] = x3;
    } else {
      if (!(x3 !== null && !among.and(class_).isZero())) {
        let holds = allowed[i].memory;
        if (holds) {
          const x5 = operand.e.k;
          holds = x5 === ExKind.E_VAR || x5 === ExKind.E_MEM;
        }
        if (holds && (operand.e.fl & X_BITFIELD) === 0) {
          how[i] = H_ANY | H_MEMORY | (bitOf(operand.isOutput) * H_APART);
          continue;
        }
      }
      return false;
    }
    if (x2 !== null) {
      const register = x2;
      if (among.and(constraintOne(register)).isZero()) return false;
      loweringNote(l, constraintOne(register), usage);
      how[i] = ctz64(constraintRegistersForGenerator(registers, constraintOne(register)));
    } else if (!among.and(class_).equals(registers.ofVariables.and(class_))) {
      restricted.push([among.and(class_), i, usage]);
    }
  }
  const end = restricted.length;
  const all2: Gc<usize[]> = [];
  for (let item = 0; item < end; item++) {
    all2.push(item);
  }
  sortIndices(all2, (at: usize): u64 => u64(restricted[at][0].countOnes()));
  for (const item of all2) {
    const x = restricted[item];
    const among = x[0];
    const i = x[1];
    const usage = x[2];
    const register: u8 | null = loweringTake(l, among, usage, false);
    if (register === null) return false;
    how[i] = ctz64(constraintRegistersForGenerator(registers, constraintOne(register)));
  }
  const isResult = (i: usize): boolean => it.operands[i].isOutput && types.room[i] !== 0;
  const continues = (i: usize): boolean => isResult(i) && it.operands[i].first !== null && how[i] === H_ANY;
  const all3: Gc<usize[]> = [];
  for (let item = 0; item < count; item++) {
    if (!continues(item)) continue;
    all3.push(item);
  }
  for (let item = 0; item < count; item++) {
    if (!(isResult(item) && !continues(item))) continue;
    all3.push(item);
  }
  const all4 = all3;
  const keepsApart = all4.some(x => allowed[x].isWrittenEarly && (continues(x) || how[x] !== H_ANY));
  const all5: Gc<u32[]> = [];
  for (const item of all4) {
    all5.push((how[item] | (bitOf(allowed[item].isWrittenEarly && !continues(item)) * H_APART)) >>> 0);
  }
  const all6: Gc<usize[]> = [];
  for (const item of all4) {
    if (it.operands[item].first === null) continue;
    all6.push(item);
  }
  for (let item = 0; item < count; item++) {
    if (!(!isResult(item) && sameAs[item] === null)) continue;
    all6.push(item);
  }
  const all7 = all6;
  const writes = it.clobbersMemory || anyFrom(0, count, i => it.operands[i].isOutput && !isResult(i));
  const either2 = (i: usize): u32 => {
    const isWord = how[i] === H_ANY && !isResult(i) && types.room[i] === I64;
    const takesNumber = isWord && allowed[i].constants.bytes().includes(ch("e"));
    return (bitOf(isWord && !writes && allowed[i].memory) * H_OR_MEMORY) | (bitOf(takesNumber) * H_OR_NUMBER);
  };
  const all8: Gc<u32[]> = [];
  for (const item of all7) {
    const x2 = continues(item);
    all8.push(x2 ? H_ANY | H_CONTINUES : (how[item] | either2(item) | (bitOf(keepsApart && (how[item] & H_NUMBER) === 0) * H_APART)) >>> 0);
  }
  const forms: Gc<StatementForm[]> = filled<StatementForm>(count, { kind: StatementFormKind.Undecided });
  const all9: Gc<usize[]> = [];
  for (const item of all4) {
    all9.push(item);
  }
  for (const item of all7) {
    all9.push(item);
  }
  const all10 = all9;
  for (let number = 0; number < all10.length; number++) {
    const i = all10[number];
    const x2 = forms[i];
    if (x2.kind !== StatementFormKind.Undecided) continue;
    const isGeneral = types.room[i] === I32 || types.room[i] === I64;
    forms[i] = { kind: StatementFormKind.Late, first: number & 255, second: types.room[i] !== 0 ? isGeneral : null };
  }
  for (let i = 0; i < sameAs.length; i++) {
    const output = sameAs[i];
    forms[i] = output !== null ? { kind: StatementFormKind.SameAs, value: output } : forms[i];
  }
  const text = textWithOperands(tu, it, forms, []);
  for (let number = 0; number < all4.length; number++) {
    const i = all4[number];
    const x: Bytes | null = allowed[i].condition;
    if (x === null) continue;
    const condition = latin1(x);
    const name = (modifier: u8): Bytes => listed([HOLE, number & 255, modifier]);
    let x2: Buf;
    if (arch === Arch.X64) {
      const set = `\nset${condition} `;
      const low: Bytes = name(ch("b"));
      x2 = concat(bytesOf(set), low, BYTES_A_MOVZBL_20, low, BYTES_2C, name(ch("k")));
    } else {
      x2 = concat(BYTES_A_CSET_20, name(ch("w")), BYTES_2C, bytesOf(condition));
    }
    text.add(x2.bytes());
  }
  let effects: u32 = P_IS_STATEMENT;
  if (it.isVolatile || !it.operands.some(x => x.isOutput)) effects = (effects | P_STAYS) >>> 0;
  if (it.clobbersMemory) effects = (effects | (P_READS | P_WRITES)) >>> 0;
  for (const item of all4) {
    const operand = it.operands[item];
    if (operand.e.k === ExKind.E_MEM) {
      const address = stash(tu, operand.e.n);
      const isSame2 = (it2: Ex): boolean => it2.k === ExKind.E_MEM && it2.n === operand.e.n;
      const x: Ex | null = operand.first;
      if (x !== null && isSame2(x)) operand.first = x.withN(address);
      operand.e = operand.e.withN(address);
    }
  }
  const base = tu.args.length;
  for (const item of all7) {
    const operand = it.operands[item];
    let n: u32;
    if ((how[item] & H_NUMBER) !== 0) {
      n = values[item];
    } else if ((how[item] & H_MEMORY) !== 0) {
      effects = (effects | (P_READS | (bitOf(operand.isOutput) * P_WRITES))) >>> 0;
      n = addressOf(tu, operand.e).n;
    } else {
      const value = rv(tu, operand.first ?? operand.e);
      if (value.k !== ExKind.E_RV) {
        truncate(tu.args, base);
        return false;
      }
      n = tuSameBits(tu, value.n, types.room[item]);
    }
    tu.args.push(n);
  }
  const clobbered: u64 = constraintRegistersForOptimizer(registers, it.clobbered);
  const pattern = patternsAdd(tu.g.link.patterns, text.bytes(), effects, clobbered, [all5, all8]);
  const all11: Gc<u32[]> = [];
  for (const item of all4) {
    all11.push(temp(tu, types.room[item]));
  }
  const first = all4.length > 0 ? types.room[all4[0]] : VOID;
  append(tu.args, 1 <= all11.length ? all11.slice(1) : []);
  let n: u32 = instructionFrom(tu, pattern, first, base);
  if (all11.length > 0) {
    const v = all11[0];
    n = setVar(tu, v, n);
  }
  tuEval(tu, n);
  const count2 = Math.min(all4.length, all11.length);
  for (let i = 0; i < count2; i++) {
    const i2 = all4[i];
    const v = all11[i];
    const to = it.operands[i2].e;
    const n2 = varNode(tu, v);
    const mt = tu.types[to.ty >>> 2].mt;
    const n3 = tuSameBits(tu, n2, mt);
    const n4 = mt < I32 ? tuExt(tu, mt, n3) : n3;
    const n5 = assign(tu, to, rvx(n4, (to.ty & 0xfffffffc) >>> 0));
    discard(tu, n5);
  }
  return true;
}
