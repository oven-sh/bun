"use dough";
import { countDefinitions } from "./inline.ts";
import { Block, Fn, Ins, Op } from "./ir.ts";
import { layOut } from "./order.ts";
import { Program } from "./program.ts";
import { TK } from "./types.ts";

/** An object that is thrown and caught in one function is a variable like any other. */
export function jumpToHandlers(p: Program, fn: Fn): void {
  const isNear = (b: Block): boolean => {
    const last = b.last(), def = last.op === Op.Throw && last.a!.defs === 1 ? last.a!.def : null;
    return def?.op === Op.Conv && def!.a!.type.kind === TK.Class && last.handler?.ins[0].op === Op.Catch && !last.handler!.isLoop;
  };
  const near = fn.resumable || fn.directives.includes("use threaded") ? [] : fn.blocks.filter(b => b.reachable && isNear(b));
  if (near.length === 0) return;
  const rests = new Map<Block, Block>();
  for (const first of near) {
    const b = rests.get(first) ?? first, thrown = b.ins.pop()!, handler = thrown.handler!, move = new Ins(Op.Mov, thrown.pos), jump = new Ins(Op.Jmp, thrown.pos);
    if (!rests.has(handler)) {
      const rest = new Block(p.nextVar++), on = new Ins(Op.Jmp, thrown.pos);
      rest.ins = handler.ins.splice(1);
      rest.cold = handler.cold;
      rest.isUnsettled = handler.isUnsettled;
      rest.reachable = true;
      on.to = rest;
      handler.ins.push(on);
      rests.set(handler, rest);
      fn.blocks.push(rest);
    }
    move.dst = handler.ins[0].dst;
    move.a = thrown.a;
    jump.to = rests.get(handler)!;
    b.ins.push(move, jump);
  }
  layOut(fn);
  countDefinitions(fn);
}
