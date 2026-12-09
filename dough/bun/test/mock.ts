"use dough";
"use on demand";
// `mock()`. From jsc/bindings/JSMockFunction.cpp
import { EMPTY, fixed, weak } from "dough";
import { registeredSymbol } from "../../engine/builtins/symbol.ts";
import { ContextGlobal } from "../../engine/host/contexts.ts";
import { errorWithCode, specificType } from "../../engine/host/system.ts";
import { withGlobal } from "../../engine/host/renewal.ts";
import * as E from "../../engine/index.ts";
import { Accessor, Args, JSArray, JSObject, JSPromise, O, P, PlainObject, Prop, realm, State } from "../../engine/index.ts";
import type { JS, Key } from "../../engine/index.ts";
import { eachDespiteErrors, eachIndex, putDirect, putOwn } from "./direct.ts";
import { runner } from "./runner.ts";

export const enum Does {
  Call,
  Return,
  ReturnThis,
  Reject,
  Throw,
  Nothing,
}

function rejected(reason: JS): JS {
  const promise = E.newPromise();
  promise.reject(reason);
  return promise;
}

export function boundTo(self: JS, body: Own<E.Native>, name: string = ""): E.BoundFunction {
  return new E.BoundFunction(realm.functionShape, E.newNative("", 0, body), self, fixed<JS>(0, undefined), 0, name);
}

class Behavior {
  next: Behavior | null = null;
  private asFunction: JSObject | null = null;

  constructor(
    public does: Does,
    public value: JS,
    readonly isOnce: boolean,
  ) {}

  become(does: Does, value: JS): void {
    this.does = does;
    this.value = value;
    this.asFunction = null;
  }

  get called(): JS {
    return this.does === Does.Call ? this.value : undefined;
  }

  get runsScriptOrThrows(): boolean {
    return this.does === Does.Call || this.does === Does.Throw;
  }

  run(self: JS, args: Args): JS {
    if (this.does === Does.Throw) throw this.value;
    if (this.does !== Does.Call) return this.does === Does.ReturnThis ? self : this.does === Does.Reject ? rejected(this.value) : this.value;
    if (!E.isCallable(this.value)) E.throwType("Expected mock implementation to be callable");
    return E.callWithCopy(this.value, self, args);
  }

  private newFunction(): JSObject {
    if (this.does === Does.ReturnThis) return E.newNative("", 0, self => self);
    if (this.does === Does.Return) return boundTo(this.value, self => self);
    if (this.does === Does.Reject) return boundTo(this.value, self => rejected(self));
    return boundTo(this.value, self => {
      throw self;
    });
  }

  toFunction(): JS {
    return this.does === Does.Call || this.does === Does.Nothing ? this.value : (this.asFunction ??= this.newFunction());
  }
}

function newResult(type: string, value: JS): JSObject {
  const result = new PlainObject(shapes().result, 2);
  result.slots[0] = type;
  result.slots[1] = value;
  return result;
}

function complete(result: JSObject, type: string, value: JS): JS {
  if (result.shape !== shapes().result) return putDirect(result, "type", type, P.All), putDirect(result, "value", value, P.All), value;
  result.overwrite(0, type);
  result.overwrite(1, value);
  return value;
}

function settledResult(result: JS): JS {
  const type = result instanceof JSObject ? result.getProp("type") : undefined;
  const value = result instanceof JSObject ? result.getProp("value") : undefined;
  if (type === "throw") return newResult("rejected", value);
  if (type !== "return" || (value instanceof JSPromise && value.state === State.Pending)) return newResult("incomplete", undefined);
  if (!(value instanceof JSPromise)) return newResult("fulfilled", value);
  return newResult(value.state === State.Fulfilled ? "fulfilled" : "rejected", value.value);
}

function newStateShape(): E.Shape {
  const proto = E.newProto(realm.objectProto);
  const add = (name: Atom, body: Own<(state: JSObject) => JS>): void => {
    const getter = E.newNative(name, 0, self => (self instanceof JSObject ? body(self) : undefined));
    proto.append(name, new Accessor(getter, undefined), P.Accessor | P.Enumerable);
  };
  add("lastCall", state => {
    const calls = state.getProp("calls");
    return calls instanceof JSArray && calls.length > 0 ? E.getIndex(calls, calls.length - 1) : undefined;
  });
  add("settledResults", state => {
    const results = state.getProp("results");
    if (!(results instanceof JSArray)) return undefined;
    const settled = E.arrayOf([]);
    const length = results.length;
    eachIndex(results, length, i => E.createIndex(settled, i, settledResult(E.getIndex(results, i))));
    E.setLength(settled, length);
    return settled;
  });
  return E.rootShape(proto);
}

class Shapes {
  readonly mock: E.Shape = E.rootShape(newMockPrototype()).special();
  readonly state: E.Shape = newStateShape();
  readonly result: E.Shape = realm.objectShape.with("type", P.All).with("value", P.All);
}
let made: Shapes | null = null;

function shapes(): Shapes {
  return (made ??= new Shapes());
}

export function isStateOfMock(o: JSObject): boolean {
  return made !== null && o.shape.proto === made.state.proto;
}

const enum Part {
  Calls,
  Contexts,
  /** It would repeat the contexts, so it is made when `new` or a script needs it. */
  Instances,
  Results,
  Order,
}
const PARTS: Atom[] = ["calls", "contexts", "instances", "results", "invocationCallOrder"];

function push(a: JSArray, value: JS): void {
  if (!a.sparse && E.haveNothingAbove()) return E.checkRoom(a.elems.length + 1), void a.elems.push(value);
  const length = a.length;
  E.setIndex(a, length, value);
  E.setLength(a, length + 1);
}

class Record {
  private readonly parts: Fixed<JSArray | null> = fixed<JSArray | null>(5, null);

  has(part: Part): boolean {
    return this.parts[part] !== null;
  }

  private copyOfContexts(): JSArray {
    const contexts = this.parts[Part.Contexts];
    const values: JS[] = [];
    for (let i = 0; contexts !== null && i < contexts.length; i++) {
      const { value, flags } = contexts.getOwn(E.keyOfInt(i));
      values.push((flags & P.Accessor) === 0 ? E.orUndefined(value) : undefined);
    }
    return E.arrayOf(values);
  }

  ensure(part: Part): JSArray {
    return (this.parts[part] ??= part === Part.Instances ? this.copyOfContexts() : E.newArray([]));
  }

  clear(): void {
    this.parts.fill(null);
  }

  showIn(state: JSObject): JSObject {
    for (let part = 0; part < PARTS.length; part++) putDirect(state, PARTS[part], this.ensure(part as Part), P.Enumerable);
    return state;
  }

  get calls(): JSArray {
    return this.parts[Part.Calls] ?? E.newArray([]);
  }

  get results(): JSArray {
    return this.parts[Part.Results] ?? E.newArray([]);
  }

  get order(): JSArray {
    return this.parts[Part.Order] ?? E.newArray([]);
  }
}

/** Where `new` has noted `this` before there was one */
class Vacancy implements Value {
  constructor(
    readonly list: JSArray,
    readonly index: int,
  ) {}
}

const enum List {
  Called = 1,
  Configured = 2,
  Spies = 4,
}

class WeakList {
  private all: Weak<Mock> = weak<Mock>(16);
  private count = 0;

  get isEmpty(): boolean {
    return this.count === 0;
  }

  add(m: Mock): void {
    if (this.count === this.all.length) {
      const left = this.take();
      this.all = weak<Mock>(Math.max(16, left.length * 2));
      for (const each of left) this.all[this.count++] = each;
    }
    this.all[this.count++] = m;
  }

  take(): Mock[] {
    const left: Mock[] = [];
    for (let i = 0; i < this.count; i++) {
      const m = this.all[i];
      if (m != null) left.push(m);
    }
    this.count = 0;
    return left;
  }
}
const called = new WeakList();
const configured = new WeakList();
const spies = new WeakList();

export const enum Spying {
  Plain = 0,
  OnExport = 1,
  /** It is the getter or the setter, or what the getter gives. */
  OnAccessor = 2,
  OnOpaque = 4,
}

let lastCall = 0;
let preloadMayBeRunning = true;
withGlobal(() => {
  for (const list of [called, configured, spies]) list.take();
  made = null;
  lastCall = 0;
  preloadMayBeRunning = true;
});

export function willRunTest(): void {
  preloadMayBeRunning = false;
}

/** As opposed to a built-in constructor */
export function isOrdinaryFunction(f: JS): f is E.JSFunction {
  return f instanceof E.Closure || f instanceof E.BoundFunction || (f instanceof E.Builtin && (f.flags & O.Constructor) === 0);
}

export class Mock extends E.Builtin {
  readonly record = new Record();
  private state: JSObject | null = null;
  /** What the next call does */
  next: Behavior | null = null;
  /** What is done when there is nothing to do once */
  always: Behavior | null = null;
  private lastOnce: Behavior | null = null;
  givenName: string | null = null;
  name = "mockedFunction";
  isJest = false;
  isAutomock = false;
  isSpy = false;
  readonly isOfPreload: boolean = preloadMayBeRunning && runner.isInPreload();
  /** Of the method of an instance of a class that was mocked automatically: the mock of that method in the prototype */
  ofPrototype: Mock | null = null;
  /** What Vitest goes back to */
  private initial: JS = undefined;
  private target: Weak<JSObject> | null = null;
  private key: Key = 0;
  private original: Prop = E.missing();
  private spying: u8 = Spying.Plain;
  private ownPrototype: JSObject | null = null;
  private above: JSObject | null = null;
  /** Until the properties are made */
  private isNamed = false;
  private arity: JS = undefined;
  private lists: u8 = 0;
  /** It stays in a list that it has left. */
  private listed: u8 = 0;

  constructor(readonly isVitest: boolean) {
    super(shapes().mock, realm);
    this.flags |= O.Constructor;
  }

  ownName(): string {
    return this.name;
  }

  frame(): E.Closure {
    return E.nativeFrame(this.name, "unknown");
  }

  private get isLazy(): boolean {
    return (this.flags & O.Lazy) !== 0;
  }

  addOwnProperties(): void {
    const proto = new PlainObject(this.realm.objectShape, 2);
    proto.append("constructor", this, P.Hidden);
    this.ownPrototype = proto;
    this.above = this.realm.objectProto;
    this.append("prototype", proto, P.Writable);
    if (this.arity !== undefined) this.append("length", this.arity, P.Configurable);
    if (this.isNamed) this.append("name", this.name, P.Configurable);
    this.updatePrototype();
  }

  enter(list: List): void {
    this.lists |= list;
    if ((this.listed & list) !== 0) return;
    this.listed |= list;
    (list === List.Called ? called : list === List.Configured ? configured : spies).add(this);
  }

  private leave(list: List): void {
    this.lists &= ~list;
  }

  /** All leave, and `visit` has to enter those that stay. */
  static eachIn(from: WeakList, list: List, visit: (m: Mock) => void): void {
    const all = from.take();
    for (const m of all) m.listed &= ~list;
    eachDespiteErrors(all, m => {
      if ((m.lists & list) === 0) return;
      m.leave(list);
      visit(m);
    });
  }

  rename(name: string): void {
    this.name = name;
    this.isNamed = true;
    if (!this.isLazy) putDirect(this, "name", name, P.Configurable);
  }

  copyLength(f: JSObject): void {
    const length = isOrdinaryFunction(f) ? f.getProp("length") : undefined;
    if (typeof length !== "number") return;
    this.arity = length;
    if (!this.isLazy) putDirect(this, "length", length, P.Configurable);
  }

  copyNameAndLength(f: JSObject): void {
    if (f instanceof Mock) return this.rename(E.toStr(f.getProp("name")));
    if (!isOrdinaryFunction(f)) return this.rename(f instanceof E.NativeFunction ? f.name : "mockConstructor");
    const declared = f instanceof E.Closure || f instanceof E.NativeFunction ? f.name : f instanceof E.BoundFunction ? f.targetName : "";
    const name = declared !== "" ? declared : f.getProp("name");
    this.copyLength(f);
    this.rename(typeof name === "string" ? name : "");
  }

  private copyStatics(f: JSObject): void {
    const seen = new Set<Key>(["length", "name", "prototype", registeredSymbol("nodejs.util.promisify.custom")]);
    for (let o: JSObject | null = f; o !== null && o !== realm.functionProto && o !== realm.objectProto; o = o.getProto()) {
      if (o instanceof E.JSFunction && (o.flags & O.Lazy) !== 0 && o.shape.count === 0) continue;
      for (const key of o.ownKeys()) {
        if (seen.has(key)) continue;
        seen.add(key);
        const p = this.has(key) ? E.missing() : o.getOwn(key);
        if (p.value !== EMPTY) putOwn(this, key, p, false);
      }
    }
  }

  /** With the name of `f`, if it is given none */
  wrap(f: JSObject, name: string | null = null): void {
    if (name === null) this.copyNameAndLength(f);
    else this.copyLength(f), this.rename(name);
    this.copyStatics(f);
    if (this.isVitest) this.startWith(f);
    else this.configure(Does.Call, f);
  }

  /** Scripts can write to the arrays. */
  recordAsObject(): JSObject {
    this.enter(List.Called);
    return (this.state ??= this.record.showIn(new PlainObject(shapes().state, PARTS.length)));
  }

  clear(): void {
    this.record.clear();
    const state = this.state;
    if (state !== null && this.isVitest) this.record.showIn(state);
    else this.state = null;
    this.leave(List.Called);
  }

  resetConfiguration(): void {
    this.lastOnce = this.givenName = null;
    if (this.initial === undefined) this.always = null;
    this.next = this.always;
    if (this.initial !== undefined) this.doAlways(Does.Call, this.initial);
    this.leave(List.Configured);
    this.updatePrototype();
  }

  reset(): void {
    this.clear();
    this.resetConfiguration();
  }

  private doAlways(does: Does, value: JS): void {
    if (this.always !== null) return this.always.become(does, value);
    this.always = new Behavior(does, value, false);
    if (this.lastOnce !== null) this.lastOnce.next = this.always;
    else this.next = this.always;
  }

  takePrototype(proto: JS): void {
    putDirect(this, "prototype", proto, P.Writable);
  }

  startWith(f: JSObject): void {
    this.initial = f;
    this.doAlways(Does.Call, f);
    this.updatePrototype();
  }

  configure(does: Does, value: JS): Mock {
    this.enter(List.Configured);
    this.doAlways(does, value);
    this.updatePrototype();
    return this;
  }

  configureOnce(does: Does, value: JS): Mock {
    this.enter(List.Configured);
    const once = new Behavior(does, value, true);
    if (this.lastOnce !== null) this.lastOnce.next = once;
    else this.next = once;
    once.next = this.always;
    this.lastOnce = once;
    this.updatePrototype();
    return this;
  }

  private takeOwnNext(): Behavior | null {
    const now = this.next;
    if (now === null || !now.isOnce) return now;
    this.enter(List.Configured);
    this.next = now.next;
    if (now.next?.isOnce !== true) this.lastOnce = null;
    return now;
  }

  private takeNext(): Behavior | null {
    return this.takeOwnNext() ?? this.ofPrototype?.takeOwnNext() ?? null;
  }

  private behave(next: Behavior | null, lastOnce: Behavior | null, always: Behavior | null): void {
    this.enter(List.Configured);
    this.next = next;
    this.lastOnce = lastOnce;
    this.always = always;
    this.updatePrototype();
  }

  withImplementation(implementation: JS, body: JS): JS {
    if (!E.isCallable(body)) E.throwType("Expected mock implementation to be callable");
    const { next, lastOnce, always } = this;
    const undo = (): void => this.behave(next, lastOnce, always);
    this.behave(new Behavior(Does.Call, implementation, false), null, null);
    const result = E.call0(body, undefined);
    if (!(result instanceof JSPromise)) return undo(), this.isVitest ? this : undefined;
    const later = (): void => E.attempt(undo, thrown => E.newPromise().reject(thrown));
    result.whenSettled(
      () => later(),
      () => later(),
    );
    return result;
  }

  giveName(name: JS): void {
    if (this.isVitest ? typeof name !== "string" : !E.toBoolean(name)) return;
    const text = E.toStr(name);
    if (!this.isJest && !this.isVitest) return this.rename(text);
    this.enter(List.Configured);
    this.givenName = text;
  }

  /** What it makes inherits from what `c` would make, unless the test has seen to that itself. */
  private inheritFrom(c: JS): void {
    if (this.isAutomock) return;
    const own = this.ownPrototype;
    if (own === null || this.getOwn("prototype").value !== own) return;
    const proto = c instanceof JSObject ? c.getProp("prototype") : undefined;
    const above = proto instanceof JSObject ? proto : this.realm.objectProto;
    if (above === own || own.getProto() === above || own.getProto() !== this.above) return;
    this.above = above;
    own.setProto(above);
  }

  private updatePrototype(): void {
    if (!this.isLazy) this.inheritFrom(this.next?.called);
  }

  // ── as a spy ──

  get isRestoredSpy(): boolean {
    return this.isSpy && !this.isInstalled;
  }

  get isInstalled(): boolean {
    return this.target?.[0] != null;
  }

  /** `original` is missing if the target had none of its own. */
  didInstall(target: JSObject, key: Key, original: Prop, spying: u8): Mock {
    this.enter(List.Spies);
    this.isSpy = true;
    this.target = weak<JSObject>(1);
    this.target[0] = target;
    this.key = key;
    this.original = original;
    this.spying = spying;
    return this;
  }

  didUninstall(): void {
    this.target = null;
    this.original = E.missing();
    this.leave(List.Spies);
  }

  private isHalfOf(now: JS | Empty): boolean {
    if (!(now instanceof Accessor)) return false;
    return now.getter === this || now.setter === this || (now.getter instanceof E.BoundFunction && now.getter.self === this);
  }

  private putBackOriginal(target: JSObject): void {
    const { key, original, spying } = this;
    const isOpaque = (spying & Spying.OnOpaque) !== 0;
    if (target instanceof E.Namespace && (spying & Spying.OnExport) !== 0) return target.override(key, E.orUndefined(original.value));
    if ((spying & Spying.OnAccessor) !== 0 && !this.isHalfOf(target.getOwn(key).value)) return;
    if (original.value !== EMPTY) putOwn(target, key, original, isOpaque);
    else (target instanceof ContextGlobal && !isOpaque ? target.builtins : target).delete(key);
  }

  restore(resets: boolean): void {
    if (resets) this.reset();
    const target = this.target?.[0] ?? null;
    if (target === null) return this.didUninstall();
    E.attempt(
      () => this.putBackOriginal(target),
      thrown => {
        this.enter(List.Spies);
        throw thrown;
      },
    );
    this.didUninstall();
  }

  // ── calls ──

  /** A script that runs meanwhile may clear the mock. */
  private add(part: Part, value: JS): JSArray {
    const list = this.record.ensure(part);
    push(list, value);
    this.enter(List.Called);
    return list;
  }

  private note(given: JS, self: JS, order: int, result: JS, vacancies: Vacancy[] | null): void {
    this.enter(List.Called);
    if (vacancies !== null) this.record.ensure(Part.Instances);
    this.add(Part.Calls, given);
    const contexts = this.add(Part.Contexts, self);
    vacancies?.push(new Vacancy(contexts, contexts.length - 1));
    const instances = vacancies !== null || this.record.has(Part.Instances) ? this.add(Part.Instances, self) : null;
    if (instances !== null) vacancies?.push(new Vacancy(instances, instances.length - 1));
    this.add(Part.Order, order);
    this.add(Part.Results, result);
  }

  private noteCall(given: JS, self: JS, result: JS, vacancies: Vacancy[] | null): void {
    const order = ++lastCall;
    const also = this.ofPrototype;
    this.note(given, self, order, result, vacancies);
    also?.note(given, self, order, result, vacancies);
  }

  call(self: JS, args: Args): JS {
    const given = E.arrayOf(args.toArray());
    const behavior = this.takeNext();
    if (behavior === null || !behavior.runsScriptOrThrows) {
      const value = behavior?.run(self, args);
      this.noteCall(given, self, newResult("return", value), null);
      return value;
    }
    const result = newResult("incomplete", undefined);
    this.noteCall(given, self, result, null);
    const value = E.attempt<JS>(
      () => behavior.run(self, args),
      thrown => {
        throw complete(result, "throw", thrown);
      },
    );
    return complete(result, "return", value);
  }

  /** Each instance gets mocks of its own. */
  private mockMethodsOf(instance: JSObject): void {
    const proto = this.getOwn("prototype").value;
    if (!(proto instanceof JSObject)) return;
    for (const key of proto.ownKeys()) {
      const method = key === "constructor" ? undefined : proto.getOwn(key).value;
      if (!(method instanceof Mock) || instance.getProp(key) !== method) continue;
      const own = new Mock(method.isVitest);
      own.isJest = method.isJest;
      own.copyNameAndLength(method);
      own.ofPrototype = method;
      instance.set(key, own, instance);
    }
  }

  construct(args: Args, newTarget: JSObject): JSObject {
    const given = E.arrayOf(args.toArray());
    const behavior = this.takeNext();
    const c = behavior?.called;
    this.materialize();
    this.inheritFrom(c);
    const toConstruct = E.isConstructor(c) && (this.isVitest || !(c instanceof E.Closure) || c.code.isClass) ? c : null;
    const self = toConstruct !== null ? undefined : new PlainObject(E.shapeFor(newTarget, r => r.objectShape), 4);
    const result = newResult("incomplete", undefined);
    const vacancies: Vacancy[] = [];
    this.noteCall(given, self, result, vacancies);
    let returned: JS = undefined;
    const instance = E.attempt<JSObject>(
      () => {
        returned = toConstruct !== null ? E.constructWith(toConstruct, args.toArray(), newTarget) : behavior?.run(self, args);
        const instance = returned instanceof JSObject ? returned : self!;
        if (this.isAutomock) this.mockMethodsOf(instance);
        return instance;
      },
      thrown => {
        throw complete(result, "throw", thrown);
      },
    );
    complete(result, "return", this.isVitest ? instance : returned);
    if (toConstruct !== null) for (const { list, index } of vacancies) list.create(E.keyOfInt(index), instance);
    return instance;
  }
}

export function wrongThis(name: string, self: JS): never {
  const received = self === undefined ? "" : ", but received " + specificType(self);
  throw errorWithCode(realm.typeErrorProto, "ERR_INVALID_THIS", "Expected this to be instanceof " + name + received);
}

function newMockPrototype(): JSObject {
  const proto = E.newProto(realm.functionProto);
  const getter = (name: Atom, body: Own<(m: Mock) => JS>): void => {
    const refuse = (): never => E.throwType("The Mock." + name + " getter can only be used on instances of Mock");
    const get = E.newNative("get " + name, 0, self => (self instanceof Mock ? body(self) : refuse()));
    proto.append(name, new Accessor(get, undefined), P.Accessor | P.Enumerable);
  };
  const add = (name: string, arity: u8, body: Own<(m: Mock, args: Args) => JS>): void => {
    const f = E.newNative(name, arity, (self, args) => (self instanceof Mock ? body(self, args) : wrongThis("Mock", self)));
    proto.append(E.keyOfString(name), f, P.Enumerable);
  };
  const both = (name: string, does: Does, convert: Own<(given: JS) => JS>): void => {
    const what = (value: JS): Does => (does === Does.Call && value === undefined ? Does.Nothing : does);
    const once = (m: Mock, value: JS): JS => m.configureOnce(what(value), value);
    const always = (m: Mock, value: JS): JS => m.configure(what(value), value);
    add(name, 1, (m, args) => always(m, convert(args.at(0))));
    add(name + "Once", 1, (m, args) => once(m, convert(args.at(0))));
  };
  getter("mock", m => m.recordAsObject());
  getter("_protoImpl", m => m.next?.called);
  add("getMockImplementation", 0, m => {
    const next = m.next;
    const isShown = next === null || !next.isOnce || next.does === Does.Call || (m.isVitest && next.does !== Does.Nothing);
    return (isShown ? next : m.always)?.toFunction();
  });
  add("getMockName", 0, m => {
    if (m.isVitest) return (m.givenName ?? (m.isSpy ? m.name : "")) || "vi.fn()";
    return m.isJest ? m.givenName || "jest.fn()" : m.name;
  });
  add("mockClear", 0, m => (m.clear(), m));
  add("mockReset", 0, m => (m.reset(), m));
  add("mockRestore", 0, m => (m.restore(true), m));
  both("mockImplementation", Does.Call, f => (E.toBoolean(f) ? f : undefined));
  add("withImplementation", 1, (m, args) => m.withImplementation(args.at(0), args.at(1)));
  add("mockName", 1, (m, args) => (m.giveName(args.at(0)), m));
  add("mockReturnThis", 1, m => m.configure(Does.ReturnThis, undefined));
  both("mockReturnValue", Does.Return, value => value);
  both("mockResolvedValue", Does.Return, value => E.toPromise(value));
  both("mockRejectedValue", Does.Reject, value => value);
  both("mockThrow", Does.Throw, value => value);
  E.tag(proto, "Mock");
  proto.append("_isMockFunction", true, P.All);
  proto.append(E.symDispose, proto.getProp("mockRestore"), P.Hidden);
  return proto;
}

export function newMock(implementation: JS, isVitest: boolean): Mock {
  if (isVitest && implementation instanceof Mock) return implementation;
  const m = new Mock(isVitest);
  if (E.isCallable(implementation)) return m.wrap(implementation, isVitest ? "Mock" : null), m;
  if (implementation !== undefined) m.configure(Does.Return, implementation);
  m.rename(isVitest ? "Mock" : "mockConstructor");
  return m;
}

export function clearAllMocks(): void {
  Mock.eachIn(called, List.Called, m => m.clear());
}

export function resetAllMocks(): void {
  clearAllMocks();
  Mock.eachIn(configured, List.Configured, m => m.resetConfiguration());
}

export function restoreAllMocks(): void {
  Mock.eachIn(spies, List.Spies, m => m.restore(!m.isVitest));
}

/** Only this file hears of it if that fails. */
function restoreOrForget(spy: Mock): void {
  E.attempt(
    () => spy.restore(!spy.isVitest),
    thrown => {
      spy.didUninstall();
      throw thrown;
    },
  );
}

export function undoMocksOfFile(): void {
  const errors: JS[] = [];
  const ofPreload: Mock[] = [];
  while (!spies.isEmpty) {
    E.attempt(
      () => Mock.eachIn(spies, List.Spies, spy => (spy.isOfPreload ? void ofPreload.push(spy) : restoreOrForget(spy))),
      thrown => void errors.push(thrown),
    );
  }
  for (const spy of ofPreload) if (spy.isInstalled) spy.enter(List.Spies);
  Mock.eachIn(called, List.Called, m => (m.isOfPreload ? m.enter(List.Called) : m.clear()));
  if (errors.length > 0) throw errors[0];
}
