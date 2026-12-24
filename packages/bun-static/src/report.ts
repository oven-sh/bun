// Checks the contracts a program asks for, and explains the compiler's decisions to whoever writes the annotations.

import { allocates } from "./allocating";
import type { Emitter } from "./emit";
import type { Class, Instance } from "./infer";
import type { Ownership } from "./ownership";
import { created, targets, type Plan } from "./plan";
import type { Instr } from "./ssa";
import * as T from "./types";

/** The program's own code that an instruction is in, or that calls the built-in it is in. */
export function locate(plan: Plan, source: string, i: Instr): string {
  let instance = plan.owner.get(i)!;
  for (const seen = new Set<Instance>(); instance.fn.prelude; instance = plan.owner.get(i)!) {
    seen.add(instance);
    const call = plan.owner.keys().find(c => targets(c).includes(instance) && !seen.has(plan.owner.get(c)!));
    if (!call) return `built-in ${instance.fn.name}`;
    i = call;
  }
  return placeOf(i, instance, source);
}
export function placeOf(i: Instr, instance: Instance, source: string) {
  if (!i.node) return instance.fn.name;
  const text = source.slice(i.node.start, i.node.end).replace(/\s+/g, " ");
  return `${instance.fn.name || (instance.fn.parent ? "<anonymous>" : "<top level>")}: \`${text.slice(0, 70)}\``;
}

export function brokenNoHeapContracts(ownership: Ownership): [Instr, string][] {
  const { plan } = ownership;
  const errors: [Instr, string][] = [];
  const below = new Set([...plan.owner.keys()].filter(i => i.op === "call" && i.x.noHeap).flatMap(targets));
  for (const instance of below) {
    for (const i of instance.instrs()) {
      if (i.block.instrs.at(-1)!.op === "throw") continue;
      if (allocates(ownership, i)) errors.push([i, "noHeap: this may allocate"]);
      for (const t of targets(i)) below.add(t);
    }
  }
  return errors;
}

export function strategies({ plan, ownership, unique }: Emitter): Map<Class, string> {
  const heap = new Set([...plan.owner.keys()].filter(i => !ownership.onStack.has(i)).flatMap(created));
  const strategy = (c: Class) => {
    if (plan.values.has(c)) return "value";
    if (plan.arena.has(c)) return "region";
    if (!heap.has(c)) return "stack";
    return unique.has(c) ? "unique" : "traced";
  };
  return new Map([...plan.allocated.keys()].map(c => [c, strategy(c)]));
}

export function leftToCollector(emitter: Emitter): [Instr, string][] {
  const { allocated, owner } = emitter.plan;
  return [...strategies(emitter)]
    .filter(([c, strategy]) => strategy === "traced" && !owner.get(allocated.get(c)!)!.fn.prelude)
    .map(([c]) => [emitter.shared.get(c) ?? allocated.get(c)!, `${c.name} is left to the collector`]);
}

export function explain(emitter: Emitter, source: string): string {
  const { plan } = emitter;
  const lines = [plan.inference.advice()];
  for (const [c, strategy] of strategies(emitter)) {
    lines.push(
      `${strategy} ${c.name}, ${plan.layout(c).size} bytes, made in ${locate(plan, source, plan.allocated.get(c)!)}`,
    );
    if (plan.escaped.has(c)) lines.push(`  outlives its region: ${plan.escaped.get(c)}`);
    const copy = emitter.shared.get(c);
    if (copy) lines.push(`  gets a second owner in ${locate(plan, source, copy)}`);
    if (c.indexed) lines.push(`  [${plan.elementRep(c)}] ${T.show(c.elements.type)}`);
    for (const f of c.fields.values())
      lines.push(`  .${String(f.key)} [${f.external ? "side table" : plan.fieldRep(f)}] ${T.show(plan.fieldType(f))}`);
  }
  return lines.join("\n");
}

export function summaryOf(emitter: Emitter) {
  const counts = [...Map.groupBy(strategies(emitter).values(), s => s)].map(([name, list]) => `${list.length} ${name}`);
  return `${emitter.plan.instances.length} functions; classes: ${counts.join(", ")}`;
}
