"use dough";
import { stackGuard } from "dough";
import { HeldBack, JSPromise, Module } from "./index.ts";

/** What the load of a module waits for, and how many jobs later it hears of that */
export class Hearing {
  readonly modules = new Map<Module, int>();
  readonly promises = new Map<JSPromise, int>();
}

/**
 * Who is the first to ask for a module hears of it after one job, and who asks while it has yet to be made after two.
 * Who finds it made asks for what it imports in its place.
 */
export function noteWhoHears(root: Module, isAtOnce: boolean): void {
  if (root.hears !== null) return;
  const all = [root], places = new Map<Module, int>([[root, 0]]), levels: int[] = [0];
  for (let i = 0; i < all.length; i++) {
    const hears = new Hearing(), seen = new Set<Module>([all[i]]);
    const ask = (m: Module): void => {
      stackGuard();
      for (const it of m.awaitedRequests()) {
        hears.promises.set(it, hears.promises.get(it) ?? (it instanceof HeldBack && !it.isAskedFor ? 1 : 2));
        if (it instanceof HeldBack) it.isAskedFor = true;
      }
      for (const it of m.modulesImported()) {
        if (it.hasLoaded || seen.size === seen.add(it).size) continue;
        const place = places.get(it);
        if (place === undefined && it.hears === null) {
          places.set(it, all.push(it) - 1);
          levels.push(levels[i] + 1);
          hears.modules.set(it, 1);
        } else if (place !== undefined && (isAtOnce ? levels[place] > levels[i] : place > i)) {
          hears.modules.set(it, 2);
        } else {
          ask(it);
        }
      }
    };
    all[i].hears = hears;
    ask(all[i]);
  }
}

/** From when it has come to when `m` has loaded, or -1 if that does not depend on it */
export function jobsToHear(m: Module, promise: JSPromise, known: Map<Module, int> = new Map<Module, int>()): int {
  const before = known.get(m), hears = m.hears;
  if (before !== undefined || hears === null) return before ?? -1;
  stackGuard();
  let most: int = hears.promises.get(promise) ?? -1;
  for (const [below, jobs] of hears.modules) {
    const there = jobsToHear(below, promise, known);
    if (there >= 0) most = Math.max(most, there + jobs);
  }
  known.set(m, most);
  return most;
}
