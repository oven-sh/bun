// A build in parts lowers every function, solves the whole program, and only then emits. These are the steps in between.
//
// Meanwhile a function only exists in ir.ts and shelf.ts. An instruction is known by the id of that and its index in the order of the blocks.

import { unreachedBlocksOf } from "./facts";
import type { Flow } from "./flow";
import type { Front } from "./front";
import { useGuards } from "./guards";
import { encode } from "./ir";
import { idOf } from "./lower";
import { groundsOf, hintsOf, type Hints } from "./ownership";
import type { Profile } from "./profile";
import { useProofs } from "./proven";
import { prove } from "./solver";

/** Both go from thread to thread, so they should be arrays on shared buffers and a few strings. */
export interface Exported {
  code: Int32Array;
  hints: Hints;
}

/** In a helper. Each flow is made on demand, and should be done with while the processor still has it in its cache. */
export function exportPart(made: IteratorObject<Flow>, profile?: Profile): Exported {
  // With a profile, only those that have run.
  const flows: Flow[] = [];
  const heatOf = (flow: Flow) => profile?.countsOf(idOf(flow.lowering.fn), flow.blocks.length);
  const kept = made.map(flow => ((!profile || heatOf(flow)) && flows.push(flow), flow));
  return {
    code: encode(kept, heatOf),
    hints: hintsOf(flows, profile),
  };
}
/** In the main thread, while the helpers are still lowering. The parts are in the order of the source. */
export async function solve(
  exported: Promise<Exported>[],
  { source, system, options, provesAll: wantsAll, trusts }: Front,
) {
  const codes = exported.map(async part => (await part).code);
  const question = {
    source,
    start: system?.source.length ?? 0,
    wantsAll,
    hasProfile: !!options.profile,
    hasRecords: !!options.withRecords,
    trusts,
    keep: options.keep,
  };
  // Without the system library, even a literal pattern may be the engine's.
  const proves =
    system && options.sealed && !options.record && !options.observe && !options.without?.includes("solver");
  const [, proven] = await Promise.all([Promise.all(codes), proves ? prove(codes, question) : undefined]);
  return proven;
}
/** Once for each flow, before it is emitted or inlined. */
export function applyFacts(flow: Flow, without: string[]) {
  if (without.includes("trust")) useGuards(flow, groundsOf(flow.code.id));
  else if (!without.includes("proofs")) useProofs(flow, flow.code.id);
  if (!without.includes("removal")) for (const id of unreachedBlocksOf(flow.code.id)) flow.blocks[id].isRemoved = true;
  if (flow.blocks[0].isRemoved) for (const b of flow.blocks) b.isRemoved = true;
}
