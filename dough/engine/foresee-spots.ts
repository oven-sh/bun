"use dough";
import { Terrain } from "./foresee-forms.ts";

/** An instruction in a run of a function, and what has called that. */
export class Spot {
  /** The innermost loop around it, be it in a caller. */
  private readonly context: number;

  constructor(
    readonly run: int,
    readonly pc: int,
    readonly terrain: Terrain,
    readonly caller: Spot | null,
  ) {
    this.context = terrain.loop[pc] >= 0 ? run * 2 ** 24 + terrain.loop[pc] : (caller?.context ?? -run);
  }

  private get outside(): Spot | null {
    return this.terrain.loop[this.pc] < 0 ? this.caller : null;
  }

  private known = 0;

  get depth(): int {
    return (this.known ||= (this.outside?.depth ?? 0) + 1);
  }

  /** No loop has been entered or left in between. There has been no way around it, nor around the calls up to the `last`th that have led to it. */
  follows(earlier: Spot | null, last: number): boolean {
    if (earlier?.context !== this.context) return false;
    let then: Spot | null = earlier;
    let level = 0;
    for (let at: Spot | null = this; at !== null; at = at.outside, level++) {
      while (then !== null && then.depth > at.depth) then = then.outside;
      const from = then?.run === at.run ? then.pc : undefined;
      if (level <= last && at.terrain.canBeAvoided(at.pc, from ?? 0)) return false;
      if (from !== undefined) return from <= at.pc;
    }
    return false;
  }
}

/** Not all rounds keep to the order of the program. */
export const position = { now: (): Spot | null => null, isInOrder: true, isLastRound: false };
