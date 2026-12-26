// Where `s += x` may change its string in place, since only that variable has it.
//
// The frame notes the result of such an append, and forgets it wherever something else may get it. See "part_extend_text".

import type { Reg } from "../lower";
import type { RegInstr } from "../ssa";
import { STRING, type Block, type Flow } from "./flow";

/** These bound the work for a function, and for a copy of a variable. */
const [MAX_VARIABLES, MAX_STEPS] = [16, 400];
const LOOKS = new Set("br not is seq typeof nonnull".split(" "));

export interface Appends {
  /** With the variable that gets the result. */
  sites: Map<RegInstr, Reg>;
  /** The variables whose strings get room to grow. Elsewhere, that would cost more memory than it saves time. */
  roomy: Set<Reg>;
  /** In front of each of these, the strings of those variables stop being theirs alone. */
  shares: Map<RegInstr, Reg[]>;
  /** The sums that are only made for the append that follows, with that. */
  operands: Map<RegInstr, RegInstr>;
}

export function findAppends(flow: Flow, matters: (b: Block) => boolean): Appends | undefined {
  const sites = new Map<RegInstr, Reg>();
  const [wanted, roomy] = [new Set<Reg>(), new Set<Reg>()];
  let endOfLoop = -1;
  for (const b of flow.blocks) {
    for (const before of b.preds) endOfLoop = Math.max(endOfLoop, before.id);
    b.instrs.forEach((i, n) => {
      const next = b.instrs[n + 1];
      if (i.op !== "binary" || i.x !== "+" || next.op !== "mov" || next.args[0] !== i.dst) return;
      if (!(flow.types[i.dst] & STRING) || flow.sets[i.dst] !== 1) return;
      sites.set(i, next.dst);
      if (matters(b)) roomy.add(next.dst);
      if (matters(b) || b.id <= endOfLoop) wanted.add(next.dst);
    });
  }
  if (!wanted.size) return;

  const places = new Map<RegInstr, [Block, number]>();
  const sources = new Map<Reg, Reg>();
  const texts = new Set<Reg>();
  for (const b of flow.blocks)
    b.instrs.forEach((i, n) => {
      places.set(i, [b, n]);
      if (i.op === "mov" && flow.sets[i.dst] === 1) sources.set(i.dst, i.args[0]);
      if (i.op === "mov" && wanted.has(i.dst) && flow.types[i.args[0]] === STRING && texts.size < MAX_VARIABLES)
        texts.add(i.dst);
    });
  for (const [i, r] of sites) if (!texts.has(r) || (i.args[0] !== r && sources.get(i.args[0]) !== r)) sites.delete(i);

  const onlyLooks = (i: RegInstr, copy: Reg, r: Reg) =>
    LOOKS.has(i.op) ||
    (sites.get(i) === r && i.args[1] !== copy) ||
    (i.op === "get" && flow.constants[i.args[1]]?.x === "length");
  /** Whether no append to the variable can come between the two. */
  function isUnchanged(from: RegInstr, to: RegInstr, r: Reg) {
    const [pending, seen] = [[places.get(to)!], new Set<Block>()];
    let steps = 0;
    for (let [b, n] of pending) {
      while (n-- && b.instrs[n] !== from) if (sites.get(b.instrs[n]) === r || ++steps > MAX_STEPS) return false;
      if (n < 0 && (!b.preds.length || b.preds.some(before => before.handler === b))) return false;
      for (const before of n < 0 ? b.preds : [])
        if (!seen.has(before)) (seen.add(before), pending.push([before, before.instrs.length]));
    }
    return true;
  }
  const isBorrow = (i: RegInstr, r: Reg) =>
    i.op === "mov" &&
    flow.sets[i.dst] === 1 &&
    flow.usersOf(i.dst).every(use => onlyLooks(use, i.dst, r) && isUnchanged(i, use, r));

  const shares = new Map<RegInstr, Reg[]>();
  for (const r of new Set(sites.values()))
    for (const i of flow.usersOf(r)) if (!onlyLooks(i, r, r) && !isBorrow(i, r)) shares.getOrInsert(i, []).push(r);
  const operands = new Map<RegInstr, RegInstr>();
  for (const [i, r] of sites) {
    const [b, n] = places.get(i)!;
    const sum = b.instrs[n - 1];
    const isSum = sum?.op === "concat" || (sum?.op === "binary" && sum.x === "+" && flow.types[sum.dst] === STRING);
    if (isSum && sum.dst === i.args[1] && sum.dst !== i.args[0] && flow.sets[sum.dst] === 1)
      if (flow.usersOf(sum.dst).length === 1 && !flow.constants[sum.dst]) operands.set(sum, i);
    if (flow.usersOf(i.dst).length > 1) shares.getOrInsert(b.instrs[n + 1], []).push(r);
  }
  return sites.size ? { sites, roomy, shares, operands } : undefined;
}
