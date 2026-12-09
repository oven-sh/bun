"use dough";
import { B, Fn, Ins, Op, VK, Var } from "./ir.ts";
import { replace } from "./order.ts";
import { eachOperand } from "./template.ts";
import { TK, Types } from "./types.ts";

function isFloat(v: Var): boolean {
  return v.type.kind === TK.F64 || v.type.kind === TK.F32;
}

/** It makes no difference to it which NaN it gets. */
function tolerates(ins: Ins, users: Map<Var, Gc<Ins[]>>): boolean {
  const dst = ins.dst;
  if (dst === null || dst.kind !== VK.Temp || dst.addressed || (ins.checked && dst.type.kind !== TK.F32) || ins.wraps) return false;
  if (ins.op === Op.Prim) return ins.signature?.takes.every(t => t.isRaw) === true;
  if (ins.op === Op.Bin || ins.op === Op.Un) return true;
  if (ins.op !== Op.Mov && ins.op !== Op.Conv) return false;
  return dst.type.kind === TK.F64 || (dst.type.kind === TK.F32 && users.get(dst)?.every(u => tolerates(u, users)) === true);
}

function applied(fn: Fn, like: Ins, to: Var): Ins {
  const c = like.clone();
  c.module = like.module;
  c.args = [to];
  c.dst = new Var(fn.vars.length, VK.Temp, c.signature!.gives);
  c.isStable = true;
  fn.vars.push(c.dst);
  return c;
}

/** `numberOf` is put off until a number is needed. The definitions have been counted. */
export function keepRaw(fn: Fn, ts: Types): void {
  const isSeed = (ins: Ins): boolean => ins.name === "floatOf" && ins.args[0].defs === 1 && ins.args[0].def?.name === "bitsOf" && ins.args[0].def!.args[0].defs === 1;
  if (!fn.blocks.some(b => b.ins.some(isSeed))) return;
  const all = fn.blocks.flatMap(b => b.ins.slice());
  const seeds = all.filter(isSeed);
  const [toNumber, toBits] = [seeds[0].clone(), seeds[0].args[0].def!];
  toNumber.module = seeds[0].module;
  const users = new Map<Var, Gc<Ins[]>>();
  for (const ins of all) eachOperand(ins, v => void (users.has(v) ? users.get(v)!.push(ins) : users.set(v, [ins])));
  const raw = new Set<Var>();
  for (const ins of seeds) {
    const bits = ins.args[0].def!;
    bits.isStable = true;
    ins.op = Op.Mov;
    ins.a = bits.args[0];
    ins.args = [];
    ins.signature = null;
    ins.name = "";
    raw.add(ins.dst!);
  }
  for (const v of raw) {
    v.type = v.type.kind === TK.F64 ? ts.raw64 : ts.raw32;
    for (const ins of users.get(v)?.slice() ?? []) if (ins.op !== Op.Prim && tolerates(ins, users) && isFloat(ins.dst!)) raw.add(ins.dst!);
  }
  for (const b of fn.blocks) {
    b.ins = b.ins.flatMap(ins => {
      const before: Ins[] = [];
      const needed = new Set<Var>();
      eachOperand(ins, v => void (raw.has(v) && !tolerates(ins, users) && needed.add(v)));
      for (const v of needed) {
        const bits = applied(fn, toBits, v);
        const pure = applied(fn, toNumber, bits.dst!);
        before.push(bits, pure);
        replace(ins, v, pure.dst!);
      }
      return [...before, ins];
    });
  }
}

/** An integer that goes round a loop only to be made a double is made one at once. The definitions have been counted. */
export function keepFloating(fn: Fn, ts: Types): void {
  const users = new Map<Var, Gc<Ins[]>>();
  const wanted = new Set<Var>();
  const isCopy = (ins: Ins): boolean => ins.op === Op.Mov && ins.dst!.defs === 1 && ins.a!.defs > 1;
  for (const b of fn.blocks) {
    for (const ins of b.ins) {
      const copy = !b.cold && ins.op === Op.Conv && ins.dst!.type === ts.f64 && ins.a!.defs === 1 ? ins.a!.def : null;
      if (copy !== null && isCopy(copy) && copy.a!.type === ts.i32 && copy.a!.kind === VK.Temp && !copy.a!.addressed) wanted.add(copy.a!);
    }
  }
  if (wanted.size === 0) return;
  for (const b of fn.blocks) for (const ins of b.ins) eachOperand(ins, v => void (users.has(v) ? users.get(v)!.push(ins) : users.set(v, [ins])));
  const isContent = (ins: Ins): boolean => (ins.op === Op.Conv ? !ins.wraps && (ins.dst!.type === ts.f64 || ins.dst!.type === ts.any) : ins.op === Op.Mov && wanted.has(ins.dst!));
  for (let size = -1; size !== wanted.size; ) {
    size = wanted.size;
    for (const home of [...wanted]) if (!users.get(home)!.every(ins => isCopy(ins) && users.get(ins.dst!)?.every(isContent) !== false)) wanted.delete(home);
  }
  for (const b of fn.blocks) for (const ins of b.ins) if (ins.dst !== null && wanted.has(ins.dst) && ins.op !== Op.Mov) return;
  for (const home of wanted) for (const v of [home, ...users.get(home)!.map(ins => ins.dst!)]) v.type = ts.f64;
  for (const b of wanted.size === 0 ? [] : fn.blocks) {
    for (const ins of b.ins) if (ins.dst?.type === ts.f64 && (ins.op === Op.Mov || ins.op === Op.Conv)) ins.op = ins.a!.type.kind === TK.Int ? Op.Conv : ins.a!.type === ts.f64 ? Op.Mov : ins.op;
  }
}
