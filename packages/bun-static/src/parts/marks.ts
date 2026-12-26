// What a profile knows the instances of the prelude by. That has to outlast changes of other functions,
// and must not depend on the order of inference, which differs from one program to the next.

import type { Instance } from "../infer";
import type { Fn } from "../scope";
import * as T from "../types";

const keyOf = (fn: Fn): string =>
  `${fn.name} ${fn.node.end - fn.node.start}` +
  (fn.parent?.parent ? ` at ${fn.node.start - fn.parent.node.start} of ${keyOf(fn.parent)}` : "");
const kindOf = ({ bits, cls }: T.Type) =>
  cls.length > 1 ? "any" : [cls[0]?.name, ...[T.NULLISH, T.BOOL, T.NUMBER, T.STRING].map(kind => !(bits & kind))];

export function marksOfInstances(instances: Instance[]) {
  /** The calls of those that are copies for one place. */
  const sites = new Map<Instance, [caller: Instance, offset: number]>();
  for (const f of instances)
    for (const { arms, node } of f.instrs())
      for (const { target } of arms)
        if (target?.context.includes("/") && f.id < (sites.get(target)?.[0] ?? target).id)
          sites.set(target, [f, node?.start - f.fn.node.start]);

  const hashes = new Map<Instance, number>();
  const hashOf = (f: Instance): number =>
    hashes.getOrInsertComputed(f, () => {
      const [site, { code, singleton }] = [sites.get(f), f.callee];
      // One function has closures for several built-ins.
      const name = Object.getOwnPropertyDescriptor(code!.root.native ?? singleton ?? {}, "name")?.value;
      const isOnly = /^(f\d+|entry)$/.test(f.context);
      const context = site ? [hashOf(site[0]), site[1]] : isOnly || f.params.map(slot => slot && kindOf(slot.type));
      return Bun.hash.crc32(`${[keyOf(f.fn), name, code!.isEntry, !code!.resume, f.params.length, context]}`);
    });
  const marks = new Map<Instance, number>();
  const sorted = instances.toSorted((a, b) => a.fn.node.start - b.fn.node.start || a.id - b.id);
  for (const [hash, all] of Map.groupBy(sorted, hashOf))
    all.forEach((f, n) => marks.set(f, Bun.hash.crc32(`${hash} ${n}`)));
  return marks;
}
