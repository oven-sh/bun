"use dough";
// What copies would have to wait for when they first run is done before the image is made.
import { BoundFunction, checkAllClaims, Closure, factsOf, Import, isReady, JSObject, JSPromise, Pattern, readAllFamilies, recognize, RegExpObject } from "./index.ts";
import { isOld, Scope, tryHeldAgain } from "./index.ts";
import type { Code, JS } from "./index.ts";

function reachableFrom(roots: JS[], isNew: boolean): JSObject[] {
  const seen = new Set<JS>(), todo = roots.slice(), all: JSObject[] = [];
  while (todo.length > 0) {
    const v = todo.pop();
    if (!(v instanceof JSObject || v instanceof Scope || v instanceof Import) || seen.has(v) || (isNew && isOld(v))) continue;
    seen.add(v);
    if (v instanceof Scope) todo.push(v.parent, ...v.vars);
    if (v instanceof Import) todo.push(v.vars[v.index]);
    if (!(v instanceof JSObject)) continue;
    all.push(v);
    for (const each of factsOf(v, false)) todo.push(each);
    if (v instanceof Closure) todo.push(v.scope, v.home, v.fields, ...v.code.imports);
    if (v instanceof BoundFunction) todo.push(v.target, v.self, ...v.bound);
    if (v instanceof JSPromise) todo.push(v.value);
  }
  return all;
}

export function preparePatterns(roots: JS[]): void {
  for (const o of reachableFrom(roots, true)) if (o instanceof RegExpObject) o.pattern.prepare();
}

export function getReady(roots: JS[], codes: Code[]): void {
  const all = reachableFrom(roots, false);
  readAllFamilies();
  for (let round = 0; round < 3; round++) {
    for (const o of all) if (o instanceof Closure && o.code.needs !== null && o.code.isInProfile) isReady(o);
    for (const o of all) recognize(o);
    checkAllClaims();
    tryHeldAgain();
  }
  for (const o of all) if (o instanceof RegExpObject) o.pattern.prepare();
  for (const code of codes) if (code.isInProfile) for (const v of code.constants) if (v instanceof Pattern) v.prepare();
}
