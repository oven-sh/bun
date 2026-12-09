"use dough";
import { fixed } from "dough";
import { Cache, Closure, JSObject, observing } from "./index.ts";

// What the stub of a Dough module has written in JavaScript for its native code: to make an object, and to call a method. It is profiled and compiled like any other code.

type Place = Int<0, 1023>;

export class Helper {
  /** That of its code, when it was last looked at. */
  id: u32 = 0;
  constructor(
    readonly title: Atom,
    readonly f: Closure,
  ) {}
}

export const helpers = fixed<Helper | null>(1024, null);

export function placeOfHelper(title: string): Place {
  let hash = 0;
  for (let i = 0; i < title.length; i++) hash = (Math.imul(hash, 31) + title.charCodeAt(i)) | 0;
  return hash & 1023;
}

export function noteHelpers(all: JSObject): void {
  for (let i = 0; i < all.shape.count; i++) {
    const title = all.shape.table.keys[i], f = all.slot(i);
    if (typeof title === "string" && f instanceof Closure) helpers[placeOfHelper(title)] ??= new Helper(title, f);
  }
}

/** Null if it is better to do without. */
export function helperFor(title: Cache): Closure | null {
  "use inline";
  if (title.slot === 0) title.slot = 1024 + (placeOfHelper(title.key as Atom) & 1023);
  const h = helpers[title.slot & 1023];
  if (h === null || h.title !== title.key || !(h.f.code.isNative || observing.isOn)) return null;
  h.id = h.f.code.id;
  return h.f;
}
