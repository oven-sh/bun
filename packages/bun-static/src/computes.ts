// Whether a program gains more from inference than from the system library. See "Small programs" in DESIGN.md.

import { targets, type Plan } from "./plan";
import { isFunction } from "./scope";
import type { Instr } from "./ssa";

/** Programs that are faster open have about none, and applications half or more. */
const MAX_DYNAMIC_SHARE = 0.1;
/** Loops that are not nested do little with fewer. */
const MIN_SITES = 10;
const STARTS_CHILD = /(exec|execFile|spawn|fork)(Sync|Async)?\d*\(/;

function loopsAround({ node }: Instr) {
  let count = 0;
  for (let n = node; n && !isFunction(n); n = n.parent) count += +/^(For|While|DoWhile)/.test(n.type);
  return count;
}
const countSites = (instrs: Instr[]) => new Set(instrs.map(i => i.node)).size;

/** Whether inference has resolved nearly all accesses and calls that the program's own code repeats. */
export function mostlyComputes({ inference, instances, recursions, errors }: Plan, mayNeedLibraryOften: boolean) {
  const { origins, source, units } = inference.snapshot;
  if (errors.length || units.size) return false;
  const find = origins!.finder(source);
  const written = instances.filter(f => !f.fn.prelude).flatMap(f => f.instrs());
  // Most loops of a package never run, or only once.
  const own = new Set(written.filter(i => i.node && find(i.node.start)?.file.includes("/node_modules/") === false));

  const recurs = (i: Instr) => i.op !== "entry" && recursions.has(i);
  const loops = [...own].filter(i => loopsAround(i) || recurs(i));
  const below = (instrs: Instr[]) => {
    const called = new Set(instrs.flatMap(targets));
    for (const f of called) for (const target of f.instrs().flatMap(targets)) called.add(target);
    return written.filter(i => called.has(i.instance));
  };
  // Dynamic code or the engine calls these, perhaps for each request.
  const escaped = new Set([...inference.entries.values()].flatMap(f => f.instrs().flatMap(targets)));
  const handlers = [...own].filter(i => escaped.has(i.instance));

  const called = below(loops);
  const dynamic = [...loops, ...called, ...handlers, ...below(handlers)].filter(i => i.dynamic);
  const isNested = loops.some(i => loopsAround(i) > 1 || recurs(i)) || called.some(loopsAround);
  // One of these is enough for a trip to the engine for each line, row or request.
  if (mayNeedLibraryOften && (dynamic.length || (handlers.length && !isNested))) return false;
  if (dynamic.some(i => own.has(i) && STARTS_CHILD.test(source.slice(i.node.start, i.node.end)))) return false;

  const resolved = countSites([...loops, ...called].filter(i => i.arms.length));
  return (isNested || resolved >= MIN_SITES) && countSites(dynamic) <= MAX_DYNAMIC_SHARE * resolved;
}
