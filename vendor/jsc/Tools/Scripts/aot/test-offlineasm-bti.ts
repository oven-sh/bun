#!/usr/bin/env bun
// Where offlineasm inserts BTI with BRANCH_TARGET_IDENTIFICATION.

import { arm64InsertBTI } from "../../../Source/JavaScriptCore/offlineasm/arm64.ts";
import {
  Address,
  Immediate,
  Instruction,
  Label,
  LabelReference,
  noOrigin,
  RegisterID,
  type Node,
} from "../../../Source/JavaScriptCore/offlineasm/ast.ts";

function label(name: string, { isGlobal = true, alignTo = 0n } = {}): Label {
  const result = Label.forName(noOrigin, name, true);
  if (alignTo) result.setAligned(new Immediate(noOrigin, alignTo));
  else result.global = isGlobal;
  return result;
}
const instruction = (opcode: string, ...operands: Node[]) => new Instruction(noOrigin, opcode, operands);
const lower = (...nodes: Node[]) =>
  arm64InsertBTI(nodes)
    .map(node => (node instanceof Instruction ? node.opcode : "label"))
    .join(" ");

const register = RegisterID.forName(noOrigin, "t0");
const tag = new Immediate(noOrigin, 1n);
const nonGlobal = label("_nonGlobal", { isGlobal: false });
const reference = new LabelReference(noOrigin, nonGlobal);
const failures = [
  ["label indirectCallOrJumpTarget nop", lower(label("_function"), instruction("nop"))],
  ["label indirectJumpTarget nop", lower(label("_llint_op_add"), instruction("nop"))],
  ["label indirectJumpTarget ret", lower(label("_slot", { alignTo: 64n }), instruction("ret"))],
  ["label label indirectJumpTarget nop", lower(label("_llint_op_sub"), label("_llint_op_sub_wide16"), instruction("nop"))],
  ["label label indirectCallOrJumpTarget nop", lower(label("_called"), label("_llint_op_mul"), instruction("nop"))],
  ["label nop", lower(label("_private", { isGlobal: false }), instruction("nop"))],
  ["jmp label nop", lower(instruction("jmp", reference), nonGlobal, instruction("nop"))],
  ["pcrtoaddr label indirectCallOrJumpTarget nop", lower(instruction("pcrtoaddr", reference, register), nonGlobal, instruction("nop"))],
  ["jmp", lower(instruction("jmp", register))],
  ["move indirectTailCall", lower(instruction("jmp", register, tag))],
  ["loadp indirectTailCall", lower(instruction("jmp", new Address(noOrigin, register, new Immediate(noOrigin, 8n)), tag))],
].filter(([expected, got]) => expected !== got);
for (const [expected, got] of failures) console.log(`FAIL\n  expected ${expected}\n  got      ${got}`);
console.log(`offlineasm: ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
