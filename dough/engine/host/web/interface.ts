"use dough";
import { toWellFormed } from "../../builtins/string.ts";
import * as E from "../../index.ts";
import { Args, JSObject, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Attribute, throwCoded } from "../../web/dom-exception.ts";
import { webPrototypes } from "../inspect.ts";
import { expose } from "../system.ts";

export function need(count: u8, args: Args): void {
  if (args.length < count) throwCoded("ERR_MISSING_ARGS", "Not enough arguments");
}

export function usv(v: JS): string {
  if (v instanceof E.JSSymbol) E.throwType("Cannot convert a Symbol value to a string");
  return toWellFormed(typeof v === "string" ? v : E.toStr(v));
}

export function iteratorMethodOf(v: JSObject): JSObject | undefined {
  const method = v.getProp(E.symIterator);
  return method == null ? undefined : E.callableOr("Symbol.iterator property should be callable", method);
}

/** `sequence<sequence<string>>` */
export function listsOfTexts(lists: JSObject, iterate: JSObject, text: (v: JS) => string): string[][] {
  const all: string[][] = [];
  E.forEachOf(lists instanceof E.JSArray && E.iteratesPlainly(lists) ? E.iterate(lists) : E.iterFrom(lists, iterate), list => {
    if (!(list instanceof JSObject)) throwCoded("ERR_INVALID_ARG_TYPE", "Value is not a sequence");
    const texts: string[] = [];
    E.forEachOf(E.iterateQuietly(list), v => E.checkRoom(texts.push(text(v))));
    E.checkRoom(all.push(texts));
  });
  return all;
}

export function misused(what: string, name: string, kind: string = "getter"): never {
  E.throwType("The " + what + "." + name + " " + kind + " can only be used on instances of " + what);
}

export function wrongThis(what: string, name: string): never {
  throwCoded("ERR_INVALID_THIS", "Can only call " + what + "." + name + " on instances of " + what);
}

/** A class of the web platform. What its functions take for `this` is up to them. */
export class Interface {
  readonly proto: JSObject;
  readonly shape: E.Shape;
  readonly c: JSObject;

  /** `make` is null if scripts cannot make one. */
  constructor(name: Atom, arity: u8, above: Interface | null, make: Own<((args: Args, shape: E.Shape) => JSObject) | null>) {
    const proto = E.newProto(above?.proto ?? realm.objectProto);
    const shape = E.rootShape(proto);
    let c: JSObject | null = null;
    c = E.constructor(name, arity, proto, (self, args, newTarget) => {
      if (make === null) throwCoded("ERR_ILLEGAL_CONSTRUCTOR", "Illegal constructor");
      if (newTarget === undefined) throwCoded("ERR_ILLEGAL_CONSTRUCTOR", "Use `new " + name + "(...)` instead of `" + name + "(...)`");
      return make(args, newTarget === c ? shape : E.shapeFor(newTarget, () => shape));
    });
    if (above !== null) c.setProto(above.c);
    webPrototypes.add(proto);
    this.proto = proto;
    this.shape = shape;
    this.c = c;
  }

  method(name: Atom, arity: u8, body: Own<E.Native>): void {
    expose(this.proto, name, arity, body);
  }

  attribute(name: Atom, get: Own<E.Native>, set: Own<E.Native | null> = null, peeks: E.Peek = E.Peek.Nothing): void {
    const getter = E.newNative("get " + name, 0, get);
    getter.peeks = peeks;
    const both = new Attribute(getter, set === null ? undefined : E.newNative("set " + name, 1, set));
    this.proto.append(name, both, P.Enumerable | P.Configurable | P.Accessor);
  }

  /** Comes last */
  putOn(all: JSObject): void {
    const name = E.toStr(this.c.getProp("name"));
    E.tag(this.proto, name);
    all.append(E.keyOfString(name), this.c, P.All);
  }
}
