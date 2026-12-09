"use dough";
// A rehearsal that goes in circles is led out of its loop, if there is more to come.
import { arm, AT_FIRST, Code, curiosity, eachFrame, jumpsBackAround, Op, opAt, sizeAt } from "./index.ts";

/** So often may a function have been called whose loops are stages of the program. */
const SELDOM = 16;

class Cut {
  constructor(
    readonly code: Code,
    readonly head: int,
    readonly exit: int,
    private readonly targets: Gc<int[]>,
  ) {}

  leadTo(pc: int): void {
    for (const at of this.targets) [this.code.ops[at], this.code.ops[at + 1]] = [pc & 0xffff, (pc >> 16) & 0xffff];
  }
}

const cuts: Cut[] = [];
/** By jump: how much had been reached when it was last passed */
const reachedAt = new Map<Code, Gc<Map<int, int>>>();

export function noteWay(code: Code, op: Op, pc: int): void {
  const i = cuts.length === 0 ? -1 : cuts.findIndex(it => it.code === code && it.exit === pc);
  for (const it of i < 0 ? [] : cuts.splice(i, 1)) it.leadTo(it.head);
  if (op < Op.Jump || op > Op.Switch || code.observed!.counts[0] > SELDOM) return;
  if (!reachedAt.has(code)) reachedAt.set(code, new Map<int, int>());
  reachedAt.get(code)!.set(pc, curiosity.reached);
}

/** A loop or a call that it has not come to */
function hasNewsFrom(code: Code, from: int): boolean {
  const isNews = (op: Op): boolean => op === Op.Loop || (op >= Op.Call && op <= Op.SuperCall);
  return code.starts.some(pc => pc >= from && code.observed!.counts[pc] === 0 && isNews(opAt(code, pc)));
}

/** Out of the outermost loop whose round has brought nothing new */
export function leadOn(): boolean {
  const frames: [Code, int][] = [];
  eachFrame((fn, pc) => {
    if (!fn.code.source.isInternal && (fn.code.observed?.counts[0] ?? SELDOM + 1) <= SELDOM) frames.push([fn.code, pc]);
    return true;
  });
  let isMoreAhead = false;
  for (const [code, at] of frames.reverse()) {
    for (const [head, jumps] of jumpsBackAround(code, at)) {
      const last = jumps[jumps.length - 2], exit = last + sizeAt(code, last), then = reachedAt.get(code)?.get(last) ?? -1;
      if (then >= 0 && (curiosity.reached - then <= curiosity.reached / 500 || code.observed!.counts[last] >= AT_FIRST)) {
        if (!isMoreAhead && !hasNewsFrom(code, exit)) return false;
        cuts.push(new Cut(code, head, exit, jumps.filter((_, i) => i % 2 === 1)));
        cuts[cuts.length - 1].leadTo(exit);
        arm(code, exit);
        return true;
      }
      isMoreAhead = true;
    }
    isMoreAhead ||= hasNewsFrom(code, at + 1);
  }
  return isMoreAhead;
}

export function mendLoops(): void {
  for (const it of cuts.splice(0)) it.leadTo(it.head);
}
