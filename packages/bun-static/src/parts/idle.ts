// The parameters that a function only keeps for the sake of weak references. See "Idle parameters" in DESIGN.md.

import { isKeep, type Reg } from "../lower";
import type { RegInstr } from "../ssa";
import type { Block } from "./flow";

/** A keep that no other use of its register can follow. The slot may be given any value. */
export const isIdle = (i: Pick<RegInstr, "op" | "x">) => i.op === "not" && i.x === "idle";

/** Marks those uses, and returns their registers. */
export function findIdle(blocks: Block[], points: Block[]) {
  const idle = new Set<Reg>();
  const keeps = points.flatMap(({ succs: [b] }) => b.instrs.filter(isKeep).map(i => ({ i, b })));
  if (!keeps.length) return idle;
  const [usedIn, setters]: [Block[][], { i: RegInstr; b: Block }[][]] = [[], []];
  for (const b of blocks)
    for (const i of b.instrs) {
      if (!isKeep(i)) for (const r of i.args) (usedIn[r] ??= []).push(b);
      if (i.op === "mov") (setters[i.dst] ??= []).push({ i, b });
    }
  for (let [r, all] of Map.groupBy(keeps, ({ i }) => i.args[0])) {
    const needed = new Set(usedIn[r]);
    for (const b of needed) for (const from of b.preds) needed.add(from);
    const late = all.filter(({ b }) => !needed.has(b));
    // The frame may as well keep the argument, and the variable then needs no slot.
    const [first, other] = setters[r] ?? [];
    if (late.length === all.length && first?.b.id > points[0].id && !other && usedIn[first.i.args[0]].length === 1)
      r = first.i.args[0];
    for (const { i } of late) ((i.x = "idle"), (i.args = [r]), idle.add(r));
  }
  return idle;
}
