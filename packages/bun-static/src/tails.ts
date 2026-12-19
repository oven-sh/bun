// Tail calls. They use stack like any other until it is deep. From then on, one that may go round a ring of them goes through a loop:
// if only tail calls are between it and such a loop, it leaves its arguments there and returns, with a result that nobody looks at.

import type { Instance } from "./infer";
import { ACTIONS, places, TAIL_CALL } from "./places";
import { targets } from "./plan";
import { RUNTIME } from "./runtime";
import { base, type Instr } from "./ssa";

/** As in frames.h. */
export const DEEP = RUNTIME.STACK_BOTTOM + (56 << 20);

/** Nothing but drops is between it and the return of its result. */
function isReturned(call: Instr) {
  let [value, block, from] = [call, call.block, call.block.instrs.indexOf(call) + 1];
  for (let steps = 0; steps < 100 && !block.handler; steps++) {
    const next = block.instrs.slice(from, block.length).find(i => !/^(pi|keep|const)$/.test(i.op));
    if (next?.op !== "jmp") return next?.op === "ret" && base(next.args[0]) === value;
    const [after] = block.succs;
    value = after.phis.find(phi => base(phi.args[after.preds.indexOf(block)]) === value) ?? value;
    [block, from] = [after, 0];
  }
  return false;
}

export class Tails {
  calls = new Set<Instr>();
  /** The direct calls that are on a ring. */
  rings = new Set<Instr>();
  /** Functions that may end in a tail call of a dynamic function by the program. */
  open = new Set<Instance>();

  constructor(owner: Map<Instr, Instance>, recursions: Set<Instr>) {
    for (const [i, { fn, callee }] of owner) {
      if (i.op !== "call" || i.x.region || i.x.noHeap) continue;
      const mayBe = fn.prelude || places[i.site] % ACTIONS === TAIL_CALL;
      if (callee.code!.isEntry ? i.x.target : mayBe && isReturned(i)) this.calls.add(i);
    }
    const inside = Map.groupBy(this.calls, i => owner.get(i)!);
    const callers = new Map<Instance, Instr[]>();
    for (const i of this.calls) for (const f of targets(i)) callers.getOrInsert(f, []).push(i);
    const reach = (from: Instr[], next: (i: Instr) => Instr[]) => {
      const seen = new Set(from);
      for (const i of seen) for (const other of next(i)) seen.add(other);
      return seen;
    };
    const earlier = (i: Instr) => callers.get(owner.get(i)!) ?? [];
    const later = (i: Instr) => targets(i).flatMap(f => inside.get(f) ?? []);
    const isOfProgram = (i: Instr) => !owner.get(i)!.fn.prelude;
    for (const i of this.calls.intersection(recursions)) {
      const ring = this.rings.has(i) ? [] : [...reach(later(i), later).intersection(reach(earlier(i), earlier))];
      if (ring.some(isOfProgram)) for (const call of ring) this.rings.add(call);
    }
    for (const i of reach(
      [...this.calls].filter(i => i.dynamic),
      earlier,
    ))
      if (isOfProgram(i)) this.open.add(owner.get(i)!);
  }
}
