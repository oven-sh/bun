"use dough";
// What jsc/bindings/Lint*.cpp get from a `CustomValue`
import { EMPTY } from "dough";
import * as E from "../../index.ts";
import { Accessor, Desc, Has, JSObject, O, P, Prop, Roomy, Seeming, Shape } from "../../index.ts";
import type { JS, Key } from "../../index.ts";

export const LAZY = P.Enumerable | P.Configurable | P.Accessor;

function asData(shape: Shape, slot: int): Shape | null {
  let made: Shape | null = shape;
  while (made !== null && made.count > slot) made = made.parent;
  for (let i = slot; made !== null && i < shape.count; i++) made = made.with(shape.table.keys[i] as Key, i === slot ? P.All : shape.flagsAt(i));
  return made;
}

function holderOf(self: JS, key: Atom): Lazy | null {
  for (let o = self instanceof JSObject ? self : null; o !== null; o = o.shape.proto) if (o instanceof Lazy && o.waitsAt(key) >= 0) return o;
  return null;
}

/** To a script it is a plain property, of which the value is made when it is first asked for. */
export class Pending extends Accessor {
  private readonly after = new Map<Shape, Shape>();

  constructor(
    key: Atom,
    readonly make: (holder: Lazy) => JS,
    /** Or else `make` sees to that */
    readonly isKept = true,
  ) {
    super(
      E.newNative(key, 0, self => holderOf(self, key)?.make(key)),
      E.newNative(key, 1, (self, args) => void (self instanceof Lazy ? self.set(key, args.at(0), self) : E.setOnReceiver(key, args.at(0), self))),
    );
    E.roomy.areMixed = true;
  }

  shapeAfter(before: Shape, slot: int): Shape | null {
    const known = this.after.get(before);
    if (known !== undefined) return known;
    const made = asData(before, slot);
    if (this.after.size >= 4096) this.after.clear();
    if (made !== null) this.after.set(before, made);
    return made;
  }
}

export class Lazy extends Seeming {
  waitsAt(key: Key): i32 {
    const slot = this.ownShape.find(key);
    return slot >= 0 && this.slots[slot] instanceof Pending ? slot : -1;
  }

  replace(key: Key, value: JS): void {
    const slot = this.waitsAt(key);
    if (slot < 0) return;
    const after = this.flags === O.Extensible ? (this.slots[slot] as Pending).shapeAfter(this.ownShape, slot) : null;
    this.slots[slot] = value;
    if (after !== null) this.reshape(after);
    else this.setFlags(slot, P.All);
  }

  make(key: Key): JS {
    const pending = this.slots[this.waitsAt(key)] as Pending, value = pending.make(this);
    if (pending.isKept) this.replace(key, value);
    return value;
  }

  /** By way of the getter, which goes to its realm. */
  private settle(key: Key): JS {
    const slot = this.waitsAt(key);
    return slot < 0 ? undefined : E.callGetter(this.slots[slot], this);
  }

  getOwn(key: Key): Prop {
    const slot = this.waitsAt(key);
    return slot < 0 ? super.getOwn(key) : new Prop(this.settle(key), P.All);
  }

  get(key: Key, receiver: JS): JS {
    return this.waitsAt(key) < 0 ? super.get(key, receiver) : this.settle(key);
  }

  set(key: Key, value: JS, receiver: JS): boolean {
    if (receiver === this) this.replace(key, undefined);
    return super.set(key, value, receiver);
  }

  define(key: Key, desc: Desc): boolean {
    if ((desc.has & (Has.Value | Has.Get | Has.Set)) !== 0) this.replace(key, undefined);
    else this.settle(key);
    return super.define(key, desc);
  }

  restrict(attributes: u8): boolean {
    for (const key of attributes === 0 ? [] : this.ownKeys()) this.settle(key);
    return super.restrict(attributes);
  }
}

/** To a script it is a property of a frozen object. The value is made each time. */
export class Computed extends Accessor {}

export class Computing extends Roomy {
  getOwn(key: Key): Prop {
    const p = super.getOwn(key);
    return p.value instanceof Computed ? new Prop(E.callGetter(p.value, this), P.Enumerable) : p;
  }

  define(key: Key, desc: Desc): boolean {
    return super.getOwn(key).value instanceof Computed ? E.applyDesc(this.getOwn(key), desc).value !== EMPTY : super.define(key, desc);
  }
}
