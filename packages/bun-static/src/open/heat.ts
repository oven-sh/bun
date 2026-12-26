// Guesses which of the prelude an open program runs. Most of it is only there in case a computed key or the engine asks.

import { isRare } from "../emit";
import { keyOf, type Instance } from "../infer";
import { hasDirective } from "../lower";
import { targets } from "../plan";
import { isNever } from "../types";
import type { OpenInference } from "./infer";

/** `likely` is what the program's own code and the built-ins that it names lead to. `possible` includes rare paths and the bridge. */
export function guessHeat({ snapshot, roots, entries, codes }: OpenInference) {
  const found = new Set([roots.main, roots.drainJobs]);
  const named = new Map<unknown, Instance[]>();
  for (const [c, entry] of entries) {
    const f = c.code!.root.native ?? c.singleton;
    const step = snapshot.paths.get(f)?.at(-1);
    const name = Array.isArray(step) ? step[1] : step;
    if (!entry.fn.prelude) found.add(entry);
    else if (!c.singleton) continue;
    else if (typeof name !== "string" || snapshot.words.has(name) || snapshot.mayAssemble(name)) found.add(entry);
    else named.getOrInsert(name, []).push(entry);
  }
  function follow(admits: (f: Instance) => boolean) {
    for (const f of found)
      for (const i of f.instrs()) {
        for (const target of targets(i)) if (!target.fn.prelude || admits(target)) found.add(target);
        if (i.op === "closure" && entries.has(codes.get(i)!)) found.add(entries.get(codes.get(i)!)!);
        if (i.op === "get" && i.dynamic) for (const entry of named.get(keyOf(i.args[1])) ?? []) found.add(entry);
      }
    return new Set(found);
  }
  return {
    likely: follow(f => !isRare(f) && !hasDirective(f.fn, "use reserve") && !isNever(f.result.type)),
    possible: follow(() => true),
  };
}
