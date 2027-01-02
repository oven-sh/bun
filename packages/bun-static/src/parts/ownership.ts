// The way of the profile to plans.ts, and of its plans to the helpers.

import { writeFileSync } from "node:fs";
import type { Reg } from "../lower";
import { quotedNode, quoteOf } from "../wording";
import { Prover } from "./borrows";
import { BUILTINS, CALLEE } from "./emit";
import { MAY, type Target } from "./facts";
import type { Flow } from "./flow";
import { IS_SYSTEM } from "./ir";
import { idOf } from "./lower";
import { FIRST_FUNCTION } from "./outline";
import { NO_PLAN, type Depth, type Plan } from "./owned";
import { Planner, type Lot } from "./plans";
import type { Profile } from "./profile";
import { flowOf } from "./shelf";

/** In a large program, a function is looked at if a block has run this often in one recording. */
export const MIN_RUNS = 12;
/** Without a profile, all functions are, unless there are more than this. A fuzzer with large batches sets BUN_STATIC_PLAN_ALL. */
const MAX_UNPROFILED = 4000;
const MAX_EXPLAINED = 500;

export interface Hints {
  isProfiled: boolean;
  /** Both by the id of a function. */
  heats: [number, number][];
  guesses: [number, Map<Reg, Target>][];
}
export function hintsOf(flows: Flow[], profile?: Profile): Hints {
  const hints: Hints = { isProfiled: !!profile, heats: [], guesses: [] };
  for (const { lowering, blocks, constants } of flows) {
    if (!lowering.part.sealed || lowering.part.without.includes("ownership")) break;
    const id = idOf(lowering.fn);
    const counts = profile?.countsOf(id, blocks.length);
    if (!profile && !lowering.part.isSystem) hints.heats.push([id, MIN_RUNS]);
    if (!counts?.[0]) continue;
    const [guesses, names] = [new Map<Reg, Target>(), new Map<Reg, string>()];
    for (const b of blocks)
      for (const i of counts[b.id] ? b.instrs : []) {
        if (i.op === "get") names.set(i.dst, constants[i.args[1]]?.x);
        if ((i.op !== "call" && i.op !== "new") || constants[i.args[0]] || i.x.known) continue;
        const [start, end] = quoteOf(quotedNode(i));
        const id = profile!.factsAt({ start, end }, CALLEE)?.callee ?? 0;
        const target =
          id >= FIRST_FUNCTION
            ? id
            : (BUILTINS.get(id)?.find(code => code.split(".").at(-1) === names.get(i.args[0])) ??
              BUILTINS.get(id)?.[0]);
        // Its model goes by the name in the prelude.
        if (target) guesses.set(i.dst, target === "Generator.prototype.next" ? "Generator#next" : target);
      }
    hints.heats.push([id, profile!.countsOf(id, blocks.length, "peaks")!.reduce((a, b) => Math.max(a, b))]);
    if (guesses.size) hints.guesses.push([id, guesses]);
  }
  return hints;
}

/** The JSON of the sites, by four times the id of a function plus its variant. In place of a fourth variant, it has its grounds. */
export type Plans = Map<number, string>;
let [planner, roots]: [Planner, number[]] = [undefined!, []];
/** The thread has to have the code. */
export function startPlans(all: Hints[], trusts: boolean) {
  const heats = all.flatMap(part => part.heats);
  const guesses = new Map(all.flatMap(part => part.guesses));
  const [isProfiled, isLarge] = [
    !!all[0]?.isProfiled,
    heats.length > MAX_UNPROFILED && !process.env.BUN_STATIC_PLAN_ALL,
  ];
  const least = isLarge ? MIN_RUNS : +isProfiled;
  planner = new Planner(new Prover((fn, dst) => guesses.get(fn)?.get(dst), isProfiled, trusts), least);
  roots = isLarge && !isProfiled ? [] : heats.filter(([, runs]) => runs >= least).map(([id]) => id);
  planner.visitAll(roots);
  planner.rewind();
}
/** And now the facts too. */
export function finishPlans(keep?: string): Plans {
  planner.prover.learn();
  planner.visitAll(roots);
  if (keep) writeFileSync(`${keep}/sites.tsv`, planner.table());
  const plans: Plans = new Map(
    Array.from(planner.plans(), ([key, sites]) => [key, JSON.stringify([planner.copies.has(key), ...sites])]),
  );
  for (const [id, all] of planner.grounds()) plans.set(4 * id + 3, JSON.stringify([...all]));
  return plans;
}

/** For --explain: the sites that have run most. A number stands for that position in the source. */
export function explainPlans(): (string | number)[][] {
  const starts = new Map<number, number[]>();
  const startsOf = (id: number) => flowOf(id, true).blocks.flatMap(b => b.instrs.map(i => i.node.start));
  const at = (id: number, index: number) => starts.getOrInsertComputed(id, startsOf)[index];
  const isSum = ({ maker, body, instr }: Lot) =>
    maker === "binary" && !(body.facts.at(instr.index).result.may & MAY.string);
  const fates = planner.fates().filter(({ lot }) => !(lot.body.fn.flags & IS_SYSTEM) && !isSum(lot));
  const owned = fates.filter(({ last }) => last.home && last.home !== "caller");
  const lines = fates
    .sort((a, b) => b.runs - a.runs)
    .slice(0, MAX_EXPLAINED)
    .map(({ lot, last: { body, instr, home, summary }, runs }) => {
      const {
        fn = body.fn.id,
        index = instr.index,
        reason = "goes to an unknown caller",
        culprit,
      } = summary.fault ?? {};
      const verdict =
        home && home !== "caller" ? `owned by the ${home}` : `traced: ${reason}${culprit ? ` (${culprit})` : ""}`;
      return [
        at(lot.body.fn.id, lot.instr.index),
        `: ${lot.kind}${runs > 1 ? `, ${runs} times` : ""}, ${verdict} at `,
        at(fn, index),
      ];
    });
  return [[`${owned.length} of ${fates.length} sites have an owner, after ${planner.prover.steps} steps`], ...lines];
}

let plans: Plans = new Map();
export const usePlans = (given: Plans) => void (plans = given);
export const groundsOf = (id: number): number[] => JSON.parse(plans.get(4 * id + 3) ?? "[]");
export function planOf(id: number, variant: Depth): Plan {
  const text = plans.get(4 * id + variant) ?? plans.get(4 * id);
  if (!text) return NO_PLAN;
  const [isCopied, ...sites] = JSON.parse(text);
  return { sites: new Map(sites), isCopied };
}
