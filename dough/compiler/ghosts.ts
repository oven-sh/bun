"use dough";
// This comes after the proof, so it is trusted. It only takes ways away.
import { countDefinitions } from "./inline.ts";
import { B, Block, Fn, Ins, Op, Var } from "./ir.ts";
import { eachNext } from "./order.ts";
import { Program } from "./program.ts";
import { TK } from "./types.ts";

const NEVER = new Set<string>(["isSpecialized", "isProfiled", "isInlined", "isGiven", "isWrapper", "isGeneral", "isCool", "isUneventful", "isNew", "isAstray", "isCodeKnown", "isMarkKnown", "isAsSeen", "ignoresSign"]);

/** 1 or 0 where nothing has been specialized, or -1 if that depends. */
function outcome(v: Var): int {
  const def = v.defs === 1 && !v.addressed && !v.zeroed ? v.def : null;
  if (def?.op === Op.Prim) return NEVER.has(def.name) ? 0 : -1;
  if (def?.op === Op.Mov) return outcome(def.a!);
  const inner = def?.op === Op.Un && def.sub === B.Not ? outcome(def.a!) : -1;
  return inner < 0 ? -1 : 1 - inner;
}

/** What is there for a specializer to read does not run as it is. */
export function dropWhatIsForSpecializers(p: Program, fn: Fn): void {
  for (const b of fn.blocks) {
    for (const ins of b.ins) {
      if (ins.op !== Op.Load || ins.place!.projs.at(-1)?.field?.isHint !== true) continue;
      ins.a = p.constant(ins.place!.type.kind === TK.Bool ? p.types.no : p.types.range(0, 0), 0, "");
      ins.op = Op.Mov;
      ins.place = null;
    }
  }
  if (!fn.blocks.some(b => b.ins.some(ins => ins.op === Op.Prim && NEVER.has(ins.name)))) return;
  countDefinitions(fn);
  for (const b of fn.blocks) {
    const at = b.ins.findIndex(ins => ins.op === Op.Conv && ins.checked && ins.dst!.type.lit && ins.dst!.type.lo === 1 && outcome(ins.a!) === 0);
    if (at >= 0) {
      const trap = new Ins(Op.Trap, b.ins[at].pos);
      trap.module = b.ins[at].module;
      trap.name = "this is for specializers";
      b.ins = [...b.ins.slice(0, at), trap];
    }
    const end = b.ins.at(-1);
    const known = end?.op === Op.Br ? outcome(end.a!) : -1;
    if (known < 0) continue;
    const jump = new Ins(Op.Jmp, end!.pos);
    jump.to = known === 1 ? end!.to : end!.other;
    b.ins = [...b.ins.slice(0, -1), jump];
  }
  const reached = new Set<Block>([fn.blocks[0]]);
  for (const b of reached) eachNext(b, next => void reached.add(next));
  for (const b of fn.blocks) b.reachable &&= reached.has(b);
}
