// A build without trust tests each fact of the solver that a proof of ownership rests on, and does without the others. See "Guards" in DESIGN.md.
//
// This stands in for proven.ts. An instruction gets no "fact", so the emitter has nothing to take for granted.

import { FunctionFacts, MAY, NO_FACT, type Known, type Target } from "./facts";
import type { Flow } from "./flow";
import type { IrInstr } from "./ir";
import { NULLISH, onlyFunction } from "./proven";

/** The program ends where one of these fails. */
export interface Guards {
  isUnreached?: boolean;
  /** Of the read of a method. */
  subject?: Known;
  /** Of its call. The arguments may have changed the subject since, and a built-in looks at it again, as for its species. */
  receiver?: Known;
  result?: Known;
  /** The function that a read is likely to find. This is only a guess. */
  found?: Target;
}
/** What a proof of ownership rests on: twice the index of an instruction, plus 1 for its subject. */
export const groundOf = (index: number, part: "result" | "subject") => 2 * index + +(part === "subject");

/** Nothing rests on a number being whole. */
function testable(known: Known): Known {
  const [{ may, functions }, numbers] = [known, MAY.int | MAY.double];
  return { ...known, may: may & numbers ? may | numbers : may, functions: may & MAY.function ? functions : undefined };
}

export function useGuards(flow: Flow, grounds: number[]) {
  const [of, needed] = [new FunctionFacts(flow.code.id), new Set(grounds)];
  if (of.at(0) === NO_FACT) return;
  const receivers = new Map<number, Known>();
  for (const b of flow.blocks)
    for (const i of b.instrs) {
      const { index } = i as IrInstr;
      const { isReached, result, subject } = of.at(index);
      const found = i.op === "get" && onlyFunction(result);
      if (!isReached || found) i.guards = isReached ? { found: found as Target } : { isUnreached: true };
      if (needed.has(groundOf(index, "subject")))
        (i.guards ??= {}).subject = testable({ ...subject, may: subject.may | NULLISH });
      // A direct call leaves out the parameters that are not used. An object that is plain now may not stay so.
      if (needed.has(groundOf(index, "result")) && flow.uses[i.dst])
        (i.guards ??= {}).result = { ...testable(result), isPlain: false };
      if (i.guards?.subject?.isPlain) receivers.set(i.dst, i.guards.subject);
    }
  for (const b of receivers.size ? flow.blocks : [])
    for (const i of b.instrs)
      if (i.op === "call" && receivers.has(i.args[0])) (i.guards ??= {}).receiver = receivers.get(i.args[0]);
}
