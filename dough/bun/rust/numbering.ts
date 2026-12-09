import { EMPTY, standstill } from "dough";
import { JSMap } from "../../engine/collections.ts";
import * as E from "../../engine/index.ts";
import { JSArray, JSObject } from "../../engine/index.ts";
import type { Any } from "./script.ts";

/**
 * For the elements of a list that can be read without running anything: the number that `map` has, or gets, from `distinct` on. NaN gets a
 * new one each time. How many numbers there are then, or -1 for another list.
 */
export function numberElements(map: JSObject, list: Any, distinct: u32, found: (element: Any, number: u32) => void): int {
  return standstill<int>(() => {
    if (!(map instanceof JSMap && list instanceof JSArray && E.iteratesPlainly(list))) return -1;
    let next = distinct;
    map.expect(list.elems.length);
    for (let i = 0; i < list.elems.length; i++) {
      const element = E.orUndefined(list.elems[i]), isNan = typeof element === "number" && Number.isNaN(element);
      const known = isNan ? EMPTY : map.lookUp(element);
      if (known === EMPTY && !isNan) map.putIn(element, next, 0);
      found(element, typeof known === "number" ? known >>> 0 : next);
      if (typeof known !== "number") next = (next + 1) >>> 0;
    }
    return next;
  });
}
