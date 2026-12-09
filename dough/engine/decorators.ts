"use dough";
import { registeredSymbol } from "./builtins/symbol.ts";
import * as E from "./index.ts";
import { Accessor, Args, isCallable, JSObject, Loose, JSSymbol, newNative, P, realm, throwType } from "./index.ts";
import type { JS, Key } from "./index.ts";

export const enum Step {
  /** superclass */
  Begin,
  /** state, index, `Part` and `Mark`, decorators, home, key, two functions if it is private */
  Element,
  /** state */
  Apply,
  /** state, index, which of the two functions */
  Result,
  /** state, class, decorators */
  Finish,
  /** state, index or `Extras`, receiver */
  Extras,
  /** state, index, receiver, value */
  Initial,
  /** pairs of what it is and a value, target, key, whether it is a field */
  OldMember,
  /** the same pairs, class */
  OldClass,
}

export const enum Part {
  Class,
  Method,
  Getter,
  Setter,
  Accessor,
  Field,
}

export const enum Mark {
  Static = 8,
  Private = 16,
}

export const enum Extras {
  Instance = -1,
  Static = -2,
  Class = -3,
}

const KINDS = ["class", "method", "getter", "setter", "accessor", "field"];

function functionOr(otherwise: JS, v: JS): JS {
  return v === undefined ? otherwise : E.callableOr("Function expected", v);
}

class Element {
  readonly initializers: JS[] = [];

  constructor(
    readonly index: int,
    readonly flags: int,
    readonly decorators: JS[],
    readonly home: JSObject,
    readonly key: Key,
    /** The class, the method or the getter */
    public first: JS,
    public setter: JS,
  ) {}

  get part(): Part {
    return (this.flags & 7) as Part;
  }

  has(mark: Mark): boolean {
    return (this.flags & mark) !== 0;
  }

  access(): JSObject {
    const key = this.key;
    const isPrivate = this.has(Mark.Private);
    const name = E.keyToValue(key);
    const cache = new E.Cache("");
    const has = newNative("", 1, (self, args) => (isPrivate ? E.slowHasPrivate(args.at(0), name) : E.rightOfIn(args.at(0)).has(key)));
    const get = newNative("", 1, (self, args) => (isPrivate ? E.slowGetPrivate(args.at(0), cache, name) : E.getV(args.at(0), key)));
    const set = newNative("", 2, (self, args) => {
      if (isPrivate) E.slowSetPrivate(args.at(0), cache, args.at(1), name);
      else E.setV(args.at(0), key, args.at(1), true);
      return undefined;
    });
    const o = E.objectWith("has", has);
    if (this.part !== Part.Setter) o.append("get", get, P.All);
    if (this.part > Part.Getter) o.append("set", set, P.All);
    return o;
  }

  /** What a decorator is given. */
  value(): JS {
    if (this.part === Part.Field) return undefined;
    if (this.part !== Part.Accessor) return this.part === Part.Setter ? this.setter : this.first;
    const o = E.objectWith("get", this.first);
    o.append("set", this.setter, P.All);
    return o;
  }

  accept(result: JS): void {
    if (result === undefined) return;
    if (this.part === Part.Field) return void this.initializers.unshift(functionOr(undefined, result));
    if (this.part === Part.Setter) return void (this.setter = functionOr(undefined, result));
    if (this.part !== Part.Accessor) return void (this.first = functionOr(undefined, result));
    if (!(result instanceof JSObject) || (result.flags & E.O.Callable) !== 0) throwType("Object expected");
    this.first = functionOr(this.first, result.getProp("get"));
    this.setter = functionOr(this.setter, result.getProp("set"));
    const init = functionOr(undefined, result.getProp("init"));
    if (init !== undefined) this.initializers.unshift(init);
  }

  isProperty(): boolean {
    return this.part !== Part.Class && this.part !== Part.Field && !this.has(Mark.Private);
  }

  read(): void {
    const found = this.home.hasOwn(this.key) ? (this.home.getOwn(this.key).value as JS) : undefined;
    this.first = found instanceof Accessor ? found.getter : found;
    this.setter = found instanceof Accessor ? found.setter : undefined;
  }

  write(): void {
    const key = E.keyToValue(this.key);
    if (this.part !== Part.Setter) E.defineMethod(this.home, key, this.first, this.part === Part.Method ? 0 : 1);
    if (this.part >= Part.Setter) E.defineMethod(this.home, key, this.setter, 2);
  }
}

function metadataKey(): Key {
  const known = realm.intrinsic("Symbol").getProp("metadata");
  return known instanceof JSSymbol ? known : registeredSymbol("Symbol.metadata");
}

class Decoration {
  private readonly metadata: JSObject;
  readonly elements = new Map<int, Element>();
  private readonly extras = new Map<int, JS[]>();

  constructor(parent: JS) {
    const above = parent instanceof JSObject ? parent.getProp(metadataKey()) : null;
    this.metadata = new Loose(E.rootShape(above instanceof JSObject ? above : null));
  }

  private addExtra(e: Element, f: JS): void {
    const at = e.part === Part.Class || e.part >= Part.Accessor ? e.index : e.has(Mark.Static) ? Extras.Static : Extras.Instance;
    const known = this.extras.get(at);
    if (known === undefined) this.extras.set(at, [f]);
    else known.push(f);
  }

  private call(decorator: JS, e: Element): void {
    let isOver = false;
    const addInitializer = newNative("", 1, (self, args) => {
      if (isOver) throwType("Already initialized");
      this.addExtra(e, E.callableOr("Function expected", args.at(0)));
      return undefined;
    });
    const key = e.key;
    const context = E.objectWith("kind", KINDS[e.part]);
    context.append("name", key instanceof JSSymbol && key.isPrivate ? key.description : E.keyToValue(key), P.All);
    context.append("metadata", this.metadata, P.All);
    context.append("addInitializer", addInitializer, P.All);
    if (e.part !== Part.Class) {
      context.append("static", e.has(Mark.Static), P.All);
      context.append("private", e.has(Mark.Private), P.All);
      context.append("access", e.access(), P.All);
    }
    try {
      e.accept(E.call2(decorator, undefined, e.value(), context));
    } finally {
      isOver = true;
    }
  }

  private decorate(e: Element): void {
    if (e.isProperty()) e.read();
    for (let i = e.decorators.length - 1; i >= 0; i--) this.call(e.decorators[i], e);
    if (e.isProperty()) e.write();
  }

  apply(): void {
    const turnOf = (e: Element): int => (e.part === Part.Field ? 2 : 0) + (e.has(Mark.Static) ? 0 : 1);
    for (let turn = 0; turn < 4; turn++) for (const e of [...this.elements.values()]) if (turnOf(e) === turn) this.decorate(e);
  }

  finish(c: E.Closure, decorators: Own<JS[]>): JS {
    const e = new Element(Extras.Class, Part.Class, decorators, c, E.keyOfString(c.name), c, undefined);
    this.decorate(e);
    (e.first as JSObject).defineOrThrow(metadataKey(), E.dataDesc(this.metadata, P.All));
    return e.first;
  }

  runExtras(at: int, receiver: JS): void {
    const all = this.extras.get(at);
    if (all !== undefined) for (const f of all.slice()) E.call0(f, receiver);
  }

  initial(at: int, receiver: JS, value: JS): JS {
    let v = value;
    for (const f of this.elements.get(at)!.initializers.slice()) v = E.call1(f, receiver, v);
    return v;
  }
}

// ── as TypeScript had them before ──

function ofReflect(name: Atom): JS {
  const reflect = realm.global.getProp("Reflect");
  const f = reflect instanceof JSObject ? reflect.getProp(name) : undefined;
  return isCallable(f) ? f : undefined;
}

/** What a pair starts with is -1 for a decorator, the number of a parameter, or the key of metadata. */
function oldDecorators(pairs: JS[]): JS[] {
  const all: JS[] = [];
  for (let i = 0; i < pairs.length; i += 2) {
    const what = pairs[i];
    const value = pairs[i + 1];
    const describe = typeof what === "string" ? ofReflect("metadata") : undefined;
    if (what === -1) all.push(value);
    else if (typeof what !== "string") all.push(newNative("", 2, (self, args) => E.call3(value, undefined, args.at(0), args.at(1), what)));
    else all.push(describe === undefined ? undefined : E.call2(describe, realm.global.getProp("Reflect"), what, value));
  }
  return all;
}

/** `rest` is empty for a class, or else the key and the descriptor. */
function decorateOld(pairs: JS[], target: JS, rest: JS[]): JS {
  const all = oldDecorators(pairs);
  const isClass = rest.length === 0;
  const decorate = ofReflect("decorate");
  let result = isClass ? target : rest[1];
  if (decorate !== undefined)
    return E.call4(
      decorate,
      realm.global.getProp("Reflect"),
      E.arrayOf(all),
      target,
      isClass ? undefined : rest[0],
      isClass ? undefined : result,
    );
  for (let i = all.length - 1; i >= 0; i--) {
    if (!E.toBoolean(all[i])) continue;
    const given = isClass ? E.call1(all[i], undefined, result) : E.call3(all[i], undefined, target, rest[0], result);
    if (E.toBoolean(given)) result = given;
  }
  return result;
}

function decorateOldMember(pairs: JS[], target: JSObject, key: JS, isField: boolean): void {
  const p = target.getOwn(E.toKey(key));
  const result = decorateOld(pairs, target, [key, isField || !target.hasOwn(E.toKey(key)) ? undefined : E.fromDescriptor(E.descOf(p))]);
  if (E.toBoolean(result)) target.defineOrThrow(E.toKey(key), E.toDescriptor(result));
}

export function decorate(step: Step, args: Args): JS {
  if (step === Step.Begin) return new Decoration(args.at(0));
  if (step === Step.OldClass) return decorateOld(E.listOf(args.at(0)), args.at(1), []);
  if (step === Step.OldMember) return void decorateOldMember(E.listOf(args.at(0)), E.toObject(args.at(1)), args.at(2), args.at(3) === true);
  const state = args.at(0) as Decoration;
  if (step === Step.Apply) return void state.apply();
  if (step === Step.Finish) return state.finish(args.at(1) as E.Closure, E.listOf(args.at(2)));
  const at = args.at(1) as int;
  if (step === Step.Extras) return void state.runExtras(at, args.at(2));
  if (step === Step.Initial) return state.initial(at, args.at(2), args.at(3));
  if (step === Step.Result) return args.at(2) === 0 ? state.elements.get(at)!.first : state.elements.get(at)!.setter;
  const key = args.at(5);
  const made = new Element(at, args.at(2) as int, E.listOf(args.at(3)), args.at(4) as JSObject, E.toKey(key), args.at(6), args.at(7));
  return void state.elements.set(at, made);
}
