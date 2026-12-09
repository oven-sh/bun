"use dough";
"use on demand";
// What the classes have in common
import { atom } from "dough";
import * as E from "../index.ts";
import { Args, JSObject, JSSymbol, P, PlainObject, realm, Shape, throwType } from "../index.ts";
import type { JS } from "../index.ts";
import { Among, supportedOf } from "./negotiation.ts";
import { Options } from "./options.ts";
import { canonicalLocales } from "./tags.ts";

export const inRealm = { protoFor: (r: E.Realm, key: string): JSObject => r.intrinsic(key) };
export const shapeOf = (name: string): Shape => E.rootShape(inRealm.protoFor(realm, "Intl." + name + ".prototype"));

export const enum Called {
  WithNew,
  Plainly,
  /** And the object that it is called on may become one: 4.3, note 1 */
  OnObject,
}

export class Service<T extends JSObject> {
  readonly proto: JSObject = E.newProto(realm.objectProto);
  private made: JS = undefined;

  constructor(
    readonly name: string,
    private readonly brand: (v: JS) => T | null,
    private readonly fallback: JSSymbol | null = null,
  ) {}

  private expect(self: JS, member: string): T {
    return this.brand(self) ?? throwType("Intl." + this.name + ".prototype." + member + " called on value that's not a " + this.name);
  }

  private unwrapped(self: JS): JS {
    if (this.fallback === null || !(self instanceof JSObject) || this.brand(self) !== null) return self;
    return E.ordinaryHasInstance(this.made, self) ? E.getV(self, this.fallback) : self;
  }

  method(name: Atom, arity: u8, body: Own<(self: T, args: Args) => JS>): void {
    E.method(this.proto, name, arity, (self, args) => body(this.expect(self, name), args));
  }

  getter(name: Atom, get: Own<(self: T) => JS>): void {
    E.accessor(this.proto, name, self => get(this.expect(this.unwrapped(self), name)), null);
  }

  resolvedOptions(fill: Own<(self: T, into: Record) => void>): void {
    E.method(this.proto, "resolvedOptions", 0, self => {
      const all = new Record();
      fill(this.expect(this.unwrapped(self), "resolvedOptions"), all);
      return all.made;
    });
  }

  finish(on: JSObject, arity: u8, called: Called, among: Among | null, make: Own<(shape: Shape, args: Args) => JSObject>): void {
    const name = this.name, key = "Intl." + name + ".prototype";
    const c = E.constructor(name, arity, this.proto, (self, args, newTarget) => {
      if (newTarget === undefined && called === Called.WithNew) E.needsNew(name);
      if (newTarget !== undefined) return make(E.shapeFor(newTarget, r => E.rootShape(inRealm.protoFor(r, key))), args);
      const made = make(E.rootShape(this.proto), args);
      if (called !== Called.OnObject || !(self instanceof JSObject) || !E.ordinaryHasInstance(this.made, self)) return made;
      self.defineOrThrow(this.fallback!, E.dataDesc(made, 0));
      return self;
    });
    this.made = c;
    realm.intrinsics.set(key, this.proto);
    E.tag(this.proto, "Intl." + name);
    on.append(atom(name), c, P.Hidden);
    if (among !== null) E.method(c, "supportedLocalesOf", 1, (self, args) => supportedLocalesOf(among, args));
    if (E.imaging.isOn) for (const each of [c, this.proto]) E.permitAllIn(each, 1, []);
  }
}

function supportedLocalesOf(among: Among, args: Args): JS {
  const requested = canonicalLocales(args.at(0));
  Options.coerced(args.at(1)).matcher();
  return arrayOfTexts(supportedOf(among, requested));
}

/** To an instance */
export function bound(arity: u8, body: Own<E.Native>): E.NativeFunction {
  const made = E.newNative("", arity, body);
  if (E.imaging.isOn) E.permitAllIn(made, 0, []);
  return made;
}

export const arrayOfTexts = (all: string[]): JS => E.arrayOf(all.map<JS>(text => text));

export function failed(what: string): never {
  throwType("failed to " + what);
}

export class Record {
  readonly made: JSObject = E.newObject();

  /** Nothing is left out. */
  set(name: Atom, value: JS): void {
    if (value != null) this.made.append(name, value, P.All);
  }
}

const shapes = new Map<string, Shape>();
let shapesOf: E.Realm | null = null;
E.asCache(() => void ((shapesOf = null), shapes.clear()));

/** Of plain objects with these properties */
export function shapeWith(names: string): Shape {
  if (shapesOf !== realm) (shapesOf = realm), shapes.clear();
  const known = shapes.get(names);
  if (known !== undefined) return known;
  const sample = E.newObject();
  for (const name of names.split(" ")) sample.append(atom(name), undefined, P.All);
  shapes.set(names, sample.shape);
  return sample.shape;
}

export class Part implements Value {
  constructor(
    readonly type: string,
    readonly value: string,
    readonly more: string = "",
  ) {}
}

/** `more`: what the third property is called, where there is one */
export function arrayOfParts(parts: Part[], more: string = ""): JS {
  const two = shapeWith("type value"), three = more === "" ? two : shapeWith("type value " + more);
  return E.arrayOf(
    parts.map<JS>(part => {
      const o = new PlainObject(part.more === "" ? two : three, 3);
      o.slots[0] = part.type;
      o.slots[1] = part.value;
      if (part.more !== "") o.slots[2] = part.more;
      return o;
    }),
  );
}
