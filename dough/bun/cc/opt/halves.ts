// Numbers of single precision that are kept in the lower half of a double do not go through integers.
import { i64 } from "dough";
import { Ins, Op, Ty } from "./ir.ts";
import { P, P3A, Shape } from "./lanes.ts";
import { Code } from "./machine.ts";
import type { Pass } from "./pass.ts";
import { scalar } from "./vectors.ts";

export const isBitsOf = (v: Ins, ty: Ty): boolean => v.op === Op.Bitcast && v.a.ty === ty;

function masked(p: Pass, op: Op, v: Ins, mask: i64): Ins {
  const it = p.fn.make2(Op.Lanes, Ty.V128, p.un(Op.Bitcast, Ty.V128, v), p.fn.vector(mask, 0n));
  [it.x, it.y] = [Code.Sse | Code.X0f | (op === Op.And ? 0x54 : 0x57), Shape.Commutes];
  return p.value(it);
}

function alone(p: Pass, v: Ins): Ins {
  const it = p.fn.make1(Op.Lanes, Ty.V128, v);
  it.x = P | 0x6e;
  return p.value(it);
}

/** The upper half of a word, with a number of single precision below it */
function merged(p: Pass, upper: Ins, lower: Ins): Ins | null {
  if (upper.op !== Op.And || !upper.b.is(-0x100000000n)) return null;
  if (lower.op !== Op.Zext || !isBitsOf(lower.a, Ty.F32)) return null;
  const [word, v] = [upper.a, lower.a.a];
  const isHeld = isBitsOf(word, Ty.F64);
  const into = isHeld ? word.a : p.un(Op.Bitcast, Ty.F64, word);
  const opcode = [0x58, 0x5c, 0x59, 0x5e, 0x51].at([Op.Add, Op.Sub, Op.Mul, Op.Div, Op.Sqrt].indexOf(v.op) >>> 0);
  const isBelow = (it: Ins): boolean =>
    it.op === Op.Bitcast && it.a.op === (isHeld ? Op.Bitcast : Op.Trunc) && it.a.a === (isHeld ? into : word);
  const isAlone = v.uses === 1 && lower.uses === 1 && lower.a.uses === 1;
  const isDone = opcode !== undefined && !p.world.isArm64 && isAlone && isBelow(v.a);
  const first = p.un(Op.Bitcast, Ty.V128, into);
  const it = p.fn.make2(Op.Lanes, Ty.V128, first, !isDone ? p.un(Op.Bitcast, Ty.V128, v) : v.op === Op.Sqrt ? first : v.b);
  if (isDone) [it.x, it.y] = [scalar(Ty.F32, opcode!), v.op === Op.Sqrt ? Shape.InRegister : Shape.Inserts | Shape.Partly];
  else if (p.world.isArm64) [it.x, it.y, it.imm] = [P3A | 0x0c, Shape.Imm8, 1n];
  else [it.x, it.y] = [scalar(Ty.F32, 0x10), Shape.InRegister];
  return p.value(it);
}

/** A vector that begins with what `i` makes of an integer, where that has come from floats by halves */
export function withoutWords(p: Pass, i: Ins): Ins | null {
  const a = i.a;
  if (i.ty === Ty.F32) return a.op === Op.Trunc && isBitsOf(a.a, Ty.F64) ? p.un(Op.Bitcast, Ty.V128, a.a.a) : null;
  if (a.op === Op.Or) return merged(p, a.a, a.b) ?? merged(p, a.b, a.a);
  if (p.world.isArm64) return null;
  if (a.op === Op.Zext && isBitsOf(a.a, Ty.F32)) return masked(p, Op.And, a.a.a, 0xffffffffn);
  if (a.op === Op.Zext && a.uses === 1 && a.a.op === Op.Load && a.a.uses === 1 && a.a.ty === Ty.I32) return alone(p, a.a);
  const isOfSign = a.op === Op.And ? a.b.is(0x7fffffffn) : a.op === Op.Xor && a.b.is(0x80000000n);
  return isOfSign && isBitsOf(a.a, Ty.F64) ? masked(p, a.op, a.a.a, a.b.imm) : null;
}
