// A loop over the call of a generator function may have the code of that inlined: its start at the call, and the rest where the loop takes a step.
//
// What the frame would keep is then in variables. The generator is only made if the program could see it, or if it has to be closed.

import { isKeep } from "../lower";
import type { RegInstr } from "../ssa";
import type { Flow } from "./flow";
import { isDelegatedStep } from "./futures";

/** In place of the number of a suspension, if the loop has a real iterator. */
export const IS_MADE = -1;
/** The loop has code for each suspension wherever it may have to make the generator. */
const MAX_WAYS = 24;

export const closesSteps = ({ op, x }: RegInstr) => op === "runtime" && (x === "close" || x === "abandon");

/** Whether nothing but a loop gets the result of the call, and that loop does not suspend. */
export function startsLoop(flow: Flow, call: RegInstr, start: RegInstr) {
  if (start.op !== "runtime" || start.x !== "iterate" || start.args[0] !== call.dst) return false;
  if (call.x.spread || call.x.isCounted || call.guards || start.guards) return false;
  if (flow.uses[call.dst] !== 1 || flow.sets[start.dst] !== 1 || flow.slots.has(start.dst)) return false;
  const [step, ...others] = flow.usersOf(start.dst).filter(i => !closesSteps(i));
  return step?.op === "next" && !others.length;
}

/** "ways" is how many instructions use the iterator. */
export function canRunInLoop(generator: Flow, ways: number) {
  // Each copy of the code may have something else in the register of a method.
  const keepsMethod = ({ op, dst, args }: RegInstr) =>
    op === "get" &&
    generator.slots.has(dst) &&
    generator.usersOf(dst).some(i => i.op === "call" && i.args[0] === dst && i.args[1] === args[0]);
  const readsFrame = ({ op, args }: RegInstr) =>
    args.includes(generator.lowering.frame) && !/^(store|forget|resume|suspend)$/.test(op);
  const needsFrame = (i: RegInstr) => isKeep(i) || readsFrame(i) || isDelegatedStep(generator, i) || keepsMethod(i);
  return (
    !!generator.resume &&
    generator.kept.length * ways <= MAX_WAYS &&
    !generator.blocks.some(b => b.instrs.some(needsFrame))
  );
}

/** Whether its "return" may run some of its code. */
export const hasCleanup = (generator: Flow) => generator.blocks.some(b => b.handler);
