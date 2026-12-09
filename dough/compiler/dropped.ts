"use dough";
// What a function returns is dropped if it is taken for `void`. JavaScript keeps it, so nobody may look at the result of such a call.
import { F, K, Node } from "./ast.ts";
import { Diag, Fn, Ins, lineOf, Op } from "./ir.ts";
import { Program } from "./program.ts";
import { TK, Type } from "./types.ts";

/** The value of `n` is ignored or returned, and so is that of the calls which give it. */
export function destine(n: Node, fate: F): void {
  if (n.kind === K.Call) n.flags |= fate;
  else if (n.kind === K.Cond) destine(n.b!, fate), destine(n.c!, fate);
  else if (n.kind === K.Logical) destine(n.b!, fate);
  else if (n.kind === K.Seq) destine(n.list[n.list.length - 1], fate);
  else if (n.kind === K.OptChain || n.kind === K.As || n.kind === K.NonNull) destine(n.a!, fate);
}

function count(n: Node | null, fits: (part: Node) => boolean, entersFunctions: boolean): int {
  if (n === null || (n.kind === K.Func && !entersFunctions)) return 0;
  let sum = fits(n) ? 1 : 0;
  for (const part of [n.a, n.b, n.c, n.d, ...n.list]) sum += count(part, fits, entersFunctions);
  return sum;
}

/** `const r = call`, in a function that does nothing with `r` but return it */
export function isOnlyReturned(call: Node, within: Node): boolean {
  let name = "";
  count(within.a, n => n.kind === K.Decl && n.b === call && n.a!.kind === K.Ident && (name = n.a!.str) === "", false);
  const isIt = (n: Node | null): boolean => n?.kind === K.Ident && n!.str === name;
  return name !== "" && !within.has(F.Async | F.Star) && count(within, isIt, true) === 1 + count(within.a, n => n.kind === K.Return && isIt(n.a), false);
}

export function checkDropped(p: Program, fns: Fn[]): void {
  const calls: Ins[] = [], callers: Fn[] = [], types = new Set<Type>();
  for (const fn of fns) for (const b of fn.blocks) for (const ins of b.ins) if (ins.isLooked || ins.isPassedOn) calls.push(ins), callers.push(fn);
  const hides = (ins: Ins): boolean => {
    if (ins.op === Op.Call) return ins.fn!.drops || (ins.fn!.ret!.kind !== TK.Undef && ins.fn!.ret!.kind !== TK.Never);
    return ins.op === Op.CallSlot ? [...ins.slot!.impls.values()].some(fn => fn.drops) : (p.guest !== null && p.usual === null && ins.ty!.ret!.kind === TK.Undef) || types.has(p.types.plain(ins.ty!));
  };
  for (let more = calls.length > 0; more; ) {
    more = false;
    for (const c of p.classes) if (c.code?.drops === true && c.fnType !== null) types.add(p.types.plain(c.fnType));
    for (let before = -1; before < types.size; ) {
      before = types.size;
      for (const [from, to] of p.standing) if (to.ret!.kind === TK.Undef && (types.has(p.types.plain(from)) || (from.ret!.kind !== TK.Undef && from.ret!.kind !== TK.Never))) types.add(p.types.plain(to));
    }
    for (const [i, ins] of calls.entries()) if (ins.isPassedOn && !callers[i].drops && hides(ins)) more = callers[i].drops = true;
  }
  for (const [i, ins] of calls.entries()) {
    if ((ins.isPassedOn && (callers[i].adapts || callers[i].ret!.kind === TK.Undef)) || !hides(ins)) continue;
    const d = new Diag("void", "What this calls may return something all the same, which has been dropped", callers[i].module, ins.pos, []);
    for (const c of p.classes) if (ins.op === Op.CallValue && c.code?.drops === true && c.fnType !== null && p.types.plain(c.fnType) === p.types.plain(ins.ty!)) d.notes.push("by " + lineOf(c.code!.module, c.code!.pos));
    for (const [from, to] of p.standing) if (ins.op === Op.CallValue && p.types.plain(to) === p.types.plain(ins.ty!)) d.notes.push("a " + from.toString() + " stands for it");
    d.fn = callers[i];
    p.diags.push(d);
    const guesses = p.types.guesses;
    if (p.guest !== null && p.usual !== null && guesses?.seesVoid === false) guesses!.seesVoid = guesses!.hasNewBearers = true;
  }
}
