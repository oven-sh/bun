"use dough";
// Functions that touch far memory without tests. If it is not there, they are all left at once, down to the last call of a `Landing` by another function.
import { Fn, Ins, Op, VK } from "./ir.ts";
import { TK, Type, Types } from "./types.ts";

/** What can be added to an address */
export const FARTHEST = 2 ** 29 - 1;

/** `readFar(address, more)` and `writeFar(address, more, value)`. No program can name them. `ty` is what lies there. */
export function touchesFar(ins: Ins): boolean {
  return ins.op === Op.Prim && (ins.name === "readFar" || ins.name === "writeFar");
}

/** All is passed in registers. */
export function canLand(ts: Types, t: Type): boolean {
  const isWord = (p: Type): boolean => p.kind === TK.Class || p === ts.u64;
  return t.kind === TK.Fn && t.ret === ts.u64 && t.params.length <= 5 && t.params.every(isWord) && !t.own.includes(true);
}

function takesAnyBits(ts: Types, t: Type): boolean {
  if (t.kind !== TK.Int) return t === ts.u64 || t === ts.raw32 || t === ts.raw64 || t === ts.simd(64, 128);
  return [8, 16, 32].some(bits => t.hi - t.lo + 1 === 2 ** bits && (t.lo === 0 || t.lo === -(2 ** (bits - 1))));
}

export function isTypedTouch(ts: Types, ins: Ins): boolean {
  const t = ins.ty, args = ins.args;
  if (t === null || !takesAnyBits(ts, t) || ins.cases.length > 0 || args.length !== (ins.name === "readFar" ? 2 : 3)) return false;
  if (!ts.isSubtype(args[0].type, ts.i32) || args[1].kind !== VK.Const || args[1].type.kind !== TK.Int) return false;
  if (!(args[1].num >= 0 && args[1].num <= FARTHEST)) return false;
  if (ins.name === "readFar") return ins.dst !== null && ts.isSubtype(t, ins.dst.type);
  return ins.dst === null && (t.kind === TK.Int ? args[2].type.kind === TK.Int : ts.isSubtype(args[2].type, t));
}

function isKept(fn: Fn, ins: Ins): boolean {
  if (!fn.isLanded) return !touchesFar(ins) && ins.fn?.isLanded !== true;
  return ins.op !== Op.MoveOut && ins.op !== Op.MoveIn && ins.op !== Op.Drop && ins.op !== Op.Suspend;
}

/** What is against the rules: those functions have nothing to put in order when they are left, and only they call each other. */
export function againstLanding(ts: Types, fn: Fn): Ins | null {
  if (fn.isLanded && (fn.resumable || fn.isCtor || fn.directives.length > 0 || fn.vars.some(v => ts.needsDrop(v.type)))) return fn.blocks[0].last();
  for (const b of fn.blocks) for (const ins of b.ins) if (!isKept(fn, ins)) return ins;
  return null;
}
