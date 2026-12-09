"use dough";
import { B, Diag, Fn, Ins, Op, VK, Var } from "./ir.ts";
import { Cpu, Program } from "./program.ts";
import { TK, Type } from "./types.ts";

const NAMES = ["avx2", "avx512", "aes", "aes", "sha", "avx3"];

/** What the processor has if there is a value of `t`. */
function provenBy(t: Type): i32 {
  if (t.kind === TK.Simd) return t.hi === 512 ? Cpu.Avx3 | Cpu.Avx2 : t.hi === 256 ? Cpu.Avx2 : 0;
  const c = t.kind === TK.Struct || (t.kind === TK.Class && t.cls!.isClosure) ? t.cls! : null;
  if (c === null) return 0;
  let mask = Math.max(c.cpu, 0);
  for (const f of c.fields) mask |= provenBy(f.type);
  return mask;
}

/** What it takes to hold a value of `t`. */
function neededFor(t: Type): i32 {
  let mask = t.kind === TK.Simd ? provenBy(t) : 0;
  if (t.kind === TK.Struct) for (const f of t.cls!.fields) mask |= neededFor(f.type);
  if (t.kind === TK.Union) for (const m of t.members) mask |= neededFor(m);
  return mask;
}

/** The C compiler may use what a function is compiled for from its first instruction on, so only arguments count: its own, and those of who has made its closures. */
export function checkCpu(p: Program, fn: Fn): void {
  fn.cpu = 0;
  for (let f: Fn | null = fn; f !== null; f = f.anchor) for (const v of f.params) fn.cpu |= provenBy(v.type);
  for (const b of fn.blocks) {
    for (const ins of b.ins) {
      let mask = 0;
      for (const v of [ins.dst, ins.a, ins.b]) if (v !== null) mask |= neededFor(v.type);
      for (const v of ins.args) mask |= ins.op === Op.Prim ? provenBy(v.type) : neededFor(v.type);
      const call = ins.op === Op.Call && ins.fn!.inline && ins.fn!.module.isLib;
      if (call) for (const v of ins.args) mask |= provenBy(v.type);
      const missing = mask & ~fn.cpu;
      if (missing === 0) continue;
      const text = "This needs " + NAMES[31 - Math.clz32(missing)] + ". Put it in a function that takes the Cpu as an argument";
      const d = new Diag("cpu", text, fn.module, ins.pos, []);
      d.fn = fn;
      p.diags.push(d);
    }
  }
}

function valueOf(v: Var): number | null {
  if (v.kind === VK.Const || v.type.isSingleton()) return v.kind === VK.Const ? v.num : v.type.lo;
  const def = v.defs === 1 && !v.addressed ? v.def : null;
  if (def === null || v.type.kind !== TK.Int) return null;
  if (def.op === Op.Mov || def.op === Op.Conv) return def.a!.type.kind === TK.Int ? valueOf(def.a!) : null;
  const a = def.op === Op.Bin ? valueOf(def.a!) : null;
  const b = a === null ? null : valueOf(def.b!);
  if (a === null || b === null) return null;
  return def.sub === B.Add ? a + b : def.sub === B.Sub ? a - b : def.sub === B.Mul ? a * b : def.sub === B.And ? a & b : null;
}

function makeConstant(p: Program, fn: Fn, ins: Ins, i: int): void {
  const t = ins.args[i].type;
  const value = valueOf(ins.args[i]);
  if (value !== null && value >= t.lo && value <= t.hi) {
    ins.args[i] = p.constant(t, value, "");
    return;
  }
  p.diags.push(new Diag("constant", "This is part of the instruction, so it has to be a constant", ins.module ?? fn.module, ins.pos, []));
}

/** Once functions are inlined. */
export function checkImmediates(p: Program, fn: Fn): void {
  for (const b of fn.blocks) {
    for (const ins of b.ins) for (let i = 0; ins.immediates >> i !== 0; i++) if (((ins.immediates >> i) & 1) !== 0) makeConstant(p, fn, ins, i);
  }
}
