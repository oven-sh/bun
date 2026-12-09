// Made by tools/from-rust/cc.sh.
import { bitOf, ch, ctz64, i64, int, latin1, u64, wrapU64 } from "dough";
import { filled } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";
import { ctz32 } from "../rust/numbers.ts";
import { Buf } from "./own/buf.ts";
import { inserted, listed, memmem, utf8Of } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { retain } from "../rust/lists.ts";
import { AGG } from "./constants.ts";
import { F32, F64, F80, FN_NAKED, FN_NO_TIER, F_SIDE, HOLE, I32, I64, LABELADDR } from "./constants-2.ts";
import { SPSAVE } from "./constants-3.ts";
import { S_SCOPE, T_INT, T_U128, T_ULLONG, V128, VECTOR0, X87_0, X_BITFIELD } from "./constants-4.ts";
import { Allowed, Arch } from "./records.ts";
import { ConstraintRegisters, Ex, ExKind } from "./records-2.ts";
import { Lowering } from "./records-4.ts";
import { Parsed } from "./records-5.ts";
import { StatementFormKind, StatementOperand } from "./records-6.ts";
import type { StatementForm } from "./records-6.ts";
import { Tu, Use } from "./records-7.ts";
import { BYTES_2D_2D_SLT, BYTES_2E_INTEL__SYNTAX, BYTES_BWKQ_2D_2D_2D, BYTES_BWLQ_2D } from "./literals.ts";
import { BYTES_XXXXXTG } from "./literals-2.ts";
import { toWide } from "./wide.ts";
import { lowerAsmLate } from "./asm-late.ts";
import { closeScope, jmp, label, newVar, openScope, place, stmt, temp, tuEval } from "./stmt.ts";
import { goTo } from "./stmt-2.ts";
import {
  allowedTakesNothingButConstants,
  constraintOne,
  constraintRegistersForGenerator,
  constraintRegistersOf,
  nameOfRegister,
} from "./asm-constraint.ts";
import { sortIndices } from "./util.ts";
import { vtOf } from "./ir.ts";
import { rawBits } from "./sroa.ts";
import { err } from "./pp.ts";
import { addOff, bitsAs, memx, mk, rvx, setVar, varNode } from "./expr.ts";
import { rv, stash } from "./expr-2.ts";
import { discard, tuExt } from "./expr-3.ts";
import { addressOf, assign } from "./expr-4.ts";
import {
  chooseAlternative,
  constantFor,
  extendWithGiven,
  formOfAddress,
  given,
  indexOfOperand,
  leaf,
  loweringLabel,
  loweringMoves,
  loweringNode,
  loweringNote,
  loweringTake,
  nameOfMemory,
  pinned,
  putOnStage,
  roomOnStage,
  sizeOfOperand,
  valueOrInitializer,
} from "./asm-statement.ts";
import { nodeForText, textWithOperands } from "./asm-statement-3.ts";
import { isFloat, isWide } from "./types.ts";

export function movesFor(tu: Tu, l: Lowering, register: u8, ty: u32, at: i64, base: string): [string, string] {
  const it: [string, string] | null = loweringMoves(
    l,
    register,
    tu.types[ty >>> 2].mt,
    int(tu.types[ty >>> 2].size & 0xffffffffn),
    nameOfMemory(at, base, l.arch),
  );
  if (it !== null) return it;
  return err(tu, "an operand does not fit in its register");
}

export function passIn(tu: Tu, l: Lowering, register: u8, value: Ex): void {
  const value2 = rv(tu, value);
  if (register === l.registers.stackPointer) return;
  const ty = tu.ir.nodes[value2.n].ty;
  if (
    !l.registers.ofVariables.and(constraintOne(register)).isZero() &&
    value2.k === ExKind.E_RV &&
    (ty <= F64 || (register >= VECTOR0 && ty !== F80))
  ) {
    const x = register < VECTOR0;
    const n = x ? rawBits(tu, value2.n) : bitsAs(tu, ty < F32 ? ty + 2 : ty, value2.n);
    const n2 = leaf(tu, n);
    l.inputs.push([register, n2]);
    return;
  }
  const isNarrow = value2.k === ExKind.E_RV && tu.types[value2.ty >>> 2].mt < I32;
  const value3 = isNarrow ? new Ex(value2.n, T_INT, value2.aux, value2.path, value2.k, value2.fl, value2.bfo, value2.bfw) : value2;
  const x: [i64, string] = putOnStage(tu, l, value3);
  const at: i64 = x[0];
  const base = x[1];
  const x2: [string, string] = movesFor(tu, l, register, value3.ty, at, base);
  const load = x2[0];
  l.ahead += load;
}

export function passOut(tu: Tu, l: Lowering, register: u8, to: Ex): void {
  const mt = tu.types[to.ty >>> 2].mt;
  if (register === l.registers.stackPointer) {
    const n = mk(tu, SPSAVE, I64, F_SIDE | 16, 0, 0, 0, 0);
    l.results.push([to, rvx(n, (to.ty & 0xfffffffc) >>> 0)]);
  } else if (
    !l.registers.ofVariables.and(constraintOne(register)).isZero() &&
    (mt <= F64 || (register >= VECTOR0 && mt >= V128 && mt < AGG))
  ) {
    const vt = vtOf(mt);
    const x = register < VECTOR0;
    const x2 = vt < F32;
    const held = x && !x2 ? vt - 2 : !x && x2 ? vt + 2 : vt;
    if (to.k === ExKind.E_VAR && held === mt) {
      l.outputs.push([register, to.n]);
      return;
    }
    const v = temp(tu, held);
    l.outputs.push([register, v]);
    const n = varNode(tu, v);
    const n2 = bitsAs(tu, vt, n);
    const n3 = mt < I32 ? tuExt(tu, mt, n2) : n2;
    l.results.push([to, rvx(n3, (to.ty & 0xfffffffc) >>> 0)]);
  } else {
    const x: [Ex, i64, string] = roomOnStage(tu, l, to.ty);
    const room = x[0];
    const at: i64 = x[1];
    const base = x[2];
    const x2: [string, string] = movesFor(tu, l, register, to.ty, at, base);
    const store = x2[1];
    l.behind += store;
    l.results.push([to, room]);
  }
}

export function halves(tu: Tu, e: Ex): [Ex, Ex] {
  const upper2 = addOff(tu, e.n, 8n);
  return [memx(e.n, T_ULLONG), memx(upper2, T_ULLONG)];
}

export function variableIn(tu: Tu, registers: ConstraintRegisters, register: u8, mt: u8): u32 {
  const v = newVar(tu, mt, 8, 8);
  tu.ir.vars[v].reg = ctz64(constraintRegistersForGenerator(registers, constraintOne(register)));
  return v;
}

export function takeResults(tu: Tu, l: Lowering): void {
  for (const item of l.outputs) {
    const register = item[0];
    const to = item[1];
    const from = variableIn(tu, l.registers, register, tu.ir.vars[to].mt);
    const n = varNode(tu, from);
    const n2 = setVar(tu, to, n);
    tuEval(tu, n2);
  }
  closeScope(tu);
  for (const item of l.results) {
    const to = item[0];
    const from = item[1];
    const from2 = rv(tu, from);
    const n = assign(tu, to, from2);
    discard(tu, n);
  }
}

export function decideOnForms(tu: Tu, l: Lowering, operands: StatementOperand[], allowed: Allowed[]): Gc<StatementForm[]> {
  const forms: Gc<StatementForm[]> = filled<StatementForm>(operands.length, { kind: StatementFormKind.Undecided });
  const end = operands.length;
  for (let i = 0; i < end; i++) {
    const n: u32 | null = constantFor(tu, operands[i], allowed[i]);
    if (n !== null) {
      const x2 = tu.ir.nodes[n].op;
      const next: StatementForm =
        x2 === LABELADDR
          ? { kind: StatementFormKind.Label, value: loweringLabel(l, tu.ir.nodes[n].a) }
          : { kind: StatementFormKind.Constant, value: loweringNode(l, n) };
      forms[i] = next;
    } else {
      const name = allowed[i].sameAs;
      if (name !== null) {
        const x: usize | null = indexOfOperand(tu, name, operands);
        const output: usize | null = x !== null && x < operands.length && operands[x].isOutput ? x : null;
        if (output === null) {
          return err(tu, `there is no output ${latin1(name)}`);
        }
        operands[output].first = operands[i].e;
        allowed[output].memory &&= allowed[output].registers.isZero();
        forms[i] = { kind: StatementFormKind.SameAs, value: output };
      } else if (allowedTakesNothingButConstants(allowed[i])) {
        const value = valueOrInitializer(tu, operands[i].e);
        const next: StatementForm = { kind: StatementFormKind.Constant, value: loweringNode(l, value.n) };
        forms[i] = next;
      } else {
        let holds = allowed[i].memory;
        if (holds) {
          const x2 = sizeOfOperand(tu, operands[i].e);
          holds = !(x2 === 1 || x2 === 2 || x2 === 4 || x2 === 8);
        }
        if (holds) allowed[i].registers = allowed[i].registers.and(new Wide(0xffffffff00000000n, 0xffffffffffffffffn));
      }
    }
  }
  const count = Math.min(operands.length, allowed.length);
  const all: Gc<Use[]> = [];
  for (let i = 0; i < count; i++) {
    const it = operands[i];
    const allowed2 = allowed[i];
    all.push(!it.isOutput ? Use.Read : it.isOutput && (it.first !== null || allowed2.isWrittenEarly) ? Use.Both : Use.Written);
  }
  const end2 = operands.length;
  const all2: Gc<usize[]> = [];
  for (let item = 0; item < end2; item++) {
    const x2 = forms[item];
    if (x2.kind !== StatementFormKind.Undecided) continue;
    all2.push(item);
  }
  for (const item of all2) {
    const it = operands[item];
    const x: u8 | null = pinned(tu, it.e);
    let x2: u8 | null;
    if (x !== null) {
      x2 = x;
    } else {
      const f = (): u8 | null => {
        const x3: Ex | null = it.first;
        if (x3 === null) return null;
        return pinned(tu, x3);
      };
      x2 = f();
    }
    let x3: u8 | null;
    if (x2 !== null) {
      const it2 = x2;
      x3 = !allowed[item].registers.and(constraintOne(it2)).isZero() || it2 === l.registers.stackPointer ? x2 : null;
    } else {
      x3 = null;
    }
    if (x3 !== null) {
      const register = x3;
      const isPair = isWide(tu, it.e.ty) && register < VECTOR0;
      loweringNote(l, constraintOne(register).mul(new Wide(1n, 0n).add(new Wide(2n, 0n).mul(new Wide(u64(bitOf(isPair)), 0n)))), all[item]);
      forms[item] = isPair
        ? { kind: StatementFormKind.Pair, first: register, second: register + 1 }
        : { kind: StatementFormKind.Register, value: register };
    } else if (allowed[item].registers.equals(constraintOne(l.registers.stackPointer))) {
      forms[item] = { kind: StatementFormKind.Register, value: l.registers.stackPointer };
    }
  }
  retain(all2, (given: usize): boolean => {
    const x = forms[given];
    if (x.kind === StatementFormKind.Undecided) return true;
    return false;
  });
  sortIndices(all2, (i: usize): u64 => {
    const choices: u64 = u64(allowed[i].registers.countOnes());
    const it = allowed[i];
    const stage: u64 = u64(bitOf(it.memory)) * (1n + u64(bitOf(choices !== 0n)));
    return wrapU64(stage << 16n) | wrapU64(choices << 1n) | u64(bitOf(all[i] === Use.Written));
  });
  for (const item of all2) {
    const e = operands[item].e;
    const among = allowed[item].registers;
    const how = all[item];
    const isPair = isWide(tu, e.ty) && int(among.low & 0xffffffffn) !== 0;
    const register: u8 | null = loweringTake(l, among, how, isPair && l.arch === Arch.Arm64);
    let x: StatementForm;
    if (register !== null && isPair && l.arch === Arch.Arm64) {
      x = { kind: StatementFormKind.Pair, first: register, second: register + 1 };
    } else if (register !== null && isPair) {
      const x2: u8 | null = loweringTake(l, among, how, false);
      x = x2 !== null ? { kind: StatementFormKind.Pair, first: register, second: x2 } : { kind: StatementFormKind.Undecided };
    } else if (register !== null) {
      x = { kind: StatementFormKind.Register, value: register };
    } else if (register === null && !allowed[item].memory) {
      x = { kind: StatementFormKind.Undecided };
    } else {
      done5: {
        if (register === null) {
          let holds = among.isZero();
          if (holds) {
            const x3 = e.k;
            holds = x3 === ExKind.E_VAR || x3 === ExKind.E_MEM;
          }
          if (holds && (e.fl & X_BITFIELD) === 0) {
            const address = addressOf(tu, e).n;
            const x2: [i64, string] = formOfAddress(tu, l, address, Use.Read);
            const offset: i64 = x2[0];
            const base = x2[1];
            x = { kind: StatementFormKind.Memory, first: offset, second: base };
            break done5;
          }
        }
        const ty = operands[item].isOutput ? e.ty : rv(tu, e).ty;
        const x2: [Ex, i64, string] = roomOnStage(tu, l, ty);
        const room = x2[0];
        const x3: Ex | null = operands[item].first;
        const first: Ex | null = x3 !== null ? x3 : !operands[item].isOutput ? e : null;
        if (first !== null) {
          const first2 = rv(tu, first);
          const n = assign(tu, room, first2);
          discard(tu, n);
        }
        if (operands[item].isOutput) {
          const next = e.k === ExKind.E_MEM ? stash(tu, e.n) : e.n;
          operands[item].e = operands[item].e.withN(next);
          l.results.push([operands[item].e, room]);
        }
        const x4: [i64, string] = formOfAddress(tu, l, room.n, Use.Read);
        const offset: i64 = x4[0];
        const base = x4[1];
        x = { kind: StatementFormKind.Memory, first: offset, second: base };
      }
    }
    forms[item] = x;
    const x3 = forms[item];
    if (x3.kind === StatementFormKind.Undecided) return err(tu, "there are not enough registers for the operands");
  }
  return forms;
}

export function passOperands(tu: Tu, l: Lowering, it: Parsed, forms: StatementForm[], allowed: Allowed[]): void {
  const end = forms.length;
  const all: Gc<usize[]> = [];
  for (let item = 0; item < end; item++) {
    all.push(item);
  }
  sortIndices(all, (i: usize): u64 => {
    const x = forms[i];
    if (x.kind === StatementFormKind.Register) {
      const register = x.value;
      return u64(register);
    }
    return 0n;
  });
  let leftOnStack: usize = 0;
  for (let i = all.length - 1; i >= 0; i--) {
    const i2 = all[i];
    const operand = it.operands[i2];
    let holds = operand.isOutput && operand.e.k === ExKind.E_MEM;
    if (holds) {
      const x2 = forms[i2];
      holds = x2.kind === StatementFormKind.Register || x2.kind === StatementFormKind.Pair;
    }
    if (holds) {
      const address = stash(tu, operand.e.n);
      const x: Ex | null = operand.first;
      if (x !== null && x.k === ExKind.E_MEM && x.n === operand.e.n) operand.first = x.withN(address);
      operand.e = operand.e.withN(address);
    }
    const value: Ex | null = operand.isOutput ? operand.first : operand.e;
    const x = forms[i2];
    if (x.kind === StatementFormKind.Register && value !== null) {
      const register = x.value;
      passIn(tu, l, register, value);
      leftOnStack += bitOf(register >= X87_0 && !operand.isOutput && it.clobbered.and(constraintOne(register)).isZero());
    } else if (x.kind === StatementFormKind.Pair && value !== null) {
      const low = x.first;
      const high = x.second;
      const value2 = toWide(tu, value, T_U128);
      passIn(tu, l, low, rvx(value2.n, T_ULLONG));
      passIn(tu, l, high, rvx(value2.aux, T_ULLONG));
    }
  }
  for (const item of all) {
    if (!it.operands[item].isOutput) continue;
    const to = it.operands[item].e;
    const x = forms[item];
    if (x.kind === StatementFormKind.Register) {
      const register = x.value;
      const x2: Bytes | null = allowed[item].condition;
      if (x2 !== null) {
        const condition = latin1(x2);
        const name = (modifier: u8): string => nameOfRegister(register, 0, modifier, l.arch) ?? "";
        const x4 = l.arch;
        let x3: string;
        if (x4 === Arch.X64) {
          const result = name(ch("b"));
          x3 = `set${condition} ${result}\nmovzbl ${result}, ${name(ch("k"))}\n`;
        } else {
          x3 = `cset ${name(ch("w"))}, ${condition}\n`;
        }
        l.behind += x3;
      }
      passOut(tu, l, register, to);
    } else if (x.kind === StatementFormKind.Pair) {
      const low = x.first;
      const high = x.second;
      const all2: u8[] = [low, high];
      const parts: [Ex, Ex] = halves(tu, to);
      const all3: Ex[] = [parts[0], parts[1]];
      for (let i = 0; i < 2; i++) {
        const register = all2[i];
        const half = all3[i];
        passOut(tu, l, register, half);
      }
    }
  }
  const more = "fstp %st(0)\n".repeat(leftOnStack);
  l.behind += more;
}

export function lowerAsm(tu: Tu, it: Parsed, origin: u32): void {
  const target = tu.g.options.target;
  const registers = constraintRegistersOf(target);
  const framePointer = registers.framePointer;
  const kept2 = it.clobbered.and(new Wide(0xffffffffffffffffn, 0xffffn)).or(tu.asm.reserved).or(constraintOne(framePointer));
  const l = new Lowering(
    registers,
    target,
    [kept2, kept2],
    !it.clobbered.and(constraintOne(framePointer)).isZero() || it.operands.some(x => pinned(tu, x.e) === framePointer),
    [],
    [],
    [],
    [],
    [],
    null,
    "",
    "",
  );
  if (tu.g.tier.isOptimizing) {
    if (!lowerAsmLate(tu, it, l)) tu.f.flags = (tu.f.flags | FN_NO_TIER) >>> 0;
    return;
  }
  const all: Gc<Buf[]> = [];
  for (const item of it.operands) {
    all.push(item.constraint.clone());
  }
  const allowed: Gc<Allowed[]> = chooseAlternative(tu, all, it.operands);
  const forms: Gc<StatementForm[]> = decideOnForms(tu, l, it.operands, allowed);
  passOperands(tu, l, it, forms, allowed);
  if (l.changesFramePointer && (tu.f.flags & FN_NAKED) === 0) {
    let push: string;
    let pop: string;
    const x = l.arch;
    if (x === Arch.X64) {
      push = "push %rbp\npush %rbp\n";
      pop = "pop %rbp\npop %rbp\n";
    } else {
      push = "str x29, [sp, #-16]!\n";
      pop = "ldr x29, [sp], #16\n";
    }
    l.ahead = inserted(l.ahead, 0, push);
    l.behind += pop;
  }
  const all2: Gc<u32[]> = [];
  for (const item of it.labels) {
    all2.push(label(tu));
  }
  const kind = l.behind === "" ? ch("l") : ch("x");
  const all3: Gc<usize[]> = [];
  for (const item of all2) {
    all3.push(loweringLabel(l, item));
  }
  const all4: Gc<string[]> = [];
  for (const item of all3) {
    all4.push(given(kind, item));
  }
  const text = new Buf();
  extendWithGiven(text, l.ahead);
  const buffer = textWithOperands(tu, it, forms, all4);
  text.add(buffer.bytes());
  const jump = l.arch === Arch.X64 ? "jmp" : "b";
  let behind: string = `\n${l.behind}`;
  if (!(l.behind === "") && l.arch === Arch.X64 && memmem(text.bytes(), BYTES_2E_INTEL__SYNTAX) !== null)
    behind = inserted(behind, 0, "\n.att_syntax");
  if (kind === ch("x") && all3.length !== 0) {
    const end = given(ch("x"), l.labels.length);
    behind += `${jump} ${end}\n`;
    for (const number of all3) {
      behind += `${given(ch("x"), number)}:\n${l.behind}${jump} ${given(ch("l"), number)}\n`;
    }
    behind += `${end}:\n`;
  }
  extendWithGiven(text, behind);
  openScope(tu, false);
  const scope = tu.f.scope;
  tu.ir.scopes[scope].own = constraintRegistersForGenerator(registers, l.taken[0].or(l.taken[1]));
  for (const item of l.inputs) {
    const register = item[0];
    const value = item[1];
    const v = variableIn(tu, registers, register, tu.ir.nodes[value].ty);
    const n = setVar(tu, v, value);
    tuEval(tu, n);
  }
  const n = nodeForText(tu, text.bytes(), origin, l.nodes, l.labels);
  tuEval(tu, n);
  takeResults(tu, l);
  if (all2.length !== 0) {
    const done2 = label(tu);
    jmp(tu, done2);
    const count = Math.min(all2.length, it.labels.length);
    for (let i = 0; i < count; i++) {
      const way = all2[i];
      const name = it.labels[i];
      place(tu, way);
      tu.f.scope = scope;
      stmt(tu, S_SCOPE, 0, scope, 0);
      takeResults(tu, l);
      goTo(tu, name);
    }
    place(tu, done2);
  }
}

export function nameOfOperand(tu: Tu, it: Parsed, forms: StatementForm[], index: usize, modifier: u8): Buf | null {
  const arch = tu.g.options.target;
  const e = it.operands[index].e;
  const size = sizeOfOperand(tu, e);
  const form2 = forms[index];
  let form: StatementForm;
  if (form2.kind === StatementFormKind.SameAs) {
    const output = form2.value;
    form = forms[output];
  } else {
    form = form2;
  }
  let name: string;
  if ((modifier === ch("z") || modifier === ch("Z")) && arch === Arch.X64) {
    const ofFloat =
      (form.kind === StatementFormKind.Memory || (form.kind === StatementFormKind.Late && !(form.second !== null))) && isFloat(tu, e.ty);
    const suffixes: Bytes = ofFloat ? BYTES_2D_2D_SLT : BYTES_BWLQ_2D;
    const at = ctz32(size);
    if (!(at < 5)) return null;
    name = utf8Of(suffixes[at]);
  } else {
    if (form.kind === StatementFormKind.Constant) {
      const node = form.value;
      return Buf.of(listed([HOLE, node, modifier]));
    }
    if (form.kind === StatementFormKind.Late && form.second !== null && modifier === 0) {
      const number = form.first;
      const isGeneral = form.second;
      if (arch === Arch.X64) {
        const bySize: Bytes = isGeneral ? BYTES_BWKQ_2D_2D_2D : BYTES_XXXXXTG;
        const at = ctz32(size);
        if (!(at < 7)) return null;
        return Buf.of(listed([HOLE, number, bySize[at]]));
      }
    }
    if (form.kind === StatementFormKind.Late) {
      const number = form.first;
      return Buf.of(listed([HOLE, number, modifier]));
    }
    done2: {
      if (form.kind === StatementFormKind.Label && modifier === 0) {
        const number = form.value;
        if (arch === Arch.X64) {
          name = `$${given(ch("l"), number)}`;
          break done2;
        }
      }
      if (form.kind === StatementFormKind.Label) {
        const number = form.value;
        name = given(ch("l"), number);
      } else if (form.kind === StatementFormKind.Memory && modifier === ch("H")) {
        const offset = form.first;
        const base = form.second;
        name = nameOfMemory(offset + 8n, base, arch);
      } else if (form.kind === StatementFormKind.Memory && modifier === ch("A")) {
        const offset = form.first;
        const base = form.second;
        name = `*${nameOfMemory(offset, base, arch)}`;
      } else if (form.kind === StatementFormKind.Memory) {
        const offset = form.first;
        const base = form.second;
        name = nameOfMemory(offset, base, arch);
      } else if (form.kind === StatementFormKind.Pair && modifier === ch("H")) {
        const high = form.second;
        const x: string | null = nameOfRegister(high, 8, 0, arch);
        if (x === null) return null;
        name = x;
      } else if (form.kind === StatementFormKind.Pair) {
        const low = form.first;
        const x: string | null = nameOfRegister(low, 8, modifier, arch);
        if (x === null) return null;
        name = x;
      } else if (form.kind === StatementFormKind.Register) {
        const register = form.value;
        const x: string | null = nameOfRegister(register, size, modifier, arch);
        if (x === null) return null;
        name = x;
      } else {
        return null;
      }
    }
  }
  const text = new Buf();
  extendWithGiven(text, name);
  return text;
}
