"use dough";
import * as E from "../index.ts";
import { Args, JSObject } from "../index.ts";
import type { JS } from "../index.ts";
import { eachGlobal, former } from "./renewal.ts";

/** Native code for what is usual, before functions of the scripts in js/, which see to all the rest. */
export class Shortcuts {
  private long: Gc<Map<Atom, JS>> = new Map<Atom, JS>();

  constructor(
    /** They only go by what they are given. */
    private readonly arePure = false,
  ) {
    eachGlobal<Gc<Map<Atom, JS>>>(it => former(this.long, (this.long = it)), () => new Map<Atom, JS>());
  }

  add(on: JSObject, name: Atom, body: Own<E.Native>): void {
    const f = E.toObject(on.getProp(name));
    this.long.set(name, f);
    const short = E.newNative(name, E.toInt32(f.getProp("length")) & 255, body);
    for (const key of f.ownKeys()) if (key instanceof E.JSSymbol) short.append(key, f.getProp(key), f.getOwn(key).flags);
    short.onlyComputes = this.arePure;
    on.setProp(name, short);
    if (this.arePure && E.imaging.isOn) E.permitted.set(short, false);
  }

  slowly(name: Atom, self: JS, args: Args): JS {
    "use noinline";
    return E.callWithCopy(this.long.get(name), self, args);
  }

  /** For a function that has no more parameters than these. */
  slowlyWith(name: Atom, self: JS, a: JS, b: JS = undefined, c: JS = undefined, d: JS = undefined): JS {
    "use noinline";
    return E.call4(this.long.get(name), self, a, b, c, d);
  }
}
