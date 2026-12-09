"use dough";
import { EMPTY } from "dough";
import { Accessor, Collection, Deferred, JSArray, JSFunction, JSObject, JSSymbol, keyToValue, NOBODY, O, P, RegExpObject, sameValue } from "./index.ts";
import { seriesOf } from "./index.ts";
import type { JS, Key } from "./index.ts";

function orHole(v: JS | Empty): JS {
  return v === EMPTY ? NOBODY : v;
}

function elementsOf(a: JSArray, into: JS[]): void {
  const literal = a.literal();
  into.push(a.length);
  if (literal !== null || !a.sparse) for (const e of literal?.elems ?? a.elems) into.push(orHole(e));
  else for (let i = 0; i < Math.min(a.length, 65536); i++) into.push(orHole(a.getOwn(i).value));
}

/** All that a script can read off it. It runs no code, and leaves the object as it is. */
export function factsOf(o: JSObject, skipsUsual: boolean): JS[] {
  const shape = o.shape;
  const all: JS[] = [shape.proto, o.flags & O.Extensible];
  for (let i = 0; i < shape.count; i++) {
    const key = shape.table.keys[i];
    if (key === EMPTY || (key instanceof JSSymbol && key.isPrivate && !key.description!.startsWith("#"))) continue;
    const v = o.slot(i), name = keyToValue(key as Key);
    if (skipsUsual && (key === "length" || key === "name" || (key === "prototype" && v instanceof JSObject && v.ownKeys().length <= 1))) continue;
    if (v instanceof Accessor && !(v instanceof Deferred)) all.push(name, shape.flagsAt(i) & ~P.Watched, v.getter, v.setter);
    else all.push(name, shape.flagsAt(i) & ~P.Watched, v, undefined);
  }
  const list = o instanceof JSArray ? o : seriesOf(o);
  if (list !== null && !list.isUnknown) elementsOf(list, all);
  if (o instanceof Collection) for (const e of o.entries) if (e.key !== EMPTY) all.push(e.key, e.value);
  if (o instanceof RegExpObject) all.push(o.pattern);
  return all;
}

export class Record {
  private readonly wasLazy: boolean;
  readonly facts: JS[];

  constructor(private readonly o: JSObject) {
    this.wasLazy = o instanceof JSFunction && (o.flags & O.Lazy) !== 0;
    this.facts = factsOf(o, false);
  }

  /** Or a function has merely made its usual properties. */
  isExactly(): boolean {
    const before = this.facts, now = factsOf(this.o, this.wasLazy);
    return now.length === before.length && now.every((v, i) => sameValue(v, before[i]));
  }

  isUpToDate(): boolean {
    const before = this.facts, now = factsOf(this.o, this.wasLazy);
    return now.length === before.length && now.every((v, i) => sameValue(v, before[i]) || before[i] instanceof Deferred || before.at(i + 1) instanceof Deferred);
  }
}

/** Of all that can be reached by way of properties. */
export class Survey {
  private readonly records = new Map<JSObject, Record>();

  constructor(roots: JS[]) {
    const todo = roots.slice();
    while (todo.length > 0) {
      const o = todo.pop();
      if (!(o instanceof JSObject) || this.records.has(o)) continue;
      const made = new Record(o);
      this.records.set(o, made);
      for (const v of made.facts) todo.push(v);
    }
  }

  isUnchanged(): boolean {
    for (const r of this.records.values()) if (!r.isUpToDate()) return false;
    return true;
  }
}
