"use dough";
import { ENTRY, Flow } from "./flow.ts";
import { Subject } from "./template.ts";

/** Of a function that is too large for one copy. */
export class Piece {
  /** Where it is entered from outside. */
  readonly entries: int[] = [];
  /** The registers that it uses so little that they stay in memory, and one more than the last of them. */
  readonly resident = new Set<int>();
  kept = 0;

  constructor(
    readonly from: int,
    readonly to: int,
  ) {}

  has(pc: int): boolean {
    return this.from <= pc && pc < this.to;
  }

  survey(s: Subject, flow: Flow): void {
    const uses = new Float64Array(s.registers());
    const crosses = new Uint8Array(s.registers());
    const note = (pc: int): void => {
      const live = flow.step(pc).live;
      for (let r = 0; r < live.length; r++) crosses[r] |= live[r];
    };
    let passes: number = 1;
    for (const pc of s.reentries()) if (this.has(pc) && flow.has(pc)) this.entries.push(pc);
    for (const step of flow.inOrder) {
      if (!this.has(step.pc) || !s.wasExecuted(step.pc)) continue;
      const times = timesAt(s, step.pc);
      const fromOutside = step.before.reduce<number>((sum, b) => sum + (b.pc === ENTRY ? (step.pc === 0 ? times : 0) : this.has(b.pc) ? 0 : timesAt(s, b.pc)), 0);
      passes += Math.min(times, fromOutside);
      if (fromOutside > 0 && !this.entries.includes(step.pc)) this.entries.push(step.pc);
      for (const r of step.reads) uses[r] += times;
      for (const e of step.edges) {
        for (const r of e.written) uses[r] += times;
        if (!this.has(e.to)) note(e.to);
      }
    }
    for (const pc of this.entries) note(pc);
    for (let r = 0; r < s.field("registers"); r++) {
      if (crosses[r] === 0 || uses[r] > FEW * passes) continue;
      this.resident.add(r);
      this.kept = r + 1;
    }
  }
}

const FEW = 4;

function timesAt(s: Subject, pc: int): number {
  return s.wasExecuted(pc) ? Math.max(s.times(pc), 1) : 0;
}

/** Into pieces of half to twice the `usual` units that have run, so that few paths cross. */
export function cut(s: Subject, flow: Flow, usual: int, isWayBack: (pc: int) => boolean): Piece[] {
  const steps = flow.inOrder.filter(step => step.pc !== ENTRY).sort((a, b) => a.pc - b.pc);
  const places = new Map<int, int>();
  for (const step of steps) places.set(step.pc, places.size);
  const more = new Float64Array(steps.length + 1);
  for (let i = 0; i < steps.length; i++) {
    for (const e of steps[i].edges) {
      const times = Math.min(timesAt(s, steps[i].pc), timesAt(s, e.to));
      more[Math.min(i, places.get(e.to)!) + 1] += times;
      more[Math.max(i, places.get(e.to)!) + 1] -= times;
    }
  }
  const sizeOf = (i: int): int => (s.wasExecuted(steps[i].pc) ? (steps.at(i + 1)?.pc ?? s.size()) - steps[i].pc : 0);
  const before: int[] = [0];
  const crossings: number[] = [];
  for (let i = 0; i < steps.length; i++) {
    before.push(before[i] + sizeOf(i));
    crossings.push((crossings.at(-1) ?? 0) + more[i]);
  }
  const cost = (i: int): number => (crossings[i] + 1) * (isWayBack(steps[i].pc) ? 1 : 2);
  const least = new Float64Array(steps.length + 1).fill(Infinity), start = new Int32Array(steps.length + 1);
  least[0] = 0;
  for (let i = 1; i <= steps.length; i++) {
    for (let k = i - 1; k >= 0 && (before[i] - before[k] <= 2 * usual || k === i - 1); k--) {
      const isTooSmall = 2 * (before[i] - before[k]) < usual && k > 0 && i < steps.length;
      if (!isTooSmall && least[k] <= least[i]) [least[i], start[i]] = [least[k], k];
    }
    if (i < steps.length) least[i] += cost(i);
  }
  const pieces: Piece[] = [];
  for (let i = steps.length; i > 0; i = start[i]) pieces.unshift(new Piece(steps[start[i]].pc, steps.at(i)?.pc ?? s.size()));
  return pieces;
}
