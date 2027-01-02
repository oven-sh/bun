// Checks "borrowed". That annotation changes no code: a caller finds the same proof by itself. It keeps the proof from getting lost.

import { BrokenRule } from "../signatures";
import { annotations, positionAt } from "./annotations";
import { Prover, sortOf, Summary, Walk } from "./borrows";
import { flowOf } from "./shelf";

export type Loan = [fn: number, parameter: number, rule: number];
const MAX_STEPS = 100_000;

export function checkLoans(loans: Loan[]) {
  const prover = new Prover(() => undefined, false);
  prover.allowsHolds = true;
  const broken = loans.flatMap(([id, parameter, number]) => {
    const [{ rule, sort }, summary] = [annotations!.rules[number], new Summary()];
    prover.limit = prover.steps + MAX_STEPS;
    new Walk(prover, prover.bodyOf(id)!, summary).enter(parameter + 2, sortOf(sort!).itself);
    const kept = summary.returned.size ? "returned" : summary.stores?.size ? "stored in another operand" : "";
    const { fn = id, index = 0, reason = kept, culprit } = summary.fault ?? {};
    if (!reason) return [];
    const { start } = flowOf(fn, true).blocks.flatMap(b => b.instrs)[index].node;
    return `${positionAt(start)}: borrowed ${rule}: ${reason}${culprit ? ` (${culprit})` : ""}`;
  });
  if (broken.length) throw new BrokenRule(broken.join("\n"));
}
