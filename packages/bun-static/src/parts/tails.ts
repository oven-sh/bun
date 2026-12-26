// Tail calls in parts, which go through a loop as those of ../tails.ts do. The runtime's functions for calls check the stack anyway,
// and static_tier/tails.h takes over once that is deep. So a direct call that may close a ring of tail calls leaves it to them too.

import { NO_TAIL_CALL } from "../frames";
import type { Reg } from "../lower";
import { ACTIONS, TAIL_CALL } from "../places";
import type { RegInstr } from "../ssa";
import type { Flow } from "./flow";

export const isTailPlace = (place: number) => place % ACTIONS === TAIL_CALL;
/** Takes a function and a place in it, and so on for what is inlined there. */
export const areTailCalls = (frames: number[]) =>
  frames.length > 0 && frames.every((place, n) => n % 2 === 0 || isTailPlace(place));

/** Whether a function has tail calls, and could start again with only other values of its parameters. */
export function canStartAgain({ blocks, resume }: Flow) {
  const instrs = blocks.flatMap(b => b.instrs);
  const readsCall = (i: RegInstr) => /^(count|many|rest|target)$/.test(i.op) || (i.op === "argument" && i.x >= 4);
  return !resume && instrs.some(i => i.op === "call" && isTailPlace(i.site)) && !instrs.some(readsCall);
}

/** Whether a value is passed into a short ring of known tail calls. In the frame, it would keep that of each round. */
export function goesRound(flow: Flow, value: Reg, id: number, other: (id: number) => Flow | undefined) {
  const calleesOf = (instrs: RegInstr[]): number[] =>
    instrs.flatMap(i => (i.op === "call" && i.x.known && isTailPlace(i.site) ? i.x.known.id : []));
  const users = flow.usersOf(value).flatMap(use => (use.op === "mov" ? flow.usersOf(use.dst) : use));
  const reached = new Set(calleesOf(users.filter(use => use.args.length > 2)));
  for (const callee of reached) {
    if (callee === id) return true;
    if (reached.size < 8) for (const b of other(callee)?.blocks ?? []) calleesOf(b.instrs).forEach(n => reached.add(n));
  }
  return false;
}

/** The lines that note or put back the region, which the loop has released by then, or count a run, and those that give a value another representation. */
type Harmless = Record<"drops" | "conversions", Set<number>>;

/** Whether nothing but copies, jumps and those is between a line and the return of its value. */
function isReturned(lines: string[], from: number, blocks: Map<string, number>, { drops, conversions }: Harmless) {
  const [values, variables, seen] = [new Set([from]), new Set<string>(), new Set<string>()];
  for (let n = from + 1; ; n++) {
    if (drops.has(n)) continue;
    const [op, a, b] = lines[n].split(" ", 3);
    if (conversions.has(n)) values.has(+a) && values.add(n);
    else if (op === "Set") values.has(+a) ? variables.add(b) : variables.delete(b);
    else if (op === "Get" && variables.has(b)) values.add(n);
    else if (op === "Jump" && seen.size < seen.add(a).size) n = blocks.get(`Block ${a}`)!;
    else if (op !== "Get" && op !== "Const" && op !== "Mark") return op === "Return" && values.has(+a);
  }
}

/**
 * The loop finds tail calls by their frames, and returns through them before it has their results.
 * So an invocation that is only a step of such a call gets another frame. So does one at a place that is "pinned".
 */
export function markFalseTailCalls(lines: string[], frames: number[][], harmless: Harmless, pinned: Set<number>) {
  if (!frames.some(areTailCalls)) return;
  const blocks = new Map<string, number>();
  lines.forEach((line, n) => line.startsWith("Block") && blocks.set(line, n));
  lines.forEach((line, n) => {
    const note = line.startsWith("Invoke") ? +line.split(" ", 4)[3] : 0;
    if (!areTailCalls(frames[note])) return;
    if (frames[note].some((place, n) => n % 2 && pinned.has(place)) || !isReturned(lines, n, blocks, harmless))
      frames[note] = [...frames[note], NO_TAIL_CALL, 0];
  });
}
