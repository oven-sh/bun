"use dough";
// For whoever wants to see what has been made.
import { needsOf } from "dough";
import { plaited } from "./forms.ts";
import type { Plaited } from "./forms.ts";
import { caseOfForm, g } from "./graph.ts";
import { Plait } from "./leave.ts";
import { ASIDE, Word } from "./plan.ts";

const nameOf = (n: i32): string => (!g.isConstant(n) ? "v" + n : typeof g.constantIn(n) === "object" ? "#" + n : "`" + String(g.constantIn(n)).slice(0, 12) + "`");

export function showGraph(it: Plait): void {
  for (let b = 0; b < g.blocks; b++) {
    console.error(`B${b} from ${g.from[b].join()} to ${g.ways[b].join()}${g.loop[b] === b ? " loop until " + g.end[b] : ""}${g.isAside[b] ? " aside" : ""}`);
    for (const [k, phi] of g.phis[b].entries()) {
      const given = g.given[b].filter((_, i) => i % g.phis[b].length === k).map(nameOf);
      console.error(`  v${phi} = phi r${g.rep[phi]} t${g.type[phi]} [${g.low[phi]},${g.high[phi]}] ${given.join()}`);
    }
    for (let n = g.first[b]; n !== 0; n = g.next[n]) {
      const inputs = [0, 1, 2, 3].filter(k => g.input[4 * n + k] > 0).map(k => nameOf(g.input[4 * n + k]));
      console.error(`  v${n} = K${g.op[n]} ${inputs.join()} x${g.unit[8 * n + 5]} r${g.rep[n]} ${it.codes.at(g.code[n])?.name ?? ""}@${g.pc[n]}${g.exit[n] > 0 ? " why" + g.why[n] : ""}`);
    }
  }
}

export function showPlan(plan: Uint32Array): void {
  for (let at = 0; at < plan.length; at += Word.Count) {
    const form = needsOf<Plaited>(plaited, plan[at] & 0xffff, 5);
    const units = [plan[at] >>> 16, ...[1, 2, 3].flatMap(k => [plan[at + k] & 0xffff, plan[at + k] >>> 16])];
    const [place, i] = [plan[at + Word.Place], at / Word.Count];
    const how = `${(form & 1024) !== 0 ? "long" : ""} tie${(form >> 11) & 7} number${(form >> 14) & 7}`;
    const ways = `${plan[at + Word.Next]},${plan[at + Word.Target]},${plan[at + Word.Again]}`;
    console.error(`${(place & ASIDE) !== 0 ? "      " : ""}${i}: ${form === 0 ? "row" : "K" + caseOfForm(form)} ${units.join()} ${how} -> ${ways} state${place & 0xffffff}`);
  }
}
