// The image only has dense arrays. A sparse one takes no room in the build, so the limit on data does not see it.

import { types } from "node:util";
import type { Fn } from "./scope";
import type { Snapshot } from "./snapshot";

/** In all arrays together. No image has room for more. */
export const MOST_HOLES = 2 ** 25;
/** The build of a program that has more is repeated, and stops before it has these. */
const MANY_HOLES = 2 ** 21;

/** In what the top level leads to so far. It may miss some. */
export function hasManyHoles(snapshot: Snapshot, main: Fn) {
  const found = new Set<any>();
  const add = (o: unknown) => Object(o) === o && !types.isProxy(o) && !snapshot.paths.has(o) && found.add(o);
  for (const v of main.scope.vars.values()) add(snapshot.peek(v, snapshot.env));
  let holes = 0;
  for (const o of found) {
    let keys = 0;
    for (const [, value] of snapshot.entriesIn(o)) (add(value), keys++);
    if (Array.isArray(o) && (holes += Math.max(o.length - keys, 0)) > MANY_HOLES) return true;
    add(Object.getPrototypeOf(o));
    const closure = snapshot.closures.get(o);
    for (const v of closure?.fn.free ?? [])
      if (v.fn.parent || v.scope !== v.fn.scope) add(snapshot.peek(v, closure!.env));
  }
  return false;
}
