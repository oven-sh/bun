"use dough";
// Each time that an arrow function is evaluated there is a new function. If it captures nothing, only a comparison shows that.
import { getenv } from "dough";
import { B, Fn, Ins, Op, VK, Var, lineOf } from "./ir.ts";
import { Program } from "./program.ts";
import { TK, Type } from "./types.ts";

const BY_ADDRESS = ["addressHash", "hashOfKey", "sameWord", "asWord"];

function compared(ins: Ins): Var[] {
  if (ins.op === Op.Prim) return BY_ADDRESS.includes(ins.name) ? ins.args.slice() : [];
  if (ins.op === Op.Conv) return ins.dst!.type.has(TK.Any) ? [ins.a!] : [];
  const isTest = ins.op === Op.Bin && (ins.sub === B.Eq || ins.sub === B.Ne);
  return isTest && ins.a!.kind !== VK.Const && ins.b!.kind !== VK.Const ? [ins.a!, ins.b!] : [];
}

export function shareBareFunctions(p: Program, fns: Fn[]): void {
  const told = new Set<Type>();
  for (const fn of fns) {
    for (const ins of fn.blocks.flatMap(b => b.ins.slice())) {
      for (const t of compared(ins).flatMap(v => [v.type, ...v.type.members])) {
        if (t.kind !== TK.Fn || told.has(t)) continue;
        told.add(t);
        if (getenv("DOUGH_DUMP") === ":bare") console.error(lineOf(fn.module, ins.pos), fn.name, t.toString());
      }
    }
  }
  for (const b of fns.flatMap(fn => fn.blocks.slice())) {
    for (let i = 1; i < b.ins.length; i++) {
      const made = b.ins[i - 1], ins = b.ins[i], c = made.op === Op.New ? made.dst!.type.cls! : null;
      if (c === null || !c.isClosure || c.fields.length > 0 || told.has(c.fnType!) || ins.op !== Op.Conv || ins.a !== made.dst || ins.dst!.type !== c.fnType) continue;
      made.op = Op.Nop;
      made.dst = null;
      ins.op = Op.Mov;
      (ins.a = p.constant(c.fnType!, 0, "")).cell = c;
    }
  }
}
