// Whether a register is live at an instruction. Few are ever asked for, so each is followed by itself.

import type { Reg } from "../../lower";
import type { Block, Flow } from "../flow";

class Liveness {
  /** By register, the blocks that use it before they set it, and those that set it. */
  #users = new Map<Reg, Set<Block>>();
  #setters = new Map<Reg, Set<Block>>();
  #atStart = new Map<Reg, Set<Block>>();
  /** By block and register: twice the position of each use, and one more for each instruction that sets it. */
  #events = new Map<Block, Map<Reg, number[]>>();

  constructor({ blocks, crossesBlocks }: Flow) {
    for (const b of blocks)
      for (const { args, dst } of b.instrs) {
        for (const r of args)
          if (crossesBlocks[r] && !this.#setters.get(r)?.has(b))
            this.#users.getOrInsertComputed(r, () => new Set()).add(b);
        if (crossesBlocks[dst]) this.#setters.getOrInsertComputed(dst, () => new Set()).add(b);
      }
  }
  #blocksWith(r: Reg) {
    return this.#atStart.getOrInsertComputed(r, () => {
      const all = new Set(this.#users.get(r));
      for (const b of all)
        for (const from of b.preds) if (from.handler === b || !this.#setters.get(r)?.has(from)) all.add(from);
      return all;
    });
  }
  #eventsIn(b: Block) {
    return this.#events.getOrInsertComputed(b, () => {
      const all = new Map<Reg, number[]>();
      b.instrs.forEach(({ args, dst }, n) => {
        for (const r of args) all.getOrInsert(r, []).push(2 * n);
        all.getOrInsert(dst, []).push(2 * n + 1);
      });
      return all;
    });
  }
  has(r: Reg, b: Block, position: number) {
    const blocks = this.#users.has(r) ? this.#blocksWith(r) : undefined;
    if (b.handler && blocks?.has(b.handler)) return true;
    const next = this.#eventsIn(b)
      .get(r)
      ?.find(event => event >= 2 * position);
    return next === undefined ? !!blocks && b.succs.some(to => blocks.has(to)) : next % 2 === 0;
  }
}

const known = new WeakMap<Flow, Liveness>();
/** In front of the instruction at that position. */
export const isLive = (flow: Flow, r: Reg, b: Block, position: number) =>
  known.getOrInsertComputed(flow, () => new Liveness(flow)).has(r, b, position);

const loops = new WeakMap<Block, Set<Block>>();
/** The blocks of the loop with that head. */
export const loopAt = (head: Block) =>
  loops.getOrInsertComputed(head, () => {
    const all = new Set([head, ...head.preds.filter(from => from.id >= head.id)]);
    for (const b of all) if (b !== head) for (const from of b.preds) all.add(from);
    return all;
  });

const repeated = new WeakMap<Flow, boolean[]>();
/** Whether some jump leads back across it. */
export const isInAnyLoop = (flow: Flow, { id }: Block) =>
  repeated.getOrInsertComputed(flow, () => {
    let end = -1;
    return flow.blocks.map(b => {
      for (const from of b.preds) if (from !== flow.resume) end = Math.max(end, from.id);
      return b.id <= end;
    });
  })[id];
