"use dough";
import { EMPTY, guessCode, stackGuard } from "dough";
import * as E from "../index.ts";
import { Accessor, Args, Desc, Has, JSObject, Loose, JSSymbol, keyToValue, O, P, Prop, throwType, toBoolean } from "../index.ts";
import type { JS, Key } from "../index.ts";

function trapOf(handler: JSObject, name: Atom): JSObject | undefined {
  return asTrap(handler.getProp(name), name);
}

function mayApply(o: JSObject): boolean {
  return (o.flags & (O.Exotic | O.Virtual | O.Lazy)) !== 0 || o.shape.find("apply") >= 0;
}

const getters = new E.Cache("get");
const setters = new E.Cache("set");
const testers = new E.Cache("has");
const describers = new E.Cache("getOwnPropertyDescriptor");
const definers = new E.Cache("defineProperty");
E.asCache(() => void (getters.empty(), setters.empty(), testers.empty(), describers.empty(), definers.empty()));

function refuse(trap: string): boolean {
  E.refusal.by = trap;
  return false;
}

/** As it has been the last time */
function lacksTrap(handler: JSObject, c: E.Cache): boolean {
  "use inline";
  return handler.shape === c.known && c.value === undefined;
}

function frequentTrapOf(handler: JSObject, c: E.Cache): JSObject | undefined {
  "use inline";
  const trap = handler.shape === c.own ? handler.slot(c.slot) : E.slowGetProp(handler, c);
  return trap instanceof E.Closure ? trap : asTrap(trap, c.key as Atom);
}

/** No property of it is there to stay. */
export function isPliable(o: JSObject): boolean {
  "use inline";
  return (o.flags & (O.Exotic | O.Virtual | O.Lazy)) === 0 && !o.shape.hasFixed;
}

function asTrap(found: JS, name: Atom): JSObject | undefined {
  const trap = found ?? undefined;
  if (trap !== undefined && !E.isCallable(trap)) throwType("'" + name + "' property of a Proxy's handler should be callable");
  return trap;
}

export function allowedResult(target: JSObject, key: Key, value: JS): JS {
  "use noinline";
  const current = target.getOwn(key);
  if ((current.flags & (P.Configurable | P.Writable)) !== 0 || current.value === EMPTY) return value;
  const fixed: JS = current.value;
  if (fixed instanceof Accessor ? fixed.getter !== undefined || value === undefined : E.sameValue(value, fixed)) return value;
  if (fixed instanceof Accessor) throwType("Proxy handler's 'get' result of a non-configurable accessor property without a getter should be undefined");
  throwType("Proxy handler's 'get' result of a non-configurable and non-writable property should be the same value as the target's property");
}

export function requireStorable(target: JSObject, key: Key, value: JS): void {
  "use noinline";
  const current = target.getOwn(key);
  if ((current.flags & (P.Configurable | P.Writable)) !== 0 || current.value === EMPTY) return;
  const fixed: JS = current.value;
  if (fixed instanceof Accessor ? fixed.setter !== undefined : E.sameValue(value, fixed)) return;
  if (fixed instanceof Accessor) throwType("Proxy handler's 'set' method on a non-configurable accessor property without a setter should return false");
  throwType(
    "Proxy handler's 'set' on a non-configurable and non-writable property on 'target' should either return false or be the same value " +
      "already on the 'target'",
  );
}

/** False, if it may. */
export function mayBeHidden(target: JSObject, key: Key): boolean {
  const current = target.getOwn(key);
  if (isFixed(current)) throwType("Proxy 'has' must return 'true' for non-configurable properties");
  if (current.value === EMPTY || target.isExtensible()) return false;
  throwType("Proxy 'has' must return 'true' for a non-extensible 'target' object with a configurable property");
}

function isFixed(p: Prop): boolean {
  return p.value !== EMPTY && (p.flags & P.Configurable) === 0;
}

/** `IsCompatiblePropertyDescriptor` */
function isCompatible(extensible: boolean, desc: Desc, current: Prop): boolean {
  return current.value === EMPTY ? extensible : E.applyDesc(current, desc).value !== EMPTY;
}

function keysFrom(v: JS): Key[] {
  const o = E.objectOr("Proxy handler's 'ownKeys' method must return an object", v);
  const n = E.lengthOf(o);
  E.checkRoom(n);
  const keys: Key[] = [];
  for (let i = 0; i < n; i++) {
    const k = E.getIndex(o, i);
    if (typeof k !== "string" && !(k instanceof JSSymbol)) {
      throwType("Proxy handler's 'ownKeys' method must return an array-like object containing only Strings and Symbols");
    }
    keys.push(E.toKey(k));
  }
  return keys;
}

/** No trap gets to see it, and no proxy has it. */
function isPrivate(key: Key): boolean {
  "use inline";
  return key instanceof JSSymbol && key.isPrivate;
}

export class ProxyObject extends Loose {
  /** Null once it is revoked. */
  handler: JSObject | null;

  constructor(
    readonly target: JSObject,
    handler: JSObject,
  ) {
    super(E.proxyShape);
    this.handler = handler;
    this.flags = O.Extensible | O.Exotic | (target.flags & (O.Callable | O.Constructor));
  }

  private live(): JSObject {
    stackGuard();
    const handler = this.handler;
    if (handler === null) throwType("Proxy has already been revoked. No more operations are allowed to be performed on it");
    return handler;
  }

  /** The target, if there is no such trap and it has no frame. Runs no code. */
  passesOnTo(trap: Atom): JSObject | null {
    const handler = this.handler;
    return handler === null || !E.isPlainChain(handler) || E.holderOf(handler, trap) !== null ? null : E.withoutFrame(this.target, E.TDZ);
  }

  /** What a call in last place can call in its stead. Runs no code. */
  callsThrough(): JSObject | null {
    let f: JSObject = this;
    for (let left = 5000; f instanceof ProxyObject; left--) {
      const handler = f.handler, proto = handler?.shape.proto ?? null;
      if (left === 0 || !(handler instanceof E.PlainObject) || proto === null || proto.shape.proto !== null || mayApply(handler) || mayApply(proto)) return null;
      f = f.target;
    }
    return f instanceof E.BoundFunction ? null : f;
  }

  hidesProto(): boolean {
    return true;
  }

  isRevoked(): boolean {
    return this.handler === null;
  }

  proxyTarget(): JSObject | null {
    this.live();
    return this.target;
  }

  getProto(): JSObject | null {
    const handler = this.live();
    const target = this.target;
    const trap = trapOf(handler, "getPrototypeOf");
    if (trap === undefined) return target.getProto();
    const proto = E.call1(trap, handler, target);
    if (!(proto instanceof JSObject) && proto !== null) throwType("Proxy handler's 'getPrototypeOf' trap should either return an object or null");
    if (target.isExtensible() || proto === target.getProto()) return proto;
    throwType("Proxy's 'getPrototypeOf' trap for a non-extensible target should return the same value as the target's prototype");
  }

  setProto(proto: JSObject | null): boolean {
    const handler = this.live();
    const target = this.target;
    const trap = trapOf(handler, "setPrototypeOf");
    E.refusal.by = "";
    if (trap === undefined) return target.setProto(proto);
    if (!toBoolean(E.call2(trap, handler, target, proto))) return refuse("setPrototypeOf");
    if (target.isExtensible() || proto === target.getProto()) return true;
    throwType(
      "Proxy 'setPrototypeOf' trap returned true when its target is non-extensible and the new prototype value is not the same as the " +
        "current prototype value. It should have returned false",
    );
  }

  isExtensible(): boolean {
    const handler = this.live();
    const target = this.target;
    const trap = trapOf(handler, "isExtensible");
    if (trap === undefined) return target.isExtensible();
    const result = toBoolean(E.call1(trap, handler, target));
    if (result === target.isExtensible()) return result;
    const what = result ? "true when the target is non-extensible" : "false when the target is extensible";
    throwType("Proxy object's 'isExtensible' trap returned " + what + ". It should have returned " + !result);
  }

  preventExtensions(): boolean {
    const handler = this.live();
    const target = this.target;
    const trap = trapOf(handler, "preventExtensions");
    if (trap === undefined) return target.preventExtensions();
    const result = toBoolean(E.call1(trap, handler, target));
    if (!result || !target.isExtensible()) return result;
    throwType("Proxy's 'preventExtensions' trap returned true even though its target is extensible. It should have returned false");
  }

  getOwn(key: Key): Prop {
    if (isPrivate(key)) return E.missing();
    const handler = this.live();
    const target = this.target;
    const trap = frequentTrapOf(handler, describers);
    if (trap === undefined) return target.getOwn(key);
    const result = E.call2(trap, handler, target, keyToValue(key));
    if (!(result instanceof JSObject) && result !== undefined) {
      throwType("result of 'getOwnPropertyDescriptor' call should either be an Object or undefined");
    }
    const current = target.getOwn(key);
    if (result === undefined) {
      if (isFixed(current)) throwType("When the result of 'getOwnPropertyDescriptor' is undefined the target must be configurable");
      if (current.value === EMPTY || target.isExtensible()) return E.missing();
      throwType("When 'getOwnPropertyDescriptor' returns undefined, the 'target' of a Proxy should be extensible");
    }
    const extensible = target.isExtensible();
    const found = E.fromDesc(E.toDescriptor(result));
    const wrong = (why: string): never => throwType("Result from 'getOwnPropertyDescriptor' " + why);
    if (!isCompatible(extensible, E.descOf(found), current)) wrong("fails the IsCompatiblePropertyDescriptor test");
    if (!isFixed(found)) return found;
    if (!isFixed(current)) {
      wrong("can't be non-configurable when the 'target' doesn't have it as an own property or if it is a configurable own property on 'target'");
    }
    if ((current.flags & ~found.flags & P.Writable) !== 0) wrong("can't be non-configurable and non-writable when the target's property is writable");
    return found;
  }

  define(key: Key, desc: Desc): boolean {
    if (isPrivate(key)) return true;
    const handler = this.live();
    const target = this.target;
    const trap = frequentTrapOf(handler, definers);
    E.refusal.by = "";
    if (trap === undefined) return target.define(key, desc);
    if (!toBoolean(E.call3(trap, handler, target, keyToValue(key), E.fromDescriptor(desc)))) return refuse("defineProperty");
    const current = target.getOwn(key);
    const cleared = desc.has & ~desc.flags;
    const wrong = (why: string): never => throwType("Proxy's 'defineProperty' trap " + why);
    const isMissing = current.value === EMPTY;
    const missing = "even though getOwnPropertyDescriptor of the Proxy's target returned undefined";
    if (!isCompatible(target.isExtensible(), desc, current)) {
      if (isMissing) wrong("returned true " + missing + " and the target is non-extensible");
      wrong("did not define a property on its target that is compatible with the trap's input descriptor");
    }
    if (!isFixed(current) && (cleared & Has.Configurable) !== 0) {
      if (isMissing) wrong("returned true for a non-configurable field " + missing);
      wrong("did not define a non-configurable property on its target even though the input descriptor to the trap said it must do so");
    }
    if (isFixed(current) && (current.flags & cleared & Has.Writable) !== 0) {
      wrong("returned true for a non-writable input descriptor when the target's property is non-configurable and writable");
    }
    return true;
  }

  has(key: Key): boolean {
    if (isPrivate(key)) return false;
    const handler = this.live();
    const target = this.target;
    const trap = frequentTrapOf(handler, testers);
    if (trap === undefined) return target.has(key);
    return toBoolean(E.call2(trap, handler, target, keyToValue(key))) || mayBeHidden(target, key);
  }

  /** `otherwise` is for a handler without the trap. */
  getIfThere(key: Key, receiver: JS, otherwise: (target: JSObject) => JS | Empty): JS | Empty {
    if (isPrivate(key)) return EMPTY;
    const handler = this.live();
    const target = this.target;
    const trap = trapOf(handler, "get");
    return trap === undefined ? otherwise(target) : this.getBy(trap, handler, target, key, receiver);
  }

  get(key: Key, receiver: JS): JS {
    if (isPrivate(key)) return undefined;
    const handler = this.live();
    const target = this.target;
    const trap = frequentTrapOf(handler, getters);
    return trap === undefined ? target.get(key, receiver) : this.getBy(trap, handler, target, key, receiver);
  }

  private getBy(trap: JS, handler: JSObject, target: JSObject, key: Key, receiver: JS): JS {
    "use inline";
    const value = E.call3(trap, handler, target, keyToValue(key), receiver);
    return isPliable(target) ? value : allowedResult(target, key, value);
  }

  /** If it can be found without more ado. */
  trapAtHand(writes: boolean): JS {
    "use inline";
    const handler = this.handler, c = writes ? setters : getters;
    if (handler === null) return undefined;
    return handler.shape === c.own ? handler.slot(c.slot) : handler.shape === c.known && !writes ? c.value : undefined;
  }

  /** For a copy, which may have the code of the trap in it. */
  getInPlace(key: Key): JS {
    "use inline";
    const trap = this.trapAtHand(false), target = this.target;
    if (!(trap instanceof E.Closure) || isPrivate(key)) return E.getV(this, key);
    guessCode(trap, trap.code);
    const value = E.call3(trap, this.handler, target, keyToValue(key), this);
    return isPliable(target) ? value : allowedResult(target, key, value);
  }

  setInPlace(key: Key, value: JS, strict: boolean): void {
    "use inline";
    const trap = this.trapAtHand(true), target = this.target;
    if (!(trap instanceof E.Closure) || isPrivate(key)) return E.setV(this, key, value, strict);
    guessCode(trap, trap.code);
    const isDone = toBoolean(E.call4(trap, this.handler, target, keyToValue(key), value, this));
    if (isDone && !isPliable(target)) requireStorable(target, key, value);
    if (!isDone && strict) E.notAssigned(this, key);
  }

  /** If nothing is between the receiver of an assignment and a property that the target has */
  overwrote(key: Key, value: JS): boolean {
    const { handler, target } = this;
    if (handler === null || !E.isOrdinary(target) || (target.flags & O.Guarded) !== 0) return false;
    const slot = lacksTrap(handler, describers) && lacksTrap(handler, definers) ? target.shape.find(key) : -1;
    return slot >= 0 && target.overwrite(slot, value);
  }

  set(key: Key, value: JS, receiver: JS): boolean {
    if (isPrivate(key)) return true;
    const handler = this.live();
    const target = this.target;
    const trap = frequentTrapOf(handler, setters);
    E.refusal.by = "";
    if (trap === undefined) return target.set(key, value, receiver);
    if (!toBoolean(E.call4(trap, handler, target, keyToValue(key), value, receiver))) return refuse("set");
    if (!isPliable(target)) requireStorable(target, key, value);
    return true;
  }

  delete(key: Key): boolean {
    if (isPrivate(key)) return true;
    const handler = this.live();
    const target = this.target;
    const trap = trapOf(handler, "deleteProperty");
    if (trap === undefined) return target.delete(key);
    if (!toBoolean(E.call2(trap, handler, target, keyToValue(key)))) return false;
    const current = target.getOwn(key);
    if (isFixed(current)) throwType("Proxy handler's 'deleteProperty' method should return false when the target's property is not configurable");
    if (current.value === EMPTY || target.isExtensible()) return true;
    throwType("Proxy handler's 'deleteProperty' method should return false when the target has property and is not extensible");
  }

  ownKeys(): Key[] {
    const handler = this.live();
    const target = this.target;
    const trap = trapOf(handler, "ownKeys");
    if (trap === undefined) return target.ownKeys();
    const keys = keysFrom(E.call1(trap, handler, target));
    const listed = new Set<Key>(keys);
    if (listed.size < keys.length) throwType("Proxy handler's 'ownKeys' trap result must not contain any duplicate names");
    const extensible = target.isExtensible();
    const actual = target.ownKeys();
    const needed = actual.filter(k => isFixed(target.getOwn(k)) || !extensible);
    for (const k of needed) {
      if (listed.has(k)) continue;
      const has = extensible || isFixed(target.getOwn(k)) ? "'target' has the non-configurable" : "non-extensible 'target' has configurable";
      throwType("Proxy object's " + has + " property '" + E.keyInMessage(k) + "' that was not in the result from the 'ownKeys' trap");
    }
    if (extensible || keys.length === actual.length) return keys;
    throwType("Proxy handler's 'ownKeys' method returned a key that was not present in its non-extensible target");
  }

  call(self: JS, args: Args): JS {
    if ((this.flags & O.Callable) === 0) return super.call(self, args);
    const handler = this.live();
    const target = this.target;
    const trap = trapOf(handler, "apply");
    return trap === undefined ? target.call(self, args) : E.call3(trap, handler, target, self, E.newArrayFrom(args));
  }

  construct(args: Args, newTarget: JSObject): JSObject {
    if ((this.flags & O.Constructor) === 0) return super.construct(args, newTarget);
    const handler = this.live();
    const target = this.target;
    const trap = trapOf(handler, "construct");
    if (trap === undefined) return target.construct(args, newTarget);
    return E.objectOr("Result from Proxy handler's 'construct' method should be an object", E.call3(trap, handler, target, E.newArrayFrom(args), newTarget));
  }
}

function newProxy(args: Args): ProxyObject {
  const target = E.objectOr("A Proxy's 'target' should be an Object", args.at(0));
  return new ProxyObject(target, E.objectOr("A Proxy's 'handler' should be an Object", args.at(1)));
}

export function installProxy(): void {
  const c = E.newNative("Proxy", 2, (self, args, newTarget) => {
    if (newTarget === undefined) E.needsNew("Proxy");
    return newProxy(args);
  });
  c.flags |= O.Constructor;
  c.materialize();
  E.global("Proxy", c);
  E.method(c, "revocable", 2, (self, args) => {
    if (args.length < 2) throwType("Proxy.revocable needs to be called with two arguments: the target and the handler");
    const proxy = newProxy(args);
    const result = E.objectWith("proxy", proxy);
    const revoke = E.newNative("", 0, () => {
      proxy.handler = null;
      return undefined;
    });
    result.append("revoke", revoke, P.All);
    return result;
  });
}
