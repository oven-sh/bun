"use dough";
import * as E from "../index.ts";
import { JSObject, P, realm } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { Borrowed, credit, owe } from "./debts.ts";
import { expose, text } from "./system.ts";

/** Its properties are made when they are first used. Once all are there, they are listed in that order. */
class StaticTable extends E.GlobalObject {
  private readonly made: Key[] = [];
  left = 0;
  changing: Key = "";
  before: Key = "";

  fill(key: Key, value: JS, flags: u8): JS {
    if (!(this.slot(this.shape.find(key)) instanceof E.Deferred)) return this.slot(this.shape.find(key));
    this.settle(key, E.dataDesc(value, flags));
    this.made.push(key);
    this.left--;
    return value;
  }

  /** Even if it is read-only */
  replace(key: Key, value: JS): void {
    const { flags } = this.getOwn(key);
    this.setFlags(this.shape.find(key), flags | P.Configurable);
    this.settle(key, E.dataDesc(value, flags));
  }

  define(key: Key, desc: E.Desc): boolean {
    this.getOwn(key);
    return super.define(key, desc);
  }

  delete(key: Key): boolean {
    this.getOwn(key);
    return super.delete(key);
  }

  ownKeys(): Key[] {
    const all = super.ownKeys();
    if (this.left > 0) return all;
    const first = new Set<Key>(this.made);
    const late = all.filter(key => !first.has(key) && key !== this.changing);
    const at = this.made.indexOf(this.before) + 1;
    const made = [...this.made.slice(0, at), this.changing, ...this.made.slice(at)];
    return [...late.filter(key => typeof key === "string"), ...made, ...late.filter(key => typeof key !== "string")];
  }
}

function label(f: JS, name: string, length: string): void {
  if (!(f instanceof JSObject)) return;
  f.define("length", E.dataDesc(Number(length), P.Configurable));
  f.define("name", E.dataDesc(name, P.Configurable));
}

/** `key/length` or `key=name/length` is about a function. `fixed` has `w` and `c` for the attributes that all lose. */
export function dress(o: JSObject, words: string, fixed: string): JS {
  const lost = (fixed.includes("w") ? P.Writable : 0) | (fixed.includes("c") ? P.Configurable : 0);
  for (const word of words.split(" ")) {
    const [names, length] = [word.split("/")[0].split("="), word.split("/").at(1)];
    const key = E.keyOfString(names[0]);
    if (length !== undefined) label(o.getProp(key), names[names.length - 1], length);
    if (lost !== 0) o.define(key, new E.Desc(lost, 0, undefined, undefined, undefined));
  }
  return o;
}

/**
 * A name that begins with `!` is read-only, and one that ends with `?` is not enumerable. None can be deleted. What follows is as for `dress`.
 * The value of `changing` is asked for each time.
 */
function newTable(names: string, values: JSObject, changing: JS, ask: JS): JSObject {
  const table = new StaticTable(realm.objectShape);
  table.renewShape();
  for (const all of names.split(" ")) {
    const [both, length] = [all.split("/")[0], all.split("/").at(1)];
    const [word, shown] = [both.split("=")[0], both.split("=").at(1)];
    const isFixed = word.startsWith("!");
    const isHidden = word.endsWith("?");
    const name = word.slice(isFixed ? 1 : 0, isHidden ? -1 : word.length);
    const key = E.keyOfString(name);
    if (name === changing) {
      const get = E.newNative("get " + name, 0, () => E.call0(ask, undefined));
      const set = E.newNative("set " + name, 1, (self, args) => void values.setProp(key, args.at(0)));
      table.changing = key;
      table.append(key, new E.Accessor(get, set), P.Enumerable | P.Accessor);
      continue;
    }
    const flags = (isFixed ? 0 : P.Writable) | (isHidden ? 0 : P.Enumerable);
    const borrowed = credit.isGiven ? new Borrowed() : null;
    const getter = E.newNative(name, 0, () => {
      const value = borrowed === null ? values.getProp(key) : borrowed.get(() => (owe(E.newNative(name, 0, () => table.getProp(key))), values.getProp(key)));
      if (length !== undefined) label(value, shown ?? name, length);
      return borrowed?.isSettled() === false ? value : table.fill(key, value, flags);
    });
    const setter = isFixed ? undefined : E.newNative(name, 1, (self, args) => void table.fill(key, args.at(0), flags));
    const deferred = new E.Deferred(getter, setter);
    if (E.imaging.isOn) E.patient.add(getter);
    if (name === "enableANSIColors") (deferred.find = () => values.getProp(key)), (deferred.sample = false);
    table.append(key, deferred, (flags & P.Enumerable) | P.Accessor | P.Configurable);
    table.left++;
    if (table.changing === "") table.before = key;
  }
  return table;
}

export function exposeTables(b: JSObject): void {
  expose(b, "newTable", 2, (self, args) => newTable(text(args.at(0), "names"), E.toObject(args.at(1)), args.at(2), args.at(3)));
  expose(b, "dress", 2, (self, args) => dress(E.toObject(args.at(0)), text(args.at(1), "names"), args.length > 2 ? text(args.at(2), "fixed") : ""));
  expose(b, "ignoreWrites", 2, (self, args) => {
    const o = E.toObject(args.at(0)), slot = o.shape.find(E.toKey(args.at(1)));
    return void o.setSlot(slot, new E.Deaf((o.slot(slot) as E.Accessor).getter, undefined));
  });
  expose(b, "replaceInTable", 3, (self, args) => {
    const table = args.at(0);
    const key = E.toKey(args.at(1));
    if (table instanceof StaticTable && table.hasOwn(key)) table.replace(key, args.at(2));
    return undefined;
  });
  expose(b, "newConstants", 2, (self, args) => {
    const words = text(args.at(0), "names and numbers").split(" ");
    const given = args.at(1);
    const proto = given instanceof JSObject ? given : null;
    const all = new E.PlainObject(E.rootShape(proto).asDict(proto), 8);
    for (let i = 1; i < words.length; i += 2) all.create(E.keyOfString(words[i - 1]), Number(words[i]));
    return all;
  });
  expose(b, "isUnfinished", 1, (self, args) => {
    const o = args.at(0);
    return o instanceof StaticTable && o.left > 0;
  });
}
