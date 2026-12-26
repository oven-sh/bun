// For run.ts. It reads cases as JSON, and prints the positions of some that make a closed program together.

import { obstacles } from "../../../src/engine";
import { Inference } from "../../../src/infer";
import { Plan, targets } from "../../../src/plan";
import { Snapshot } from "../../../src/snapshot";
import type { Instr } from "../../../src/ssa";
import { programOf, type Case } from "./cases";

/** The positions of the cases that are to blame, or -1 for the harness. */
function culpritsOf(cases: Case[]) {
  const snapshot = Snapshot.withMadeFunctions(programOf(cases), {
    assumeEnv: false,
    signatures: "",
    mixed: true,
    script: "",
  });
  const inference = new Inference(snapshot);
  inference.run();
  const plan = new Plan(inference, { without: [] });
  // That marks the instructions instead of throwing.
  snapshot.signatures.closed = true;
  obstacles(plan);
  const all = [...plan.owner.keys()];
  const blamed = new Set<Instr>([
    ...plan.errors.map(([i]) => i),
    ...all.filter(i => i.error?.endsWith("in a closed program")),
  ]);
  const callers = Map.groupBy(
    all.flatMap(i => targets(i).map(target => ({ i, target }))),
    call => call.target,
  );
  const culprits = new Set<number>();
  for (const i of blamed) {
    const f = plan.owner.get(i)!;
    if (!f.fn.prelude)
      culprits.add(snapshot.source.slice(0, (i.node ?? f.fn.node).start).split("/* case */").length - 2);
    else if (f.fn.name !== "awaitEngine") for (const call of callers.get(f) ?? []) blamed.add(call.i);
  }
  return culprits;
}

const cases: Case[] = await Bun.file(process.argv[2]).json();
let kept = [...cases.keys()];
while (kept.length > 1) {
  let culprits = new Set([-1]);
  try {
    culprits = culpritsOf(kept.map(n => cases[n]));
  } catch {}
  if (!culprits.size) break;
  const rest = kept.filter((_, n) => !culprits.has(n));
  kept = rest.length && rest.length < kept.length ? rest : kept.slice(0, kept.length >> 1);
}
console.log(JSON.stringify(kept));
process.exit();
