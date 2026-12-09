"use dough";
import { ENTRY, Flow, Step } from "./flow.ts";

const PALS = 3;
const SETS = 4;
const UNSEEN = -2;
const NONE = -1;

/** For each of `count` variables and by order, which register it stands for before the instruction. */
function standsFor(flow: Flow, holders: int[], count: int, palOf: (r: int) => int): Gc<int[]>[] {
  const all: Gc<int[]>[] = [];
  for (let k = 0; k < count; k++) all.push(flow.inOrder.map<int>(() => UNSEEN));
  const reach = (k: int, to: Step, r: int): boolean => {
    const before = all[k][to.order];
    all[k][to.order] = before === UNSEEN || before === r ? r : NONE;
    return before !== all[k][to.order];
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const step of flow.inOrder) {
      const holder = holders[step.order];
      for (let k = 0; k < count; k++) {
        const r = step.pc === ENTRY ? NONE : all[k][step.order] !== UNSEEN && holder >= 0 && palOf(holder) === k ? holder : all[k][step.order];
        if (r !== UNSEEN) for (const e of step.edges) if (reach(k, flow.step(e.to), e.written.includes(r) ? NONE : r)) changed = true;
      }
    }
  }
  return all;
}

/**
 * A general copy has some variables for what a register holds if that is an ordinary object. By instruction: which of them it uses, and `SETS` more if
 * it has to set it first. The last one goes from register to register.
 */
export function palsIn(flow: Flow): Map<int, int> {
  const holders = flow.inOrder.map<int>(step => (step.pc === ENTRY ? NONE : flow.s.holderAt(step.pc, step.isInLoop)));
  const candidates = [...new Set<int>(holders)].filter(r => r >= 0 && holders.indexOf(r) !== holders.lastIndexOf(r)).slice(0, 24);
  const alone = standsFor(flow, holders, candidates.length, r => candidates.indexOf(r));
  const gains = candidates.map<int>((r, k) => flow.inOrder.reduce<int>((n, step) => (holders[step.order] === r && alone[k][step.order] === r ? n + (step.isInLoop ? 8 : 1) : n), 0));
  const ranked = candidates.filter((_, k) => gains[k] > 0).sort((a, b) => gains[candidates.indexOf(b)] - gains[candidates.indexOf(a)]);
  const palOf = (r: int): int => (ranked.includes(r) ? Math.min(ranked.indexOf(r), PALS - 1) : NONE);
  const before = standsFor(flow, holders, PALS, palOf);
  const pals = new Map<int, int>();
  for (const step of flow.inOrder) {
    const r = holders[step.order], k = palOf(r);
    if (k >= 0) pals.set(step.pc, k + 1 + (before[k][step.order] === r ? 0 : SETS));
  }
  return pals;
}
