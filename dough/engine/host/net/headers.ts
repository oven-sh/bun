"use dough";
import { lowered } from "../../../bun/net/ascii.ts";
import { CONTENT_ENCODING, CONTENT_LENGTH, Field, Fields, FieldValue, Name, SET_COOKIE } from "../../../bun/http/fields.ts";
import { deepEquals, Mode, symComparesAs } from "../../../bun/equal/deep-equals.ts";
import { symLength } from "../../../bun/test/matchers-collections.ts";
import { expectText, isListFull, outOfMemory } from "../limits.ts";
import * as E from "../../index.ts";
import { Args, Gives, JSObject, Loose, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { throwCoded } from "../../web/dom-exception.ts";
import { Json, symPrintAs } from "../printable.ts";
import { expose, invalidArgument, strings } from "../system.ts";
import { iteratorMethodOf, listsOfTexts } from "../web/interface.ts";
import { refuse } from "./shared.ts";
import { eachGlobal, former } from "../renewal.ts";

let headersShape = E.NO_SHAPE;
let iteratorShape = E.NO_SHAPE;
let usualIterator: JS = undefined;
eachGlobal<E.Shape>(it => former(headersShape, (headersShape = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(iteratorShape, (iteratorShape = it)), () => E.NO_SHAPE);
eachGlobal<JS>(it => former(usualIterator, (usualIterator = it)), () => undefined);

export class HeadersObject extends Loose {
  constructor(
    readonly fields: Fields,
    shape: E.Shape = headersShape,
  ) {
    super(shape);
  }
}

function nameOf(text: string): Name {
  return Name.of(text) ?? E.throwType("Invalid header name: '" + text + "'");
}

export function fieldValue(name: string, text: string): FieldValue {
  return FieldValue.of(text) ?? E.throwType("Header '" + (Name.of(name)?.spelled ?? name) + "' has invalid value");
}

export function expectRoomFor(fields: Fields, more: int = 0): void {
  if (fields.size + more > 4294967295) E.throwRange("Headers exceed the maximum total size of 4294967295 bytes");
}

function add(to: Fields, name: string, value: string): void {
  const known = nameOf(name);
  store(to, known, fieldValue(name, value));
}

function store(to: Fields, known: Name, valid: FieldValue): void {
  if (known !== SET_COOKIE) expectText(to.lengthOf(known) + valid.text.length + 2);
  else if (isListFull(to.countOfCookies, 8)) throw outOfMemory();
  willStore(to, known);
  to.append(known, valid);
}

function willStore(to: Fields, name: Name): void {
  if (to.unpackedFrom !== 0 && (name === CONTENT_ENCODING || name === CONTENT_LENGTH)) to.unpackedFrom = 0;
}

function addPairs(to: Fields, pairs: JSObject, iterate: JSObject): void {
  for (const pair of listsOfTexts(pairs, iterate, E.toStr)) {
    if (pair.length !== 2) E.throwType("Header sub-sequence must contain exactly two items");
    add(to, pair[0], pair[1]);
  }
}

/** All are read before one is refused. */
function addProperties(to: Fields, from: JSObject): void {
  let refused: string[] | null = null;
  for (const key of from.ownKeys()) {
    if (!E.isEnumerable(from, key)) continue;
    const name = E.toStr(E.keyToValue(key)), text = E.toStr(from.getProp(key));
    if (refused !== null) continue;
    const known = Name.of(name), valid = FieldValue.of(text);
    if (known !== null && valid !== null) store(to, known, valid);
    else refused = [name, text];
  }
  if (refused !== null) add(to, refused[0], refused[1]);
}

/** A copy */
export function fieldsFrom(init: JS, name: string = "headers"): Fields {
  if (!(init instanceof JSObject)) invalidArgument(name, "an instance of Headers, Array, or Object", init);
  const iterate = iteratorMethodOf(init);
  if (init instanceof HeadersObject && iterate === usualIterator) return init.fields.clone();
  const fields = new Fields();
  if (iterate !== undefined) addPairs(fields, init, iterate);
  else addProperties(fields, init);
  return fields;
}

/** Null if there are none. */
export function someFieldsFrom(init: JS): Fields | null {
  const fields = fieldsFrom(init);
  return fields.count === 0 ? null : fields;
}

/** It sees what is changed while it is under way. */
class HeadersIterator extends Loose {
  private sorted: Field[] = [];
  private version = -1;
  private at = 0;
  private seen = 0;

  constructor(
    private readonly fields: Fields,
    private readonly gives: Gives,
  ) {
    super(iteratorShape);
  }

  /** What a script has not asked for leaves it where it stands. */
  private catchUp(): void {
    const gone = this.fields.withdrawn?.slice(this.seen) ?? [];
    this.seen += gone.length;
    if (gone.length === this.fields.version - this.version) this.at -= this.sorted.slice(0, this.at).filter(f => gone.includes(f.name)).length;
    this.sorted = this.fields.sorted();
  }

  step(): Field | null {
    if (this.version !== this.fields.version) this.catchUp();
    this.version = this.fields.version;
    if (this.at < this.sorted.length) return this.sorted[this.at++];
    this.at = 4294967296;
    return null;
  }

  next(): JS {
    const f = this.step();
    if (f === null) return E.resultObject(undefined, true);
    return E.resultObject(this.gives === Gives.Keys ? f.name.lower : this.gives === Gives.Values ? f.value.text : E.arrayOf([f.name.lower, f.value.text]), false);
  }
}

function toJSON(fields: Fields): JSObject {
  const o = E.newObject();
  for (const f of fields.those(true)) o.create(E.keyOfString(f.name.lower), f.value.text);
  if (fields.has(SET_COOKIE)) o.create("set-cookie", strings(fields.setCookies()));
  for (const f of fields.those(false)) o.create(E.keyOfString(f.name.lower), f.value.text);
  return o;
}

function forEach(self: HeadersObject, args: Args): JS {
  if (!E.isCallable(args.at(0))) refuse("Cannot call callback on a non-function");
  const it = new HeadersIterator(self.fields, Gives.Entries);
  for (let f = it.step(); f !== null; f = it.step()) E.call3(args.at(0), args.at(1), f.value.text, f.name.lower, self);
  return undefined;
}

function getAll(fields: Fields, args: Args): JS {
  if (args.length === 0) E.throwType("Missing argument");
  if (lowered(E.toStr(args.at(0))) !== "set-cookie") E.throwType('Only "set-cookie" is supported.');
  return strings(fields.setCookies());
}

export function defineHeaders(): JSObject {
  const proto = E.newProto(realm.objectProto);
  const c = E.constructor("Headers", 0, proto, (self, args, newTarget) => {
    if (newTarget === undefined) throwCoded("ERR_ILLEGAL_CONSTRUCTOR", "Use `new Headers(...)` instead of `Headers(...)`");
    const shape = E.shapeFor(newTarget, () => headersShape);
    return new HeadersObject(args.at(0) === undefined ? new Fields() : fieldsFrom(args.at(0), "init"), shape);
  });
  const act = (name: Atom, arity: u8, least: u8, body: Own<(self: HeadersObject, args: Args) => JS>): void =>
    expose(proto, name, arity, (self, args) => {
      if (!(self instanceof HeadersObject)) throwCoded("ERR_INVALID_THIS", "Can only call Headers." + name + " on instances of Headers");
      if (args.length < least) throwCoded("ERR_MISSING_ARGS", "Not enough arguments");
      return body(self, args);
    });
  act("append", 2, 2, (h, args) => void add(h.fields, E.toStr(args.at(0)), E.toStr(args.at(1))));
  act("delete", 1, 1, (h, args) => void h.fields.delete(nameOf(E.toStr(args.at(0)))));
  act("get", 1, 1, (h, args) => {
    const name = nameOf(E.toStr(args.at(0)));
    if (name === SET_COOKIE) expectText(h.fields.setCookies().reduce<int>((sum, each) => sum + each.length + 2, -2));
    return h.fields.get(name);
  });
  act("getAll", 1, 0, (h, args) => getAll(h.fields, args));
  act("has", 1, 1, (h, args) => h.fields.has(nameOf(E.toStr(args.at(0)))));
  act("set", 2, 2, (h, args) => {
    const name = E.toStr(args.at(0));
    const value = E.toStr(args.at(1));
    const known = nameOf(name), valid = FieldValue.of(value) ?? E.throwType("Header '" + name + "' has invalid value");
    willStore(h.fields, known);
    return void h.fields.set(known, valid);
  });
  act("entries", 0, 0, h => new HeadersIterator(h.fields, Gives.Entries));
  act("keys", 0, 0, h => new HeadersIterator(h.fields, Gives.Keys));
  act("values", 0, 0, h => new HeadersIterator(h.fields, Gives.Values));
  act("forEach", 1, 0, forEach);
  act("toJSON", 0, 0, h => toJSON(h.fields));
  const count = E.newNative("get count", 0, self => (self instanceof HeadersObject ? self.fields.count : undefined));
  proto.append("count", new E.Accessor(count, undefined), P.Enumerable | P.Accessor);
  act("getSetCookie", 0, 0, h => strings(h.fields.setCookies()));
  proto.append(E.symIterator, (usualIterator = proto.getProp("entries")), P.Hidden);
  E.tag(proto, "Headers");
  E.method(proto, symPrintAs, 0, self => (self instanceof HeadersObject ? Json.AfterName : undefined));
  E.method(proto, symComparesAs, 1, (self, args) =>
    args.at(0) === undefined ? undefined : deepEquals(E.arrayOf(E.iterableToList(self)), E.arrayOf(E.iterableToList(args.at(0))), Mode.Strict),
  );
  proto.append(symLength, count, P.Hidden);
  headersShape = E.rootShape(proto);
  const iterators = E.newProto(realm.iteratorProto);
  expose(iterators, "next", 0, self => (self instanceof HeadersIterator ? self.next() : E.throwType("Cannot call next() on a non-Iterator object")));
  E.tag(iterators, "Headers Iterator");
  iteratorShape = E.rootShape(iterators);
  return c;
}
