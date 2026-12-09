"use dough";
// For js/bindings.js: the usual way through a call, without script. `slow` does the same, and has the words for what is wrong.
import { EMPTY, extend, lastingOf, Narrow, unitsOf } from "dough";
import { ProxyObject } from "../../engine/builtins/proxy.ts";
import { builtin } from "../../engine/host/builtins.ts";
import { webPrototypes } from "../../engine/host/inspect-names.ts";
import { symPrintAs } from "../../engine/host/printable.ts";
import { eachGlobal, former } from "../../engine/host/renewal.ts";
import { expose } from "../../engine/host/system.ts";
import * as E from "../../engine/index.ts";
import { P } from "../../engine/index.ts";
import type { JS, JSObject } from "../../engine/index.ts";
import { madeCall } from "../src/all.ts";
import {
  begin,
  classOf,
  direct,
  exportOf,
  fillSlot,
  first,
  fromScript,
  hasException,
  Items,
  onStack,
  Pair,
  partOfBindings,
  shapesOfClasses,
  roomFor,
  slotOf,
  takeException,
  value,
} from "./script.ts";
import type { Any } from "./script.ts";
import { withRoom } from "../sys/depth.ts";

function called(number: usize, given: Lasting<Any[]>): JS {
  if (first.call !== null) begin();
  const result = madeCall(true, number, given);
  if (hasException()) throw value(takeException());
  return value(result);
}

function calledInOneGo(room: u32, number: usize, given: Lasting<Any[]>): JS {
  "use noinline";
  const copy: Lasting<Any[]> = given.slice();
  return withRoom<JS>(room, () => called(number, copy));
}

const NONE = -1;

/** What needs no converter. Above them are the numbers of the alternatives for a text, a number, a boolean, a function and `undefined`. */
const enum Short {
  Absent = 1,
  Text = 2,
  NarrowText = 4,
  InUnion = 8,
  Truth = 16,
  Number = 32,
  /** What it makes of `undefined` is always the same. */
  Default = 64,
  Callable = 128,
  /** `undefined` is 0. */
  Nothing = 256,
  /** The value itself goes along. */
  Passes = 512,
  Shift = 10,
}

const ask = (name: Atom, a: JS, b: JS): JS => E.call2(E.getV(builtin("internal/bindings"), name), undefined, a, b);

class Step {
  private usual: Lasting<Any[]> | null = null;

  /** Without a converter, that for the argument `at` of what is at `address` is asked for. */
  constructor(
    readonly at: u8,
    readonly keys: Lasting<E.Key[]>,
    private readonly short: u32,
    private convert: JS,
    private source: JS,
    private readonly address: string,
  ) {}

  /** Which of the numbers of alternatives applies, if it is taken as it is */
  private placeOf(v: JS): Int<-1, 4> {
    if (typeof v === "string") return (this.short & Short.Text) !== 0 || ((this.short & Short.NarrowText) !== 0 && unitsOf(v) instanceof Narrow) ? 0 : -1;
    if (typeof v === "number") return (this.short & Short.Number) !== 0 ? 1 : -1;
    if (typeof v === "boolean") return (this.short & Short.Truth) !== 0 ? 2 : -1;
    if (v === undefined) return (this.short & Short.Nothing) !== 0 ? 4 : -1;
    return (this.short & Short.Callable) !== 0 && E.isCallable(v) ? 3 : -1;
  }

  private converted(v: JS): Any {
    if (this.convert === undefined) [this.convert, this.source] = E.listFrom(ask("converterAt", this.address, this.at));
    return fromScript(E.call2(this.convert, undefined, v, this.source));
  }

  take(v: JS): Any {
    if (v === undefined && (this.short & Short.Absent) !== 0) return EMPTY;
    if (v === undefined && (this.short & Short.Default) !== 0) return (this.usual ??= [this.converted(v)])[0];
    const place = this.placeOf(v);
    return place < 0 ? this.converted(v) : v === undefined ? (this.usual ??= [this.asItIs(v, place)])[0] : this.asItIs(v, place);
  }

  private asItIs(v: JS, place: int): Any {
    const plain = v ?? 0, it = (this.short & Short.InUnion) !== 0 ? new Pair((this.short >>> (Short.Shift + 4 * place)) & 15, plain) : plain;
    return (this.short & Short.Passes) !== 0 ? new Pair(it, v) : it;
  }
}

/** Of rows `[names, bits of Short, converter, source]` */
function stepsIn(rows: JS): Lasting<Step[]> {
  return E.listFrom(rows).map(row => new Step(0, E.listFrom(E.getV(row, 0)).map<E.Key>(E.toKey), E.toUint32(E.getV(row, 1)), E.getV(row, 2), E.getV(row, 3), ""));
}

/** What `root` has does not count. */
function member(object: JSObject, key: E.Key, root: JSObject | null): JS {
  if (root === null) return object.getProp(key);
  for (let it: JSObject | null = object; it !== null && it !== root; it = it.getProto())
    if (it.hasOwn(key) || it instanceof ProxyObject) return object.getProp(key);
  return undefined;
}

const enum How {
  Call,
  Getter,
  Slot,
  Through,
  Slow,
}

const enum Also {
  Constructs = 1,
  /** The receiver is a function that is bound to the instance. */
  OfBound = 2,
  Rest = 4,
  Callee = 8,
}

/** How a function is called. It holds for all global objects. */
class Way {
  /** By which the script finds the slow way */
  readonly address: string;
  readonly how: How;
  readonly name: string;
  readonly length: u8;
  readonly also: u8;
  readonly number: u32;
  /** The class of the receiver. Below `NONE`, any receiver is passed on. */
  readonly kind: i32;
  /** Of arguments, or the slot */
  readonly count: u8;
  readonly required: u8;
  /** The place of an argument, then the bits of `Short` */
  readonly shorts: Lasting<u32[]>;

  constructor(row: JS) {
    const number = (i: u8): u32 => E.toUint32(E.getV(row, i)), shorts = E.getV(row, 9);
    this.address = E.toStr(E.getV(row, 0));
    this.how = Math.min(number(1), How.Slow) as How;
    this.name = E.toStr(E.getV(row, 2));
    this.length = number(3) & 255;
    this.also = number(4) & 255;
    this.number = number(5);
    this.kind = number(6) | 0;
    this.count = number(7) & 255;
    this.required = number(8) & 255;
    this.shorts = shorts === undefined ? [] : E.listFrom(shorts).map<u32>(E.toUint32);
  }
}

class Bound {
  it: JS = undefined;
  private made: JS = undefined;
  private steps: Lasting<Step[]> | null = null;

  constructor(private readonly way: Way) {}

  slowly(self: JS, args: E.Args, newTarget: JSObject | undefined): JS {
    const slow = (this.made ??= ask("slowAt", this.way.address, this.it));
    return newTarget === undefined ? E.callWithCopy(slow, self, args) : E.constructWith(E.toObject(slow), args.toArray(), newTarget);
  }

  private receiver(self: JS): JS {
    return (this.way.also & Also.OfBound) === 0 ? self : self instanceof E.BoundFunction ? self.self : undefined;
  }

  private newSteps(): Lasting<Step[]> {
    const { shorts, address } = this.way, all: Step[] = [];
    for (let i = 0; i < shorts.length; i += 2) all.push(new Step(shorts[i] & 255, [], shorts[i + 1], undefined, undefined, address));
    return all.map(it => it);
  }

  call(self: JS, args: E.Args, newTarget: JSObject | undefined): JS {
    const { kind, count, also, number } = this.way, to = this.receiver(self);
    if (newTarget !== undefined || (kind > NONE && classOf(to) !== kind) || args.length < this.way.required) return this.slowly(self, args, newTarget);
    const ahead = (kind === NONE ? 0 : 1) + ((also & Also.Callee) === 0 ? 0 : 1);
    const few: Lasting<Any[]> = [undefined, undefined, undefined, undefined];
    const given = ahead + count <= few.length ? few : lastingOf<Any>(ahead + count, undefined);
    for (let i = 0; i < count && i < args.length; i++) given[ahead + i] = args.at(i);
    if (kind !== NONE) given[0] = to;
    if ((also & Also.Callee) !== 0) given[ahead - 1] = this.it;
    const all = (this.steps ??= this.newSteps());
    for (let i = 0; i < all.length; i++) given[ahead + all[i].at] = all[i].take(value(given[ahead + all[i].at]));
    if ((also & Also.Rest) !== 0) given[ahead + count - 1] = onStack(args.from((count - 1) >>> 0));
    const room = roomFor(given);
    return room === 0 ? called(number, given) : calledInOneGo(room, number, given);
  }

  get(self: JS, args: E.Args): JS {
    if (this.way.kind < NONE) return called(this.way.number, [self, EMPTY]);
    const to = this.receiver(self);
    return classOf(to) === this.way.kind ? called(this.way.number, [to]) : this.slowly(self, args, undefined);
  }

  slot(self: JS, args: E.Args): JS {
    const to = this.receiver(self);
    if (classOf(to) !== this.way.kind) return this.slowly(self, args, undefined);
    const known = slotOf(to, this.way.count);
    if (known !== EMPTY || this.way.number === 0xffffffff) return value(known);
    const it = called(this.way.number, [to]);
    fillSlot(to, this.way.count, it);
    return it;
  }

  through(self: JS, args: E.Args): JS {
    return classOf(self) === this.way.kind ? called(this.way.number, [self, this.it, onStack(args)]) : this.slowly(self, args, undefined);
  }
}

function bodyOf(it: Bound, how: How): Own<E.Native> {
  switch (how) {
    case How.Call:
      return (self, args, newTarget) => it.call(self, args, newTarget);
    case How.Getter:
      return (self, args) => it.get(self, args);
    case How.Slot:
      return (self, args) => it.slot(self, args);
    case How.Through:
      return (self, args) => it.through(self, args);
    case How.Slow:
      return (self, args, newTarget) => it.slowly(self, args, newTarget);
  }
}

function functionFor(way: Way, name: string = way.name, length: u8 = way.length): JSObject {
  const it = new Bound(way), made = E.newNative(name, length, bodyOf(it, way.how));
  if ((way.also & Also.Constructs) !== 0) made.flags |= E.O.Constructor;
  return (it.it = made);
}

const wayIn = (row: JS): Way | null => (row instanceof E.JSArray ? new Way(row) : null);

class Member {
  readonly key: E.Key;
  readonly flags: u8;
  readonly value: Way | null;
  readonly get: Way | null;
  readonly set: Way | null;
  /** Of a value that the script comes up with */
  readonly address: JS;

  constructor(row: JS) {
    const [isWritable, isEnumerable, isConfigurable] = E.listFrom(E.getV(row, 1));
    this.key = E.toKey(E.getV(row, 0));
    this.flags = (isWritable === true ? P.Writable : 0) | (isEnumerable === true ? P.Enumerable : 0) | (isConfigurable === true ? P.Configurable : 0);
    this.value = wayIn(E.getV(row, 2));
    this.get = wayIn(E.getV(row, 3));
    this.set = wayIn(E.getV(row, 4));
    this.address = this.value === null ? E.getV(row, 2) : undefined;
  }

  putOn(to: JSObject): void {
    if (this.get === null) return to.append(this.key, this.value === null ? ask("slowAt", this.address, undefined) : functionFor(this.value), this.flags);
    to.append(this.key, new E.Accessor(functionFor(this.get), this.set === null ? undefined : functionFor(this.set)), this.flags | P.Accessor);
  }
}

class Recipe {
  readonly base: i32;
  readonly above: string;
  readonly isExposed: boolean;
  readonly construct: Way;
  readonly prototype: Lasting<Member[]>;
  readonly statics: Lasting<Member[]>;
  readonly isWebIDL: boolean;

  constructor(row: JS) {
    this.base = E.toInt32(E.getV(row, 0));
    this.above = E.toStr(E.getV(row, 1));
    this.isExposed = E.getV(row, 2) === true;
    this.construct = new Way(E.getV(row, 3));
    this.prototype = E.listFrom(E.getV(row, 4)).map(it => new Member(it));
    this.statics = E.listFrom(E.getV(row, 5)).map(it => new Member(it));
    this.isWebIDL = E.getV(row, 6) === true;
  }
}

const recipes = new Map<u32, Recipe>(), ways = new Map<string, Way>();
let classes: Gc<Map<u32, JSObject>> = new Map<u32, JSObject>();
eachGlobal<Gc<Map<u32, JSObject>>>(it => former(classes, (classes = it)), () => new Map<u32, JSObject>());

export function classAt(number: u32): JSObject {
  const known = classes.get(number);
  if (known !== undefined) return known;
  if (!recipes.has(number)) recipes.set(number, new Recipe(ask("recipeOf", number, undefined)));
  const recipe = recipes.get(number)!, base = recipe.base < 0 ? null : classAt(recipe.base >>> 0), made = functionFor(recipe.construct);
  const prototype = new E.Loose(E.rootShape(base === null ? E.realm.intrinsic(recipe.above + ".prototype") : E.toObject(base.getProp("prototype"))));
  if (E.realm.isFurther) prototype.makeRoomFor(recipe.prototype.length + 4);
  if (base !== null) made.setProto(base);
  classes.set(number, made);
  extend(shapesOfClasses, number + 1, E.NO_SHAPE);
  shapesOfClasses[number] = E.rootShape(prototype);
  webPrototypes.add(prototype);
  made.getOwn("name");
  for (const it of recipe.statics) it.putOn(made);
  made.append("prototype", prototype, 0);
  if (recipe.isWebIDL) prototype.append("constructor", made, P.Hidden);
  for (const it of recipe.prototype) if (it.key !== symPrintAs) it.putOn(prototype);
  if (recipe.isExposed && !recipe.isWebIDL) prototype.append("constructor", made, P.Hidden);
  if (recipe.above === "Error") prototype.append("name", recipe.construct.name, P.Enumerable | P.Configurable);
  prototype.append(E.symToStringTag, recipe.construct.name, P.Configurable);
  for (const it of recipe.prototype) if (it.key === symPrintAs) it.putOn(prototype);
  return made;
}

function wayTo(key: string): Way {
  if (!ways.has(key)) ways.set(key, new Way(ask("wayTo", key, undefined)));
  return ways.get(key)!;
}

/** What `file.bind.ts` exports as `name` has the key `file.name`. */
export const anotherFunction = (key: string, name: string, length: u8): JSObject => functionFor(wayTo(key), name, length);

export function withQuickWays(exports: JSObject): JSObject {
  expose(exports, "described", 1, (self, args) => partOfBindings(E.toStr(args.at(0))));
  expose(exports, "classAt", 1, (self, args) => classAt(E.toUint32(args.at(0))));
  expose(exports, "functionFor", 1, (self, args) => functionFor(wayTo(E.toStr(args.at(0)))));
  expose(exports, "wrapperFor", 2, (self, args) => anotherFunction(E.toStr(args.at(0)), E.toStr(args.at(1)), 0));
  expose(exports, "bound", 1, (self, args) => {
    const number = E.toUint32(args.at(0));
    return value(exportOf(given => madeCall(true, number, given)));
  });
  expose(exports, "quickMembers", 2, (self, args) => {
    const steps = stepsIn(args.at(0));
    const root = args.at(1) === true ? null : E.realm.objectProto;
    return E.newNative("", 1, (self, given) => {
      const object = E.toObject(given.at(0));
      const values = lastingOf<Any>(steps.length, undefined);
      for (let i = 0; i < steps.length; i++) {
        const { keys } = steps[i];
        let v: JS = undefined;
        for (let k = 0; v === undefined && k < keys.length; k++) v = member(object, keys[k], root);
        values[i] = steps[i].take(v);
      }
      return new Items(values);
    });
  });
  return exports;
}

direct.set("prototypeAt", given => classAt(E.toUint32(value(given[0]))).getProp("prototype"));
