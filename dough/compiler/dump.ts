"use dough";
import { Fn, Ins, PK, Place, VK, Var } from "./ir.ts";

const OPS =
  "nop mov conv load store borrow addr moveout movein drop zero len bin un is new call callslot callvalue prim factdef factuse catch suspend assume require touch jmp br switch ret throw trap";

function variable(v: Var): string {
  if (v.kind === VK.Const) return v.type.isNumber() ? String(v.num) : v.type.toString();
  return (v.kind === VK.Global ? "g" : "v") + v.id + (v.name === "" ? "" : "_" + v.name);
}

function place(p: Place): string {
  let s = (p.deref ? "*" : "") + variable(p.base);
  for (const step of p.projs) s += step.kind === PK.Field ? "." + step.field!.name : step.kind === PK.Index ? "[" + variable(step.index!) + "]" : ".*";
  return s;
}

export function instruction(ins: Ins): string {
  let s = (ins.dst === null ? "" : variable(ins.dst) + ": " + ins.dst.type.toString() + " = ") + OPS.split(" ")[ins.op];
  s += ins.checked ? "!" : "";
  for (const part of [ins.name, ins.fn?.name ?? "", ins.slot?.name ?? "", ins.ty?.toString() ?? ""]) if (part !== "") s += " " + part;
  if (ins.sub !== 0) s += " #" + ins.sub;
  if (ins.token >= 0) s += " t" + ins.token + "<" + ins.source;
  if (ins.place !== null) s += " " + place(ins.place);
  for (const v of [ins.a, ins.b, ...ins.args]) if (v !== null) s += " " + variable(v);
  for (const b of [ins.to, ins.other, ...ins.targets]) if (b !== null) s += " B" + b.order;
  return ins.throws && ins.handler !== null ? s + " catch B" + ins.handler.order : s;
}

export function dump(fn: Fn): string {
  let s = fn.name + "(" + fn.params.map(v => variable(v) + ": " + v.type.toString()).join(", ") + ")\n";
  for (const b of fn.blocks) {
    s += " B" + b.order + (b.isLoop ? " loop to " + b.loopEnd : "") + (b.reachable ? "" : " unreachable") + "\n";
    for (const ins of b.ins) s += "    " + instruction(ins) + "\n";
  }
  return s;
}
