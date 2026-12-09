"use dough";
// What js/native-test.js cannot do in JavaScript
import * as E from "../../engine/index.ts";
import { JSObject } from "../../engine/index.ts";
import type { JS } from "../../engine/index.ts";
import { expose } from "../../engine/host/system.ts";

function nextIndex(list: JSObject, from: number): JS {
  for (const key of list.ownKeys()) if (E.indexOfKey(key) >= from) return 0 + E.indexOfKey(key);
  return undefined;
}

export function sourceOf(f: JS, leavesOutClasses: boolean): JS {
  if (!(f instanceof E.Closure) || f.code.source.isInternal || (leavesOutClasses && f.code.isClass)) return undefined;
  return f.code.source.slice(f.code.start, f.code.end);
}

export function newNatives(): JSObject {
  const t = E.newObject();
  const about = (name: Atom, tell: Own<(o: JSObject, more: JS) => JS>, otherwise: JS): void =>
    expose(t, name, 2, (self, args) => {
      const o = args.at(0);
      return o instanceof JSObject ? tell(o, args.at(1)) : otherwise;
    });
  about("nextIndex", (o, from) => nextIndex(o, E.toNumber(from)), undefined);
  about("sourceOf", o => sourceOf(o, false), undefined);
  about("boundThis", o => (o instanceof E.BoundFunction ? o.self : undefined), undefined);
  return t;
}
