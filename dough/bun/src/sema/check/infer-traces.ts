"use on demand";
"use among threads";
import { bitOf, u64, wrapU64 } from "dough";
import { stateOfCommits } from "./commit.ts";
import type { Checker } from "./flow.ts";
import type { Inference } from "./infer.ts";

/** The index in `DISTURBANCES` of the counter for other tasks' commits. */
export const COMMITS: usize = 7;

/** Everything that a walk between type arguments changes if it does more than repeat an earlier one. */
export function marksOfArgumentWalk(
  self: Checker,
  n: Pinned<Inference>,
): [Lasting<u64[]>, Lasting<u64[]>, usize, u32, [usize, u32, boolean]] {
  "use inline";
  return [
    tracesOfInference(self),
    inferenceDisturbances(self),
    self.lowestTaint,
    self.instantiationCount,
    [n.visited.length, n.unfinishedHits, n.hasReachedContextualFunction],
  ];
}

/**
 * Returns the counters in `TRACES` order. Every computation whose result is cached in a table starts with `enter`
 * or `beginScope`, which `work` and `scopesBegun` count.
 */
export function tracesOfInference(self: Checker): Lasting<u64[]> {
  const [atoms, components, mappers, signatures, types]: [usize, usize, usize, usize, usize] = self.task.own.created();
  return [
    self.work,
    self.scopesBegun,
    self.instantiationsComputed,
    u64(atoms),
    u64(components),
    u64(mappers),
    u64(signatures),
    u64(types),
    self.comparisonsOfDeeplyNestedTypes,
    self.incompleteFlowTaints,
    u64(self.reported.length),
    u64(self.task.diagnostics.length),
    u64(bitOf(self.relationTooComplex)),
    u64(self.unresolvedRenamedParams.all.length),
  ];
}

/**
 * Returns the counters in `DISTURBANCES` order. One of them changes whenever a computation hits a cycle or is cut
 * short, or a result stops being valid for every caller. A walk that changes one of them has left a trace.
 *
 * The last counter changes when `getUniqueTypeParameters` adds type parameters to `unresolvedRenamedParams`.
 * Requesting the constraint of one removes it from the set, which is a trace. So a remembered walk doesn't request
 * the constraint of any type parameter in the set, and that stays true until more are added.
 */
export function inferenceDisturbances(self: Checker): Lasting<u64[]> {
  const fromLoops = self.incompleteFlowTaints;
  return [
    wrapU64(self.cycles - fromLoops),
    wrapU64(self.taints - fromLoops),
    wrapU64(wrapU64(self.limitsInEarlierFiles + self.limits) + self.instantiationLimitHits),
    self.timesCutShort,
    self.inProgressVarianceReads,
    self.unmarkedRejections,
    u64(self.anySignatureReads),
    stateOfCommits(self),
    u64(self.links.restrictiveResets),
  ];
}
