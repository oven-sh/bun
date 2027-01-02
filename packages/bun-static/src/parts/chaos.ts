// For BUN_STATIC_CHAOS=<seed>[:<from>-<to>]. Most tests run their code once, so they never meet what a profile turns on.
// This makes that code hot and the profile wrong, neither of which may change a result. Such code also tests each type that it has proven.
//
// The seed modulo 3 says how many facts are lies: none, a few or most. The range picks functions by where they start in the bundle.

import type { Node } from "../scope";
import type { Block } from "./flow";
import { positionOfId } from "./outline";
import type { Facts, SavedProfile } from "./profile";

const [seed, from = 0, to = Infinity] = process.env.BUN_STATIC_CHAOS?.match(/\d+/g)?.map(Number) ?? [];
const LIES = [0, 0.2, 0.7][seed % 3];
/** On both sides of each threshold of the emitter. */
const COUNTS = [0, 1, 15, 120, 300, 5000, 1e6];
const MAX_COUNT = 2 ** 31;

/** With BUN_STATIC_FICKLE=1, one in eight checks of a fast path fails for no reason. So each slow path runs, behind all that may come before it. */
export const FICKLE = !!process.env.BUN_STATIC_FICKLE;

const covers = (position: number) => seed !== undefined && from <= position && position < to;
export const isChaotic = (id: number) => covers(positionOfId(id));
/** It only depends on the subject, so that all parts get the same. */
function dice(...subject: number[]) {
  let rolls = 0;
  const roll = () => Bun.hash.xxHash32(`${seed} ${subject} ${rolls++}`) / 2 ** 32;
  return { roll, pick: <T>(list: T[]) => list[Math.floor(roll() * list.length)] };
}

export function chaotic<T>(Honest: T): T {
  if (seed === undefined) return Honest;
  return class extends (Honest as typeof SavedProfile) {
    /** A lie is made of what is true elsewhere, so that it passes some guards. By key, and -1 has those of all properties. */
    #truths = new Map<number, Facts[]>();
    #told = new Map<string, Facts | undefined>();

    override clear() {
      (super.clear(), this.#truths.clear(), this.#told.clear());
    }
    protected override find(id: number, blocks?: Block[]) {
      const counts = super.find(id, blocks);
      if (!counts?.totals || !isChaotic(id)) return counts;
      const { roll, pick } = dice(id);
      const [factor, noise] = [pick(COUNTS.slice(2)), pick([0, LIES / 4, LIES])];
      const totals = counts.totals.map((count, n) =>
        n && roll() < noise ? pick(COUNTS) : Math.min(count * factor, MAX_COUNT),
      );
      const groups = counts.groups.map((group, n) => (totals[n] && !counts.totals[n] ? counts.groups[0] : group));
      return { ...counts, totals, peaks: totals, groups };
    }
    override factsAt(span: Node, key: number): any {
      const truth = super.factsAt(span, key);
      if (!covers(span.start)) return truth;
      const told = this.#told.getOrInsertComputed(`${span.start} ${span.end} ${key}`, () => {
        const { roll, pick } = dice(span.start, span.end, key);
        const isOperand = key >= 64 && key < 256;
        const lists = (isOperand ? [64] : [key, key < 64 ? key : -1]).map(n => this.#truths.getOrInsert(n, []));
        const other = pick(pick(lists)) ?? truth;
        if (truth) for (const list of lists) list.push(truth);
        if (!other || roll() >= LIES) return truth;
        if (isOperand && roll() < 0.5) return { ...other, kinds: (8 << (4 * ~~(8 * roll()))) >>> 0 };
        const field = pick(Object.keys(other)) as keyof Facts;
        return truth && roll() < 0.5 ? { ...truth, [field]: other[field] } : other;
      });
      // The caller changes them.
      return told && { ...told };
    }
  } as T;
}
