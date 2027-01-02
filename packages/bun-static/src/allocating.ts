// Which code takes memory from the heap.

import type { Instance } from "./infer";
import type { Ownership } from "./ownership";
import { created, targets } from "./plan";
import { FUNCTIONS } from "./runtime";
import type { Instr } from "./ssa";
import * as T from "./types";

export function allocates({ plan, onStack }: Ownership, i: Instr) {
  if (created(i).some(c => !plan.values.has(c)) && !onStack.has(i)) return true;
  if (["push", "reserve", "keys", "copy"].includes(i.op) || i.arms.some(a => a.how === "computed")) return true;
  if (created(i).some(c => plan.layout(c).table)) return true;
  if (i.op === "set")
    return i.arms.some(a =>
      a.field ? a.field.external || a.field.removable : a.type.cls[0]?.kind === "array" && !a.safe,
    );
  if (i.op === "get") return i.arms.some(a => a.how === "element" && !a.type.cls.length);
  if (i.op === "tostring") return !T.within(i.args[0].type, T.STRING);
  return ["binary", "concat", "native"].includes(i.op) && !!(i.type.bits & T.STR);
}

const mayDoAnything = (i: Instr) =>
  i.dynamic === "runs" ||
  (i.dynamic && i.op === "set") ||
  (i.op === "native" && FUNCTIONS.get(i.x)?.effects === "writes");

/** Those that may, or that call one, other than for an error. */
export function allocatingInstances(ownership: Ownership) {
  const [found, callers] = [new Set<Instance>(), new Map<Instance, Instance[]>()];
  for (const [i, f] of ownership.plan.owner) {
    if (found.has(f) || i.block.instrs.at(-1)!.op === "throw") continue;
    if (allocates(ownership, i) || mayDoAnything(i)) found.add(f);
    else for (const callee of targets(i)) callers.getOrInsert(callee, []).push(f);
  }
  for (const f of found) for (const caller of callers.get(f) ?? []) found.add(caller);
  return found;
}
