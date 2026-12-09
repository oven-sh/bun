import { DOMException } from "./abort.ts";
import { $Callable } from "./alone.ts";
import { Reflect } from "./reflect.ts";

type List = Gc<unknown[]>;
declare function $is<T>(x: unknown): boolean;

function isObject(x: unknown): boolean {
  return x !== null && (typeof x === "object" || typeof x === "function");
}

function keyOf(key: unknown): unknown {
  return typeof key === "symbol" ? key : $textOf(key);
}

function isFalsy(what: string, key: unknown): never {
  throw new TypeError(what + " trap returned falsy value for property '" + (typeof key === "symbol" ? (key.description ?? "") : $textOf(key)) + "'");
}

function mustHold(rule: boolean): void {
  if (!rule) throw new TypeError($unknownMessage());
}

class Traps {
  isRevoked = false;

  constructor(
    public target: unknown,
    public handler: unknown,
  ) {}

  find(name: string): unknown {
    if (this.isRevoked) throw new TypeError("Proxy has already been revoked. No more operations are allowed to be performed on it");
    const trap = this.handler[name];
    if (trap == null) return undefined;
    if (typeof trap !== "function") throw new TypeError("'" + name + "' property of a Proxy's handler should be callable");
    return trap;
  }

  /** How the target describes the property, if there are rules for what may be said of it */
  private fixed(key: unknown): unknown {
    if ($isUntyped() && key === "prototype" && typeof this.target === "function" && $trapsOf(this.target) === null && $canMake(this.target)) return $descriptorOf(this.target, key);
    if (!$mentions("freeze") && !$mentions("seal") && !$mentions("defineProperty") && !$mentions("defineProperties") && !$mentions("create")) return undefined;
    if (!(this.target instanceof $Record) && !$isAnyList(this.target)) return undefined;
    const found = $trapsOf(this.target) === null ? $descriptorOf(this.target, key) : undefined;
    return found === undefined || found.configurable ? undefined : found;
  }

  private isClosed(): boolean {
    return ($mentions("freeze") || $mentions("seal") || $mentions("preventExtensions")) && (this.target instanceof $Record || $is<List>(this.target)) && !Object.isExtensible(this.target);
  }

  get(key: unknown, receiver: unknown): unknown {
    const trap = this.find("get");
    if (trap === undefined) return Reflect.get(this.target, key, receiver);
    const value = $call3(trap, this.handler, this.target, key, receiver), fixed = this.fixed(key);
    if (fixed === undefined) return value;
    if (fixed.writable === false && !Object.is(value, fixed.value)) throw new TypeError("Proxy handler's 'get' result of a non-configurable and non-writable property should be the same value as the target's property");
    mustHold("value" in fixed || fixed.get !== undefined || value === undefined);
    return value;
  }

  set(key: unknown, value: unknown, receiver: unknown): boolean {
    const was = $laxity(), isSet = this.setNow(key, value, receiver);
    $beLax(was);
    return isSet;
  }

  remove(key: unknown): boolean {
    const was = $laxity(), isGone = this.removeNow(key);
    $beLax(was);
    return isGone;
  }

  private setNow(key: unknown, value: unknown, receiver: unknown): boolean {
    const trap = this.find("set");
    if (trap === undefined) return Reflect.set(this.target, key, value, receiver);
    if (!$call4(trap, this.handler, this.target, key, value, receiver)) return false;
    const fixed = this.fixed(key);
    if (fixed === undefined) return true;
    if (fixed.writable === false && !Object.is(value, fixed.value)) throw new TypeError("Proxy handler's 'set' on a non-configurable and non-writable property on 'target' should either return false or be the same value already on the 'target'");
    mustHold("value" in fixed || fixed.set !== undefined);
    return true;
  }

  has(key: unknown): boolean {
    const trap = this.find("has");
    if (trap === undefined) return Reflect.has(this.target, key);
    if ($call2(trap, this.handler, this.target, key)) return true;
    if (this.fixed(key) !== undefined) throw new TypeError("Proxy 'has' must return 'true' for non-configurable properties");
    mustHold(!this.isClosed() || !$has(this.target, key));
    return false;
  }

  private removeNow(key: unknown): boolean {
    const trap = this.find("deleteProperty");
    if (trap === undefined) return Reflect.deleteProperty(this.target, key);
    if (!$call2(trap, this.handler, this.target, key)) return false;
    if (this.fixed(key) !== undefined) throw new TypeError("Proxy handler's 'deleteProperty' method should return false when the target's property is not configurable");
    mustHold(!this.isClosed() || !$has(this.target, key));
    return true;
  }

  describe(key: unknown): unknown {
    const trap = this.find("getOwnPropertyDescriptor");
    if (trap === undefined) return $descriptorOf(this.target, key);
    const found = $call2(trap, this.handler, this.target, key), isFixed = this.fixed(key) !== undefined || (key === "length" && $isAnyList(this.target));
    if (found !== undefined && !isObject(found)) throw new TypeError("result of 'getOwnPropertyDescriptor' call should either be an Object or undefined");
    if (found !== undefined && !found.configurable && !isFixed) throw new TypeError("Result from 'getOwnPropertyDescriptor' can't be non-configurable when the 'target' doesn't have it as an own property or if it is a configurable own property on 'target'");
    mustHold(found === undefined ? !isFixed && (!this.isClosed() || !$has(this.target, key)) : isFixed ? !found.configurable : !this.isClosed() || $has(this.target, key));
    return found === undefined ? found : $descriptorOf(Object.defineProperty(new $Record<unknown>(), key, found), key);
  }

  define(key: unknown, how: unknown): boolean {
    const trap = this.find("defineProperty");
    if (trap === undefined) return Reflect.defineProperty(this.target, key, how);
    if (!$call3(trap, this.handler, this.target, key, how)) return false;
    mustHold((!this.isClosed() || $has(this.target, key)) && (how.configurable !== false || this.fixed(key) !== undefined || !(this.target instanceof $Record)));
    return true;
  }

  above(): unknown {
    const trap = this.find("getPrototypeOf");
    if (trap === undefined) return Object.getPrototypeOf(this.target);
    const found = $call1(trap, this.handler, this.target);
    if (found !== null && !isObject(found)) throw new TypeError("Proxy handler's 'getPrototypeOf' trap should either return an object or null");
    mustHold(!this.isClosed() || found === Object.getPrototypeOf(this.target));
    return found;
  }

  putBelow(other: unknown): boolean {
    const trap = this.find("setPrototypeOf");
    if (trap === undefined) return Reflect.setPrototypeOf(this.target, other);
    if (!$call2(trap, this.handler, this.target, other)) return false;
    mustHold(!this.isClosed() || other === Object.getPrototypeOf(this.target));
    return true;
  }

  isOpen(): boolean {
    const trap = this.find("isExtensible");
    if (trap === undefined) return Object.isExtensible(this.target);
    const is = !!$call1(trap, this.handler, this.target);
    mustHold(is === Object.isExtensible(this.target));
    return is;
  }

  shut(): boolean {
    const trap = this.find("preventExtensions");
    if (trap === undefined) return Reflect.preventExtensions(this.target);
    const isDone = !!$call1(trap, this.handler, this.target);
    mustHold(!isDone || !Object.isExtensible(this.target));
    return isDone;
  }

  keys(): List {
    const trap = this.find("ownKeys");
    if (trap === undefined) return Reflect.ownKeys(this.target);
    const given = $call1(trap, this.handler, this.target), all: List = [];
    if (!isObject(given)) throw new TypeError("Proxy handler's 'ownKeys' method must return an object");
    for (let i = 0, count = $numberOf(given.length); i < count; i++) {
      const key = given[i];
      if (typeof key !== "string" && typeof key !== "symbol") throw new TypeError("Proxy handler's 'ownKeys' method must return an array-like object containing only Strings and Symbols");
      all.push(key);
    }
    if (new Set(all).size < all.length) throw new TypeError("Proxy handler's 'ownKeys' trap result must not contain any duplicate names");
    if ($isAnyList(this.target) && !all.includes("length")) throw new TypeError("Proxy object's 'target' has the non-configurable property 'length' that was not in the result from the 'ownKeys' trap");
    const own = this.isClosed() || this.target instanceof $Record ? Reflect.ownKeys(this.target) : [];
    if (own.some(key => !all.includes(key) && (this.isClosed() || this.fixed(key) !== undefined)) || (this.isClosed() && all.length !== own.length)) throw new TypeError($unknownMessage());
    return all;
  }

  isEnumerable(key: unknown): boolean {
    const found = this.describe(key);
    return found !== undefined && !!found.enumerable;
  }

  apply(self: unknown, args: List): unknown {
    const trap = this.find("apply");
    return trap === undefined ? $callAll(this.target, self, args) : $call3(trap, this.handler, this.target, self, args);
  }

  construct(args: List, asked: unknown): unknown {
    const trap = this.find("construct");
    if (trap === undefined) return Reflect.construct(this.target, args, asked);
    const made = $call3(trap, this.handler, this.target, args, asked);
    if (!isObject(made)) throw new TypeError("Result from Proxy handler's 'construct' method should be an object");
    return made;
  }
}

class Proxy {
  constructor(readonly $traps: Traps) {}

  [Symbol.toPrimitive](hint: string): unknown {
    return primitiveOf(this, hint);
  }

  $iter(): Generator<unknown> {
    return $cursorIn($invokeThrough(this, Symbol.iterator, []));
  }

  $invoke(name: unknown, ...args: unknown[]): unknown {
    return $invokeThrough(this, name, args);
  }

  $show(p): void {
    p.value(shown(this));
  }

  $inspected(p, level: int): string {
    return inspected(this.$traps, p, level);
  }

  $cloned(): never {
    throw new DOMException("The object can not be cloned.", "DataCloneError");
  }
}

class ProxyOfFunction extends $Callable {
  private readonly makes: boolean;

  constructor(readonly $traps: Traps) {
    super();
    this.makes = $canMake($traps.target);
  }

  $makes(): boolean {
    return this.makes;
  }

  $callAll(self: unknown, all: unknown[]): unknown {
    return this.$traps.apply(self, all.slice());
  }

  [Symbol.toPrimitive](hint: string): unknown {
    return primitiveOf(this, hint);
  }

  $iter(): Generator<unknown> {
    return $cursorIn($invokeThrough(this, Symbol.iterator, []));
  }

  $invoke(name: unknown, ...args: unknown[]): unknown {
    return $invokeThrough(this, name, args);
  }

  $show(p): void {
    p.value(shown(this));
  }

  $inspected(p, level: int): string {
    return inspected(this.$traps, p, level);
  }

  $cloned(): never {
    throw new DOMException("The object can not be cloned.", "DataCloneError");
  }
}

function inspected(traps: Traps, p, level: int): string {
  if (traps.isRevoked) return p.paint("<Revoked Proxy>", "special");
  return p.showProxy ? p.proxy(traps.target, traps.handler, level) : p.value(traps.target, level);
}

export function $trapsOf(x: unknown): Traps | null {
  return x instanceof Proxy ? x.$traps : x instanceof ProxyOfFunction ? x.$traps : null;
}

function proxyFor(traps: Traps): unknown {
  if (!isObject(traps.target)) throw new TypeError("A Proxy's 'target' should be an Object");
  if (!isObject(traps.handler)) throw new TypeError("A Proxy's 'handler' should be an Object");
  return typeof traps.target === "function" ? new ProxyOfFunction(traps) : new Proxy(traps);
}

export function $$proxied(target: unknown, handler: unknown): unknown {
  return proxyFor(new Traps(target, handler));
}

export function $$revocable(target: unknown, handler: unknown): unknown {
  const traps = new Traps(target, handler), both: $Shared<$Record<unknown>> = new $Record<unknown>();
  both.$set("proxy", proxyFor(traps));
  both.$set("revoke", (): void => void (traps.isRevoked = true));
  return both;
}

/** What `instanceof` looks at */
export function $behind(x: unknown): unknown {
  const traps = $trapsOf(x);
  if (traps === null) return x;
  check(traps.find("getPrototypeOf") === undefined);
  return $behind(traps.target);
}

export function $getThrough(proxy: unknown, key: unknown): unknown {
  return $trapsOf(proxy)!.get(keyOf(key), proxy);
}

export function $setThrough(proxy: unknown, key: unknown, value: unknown): void {
  const name = keyOf(key);
  if (!$trapsOf(proxy)!.set(name, value, proxy)) $mayBeForgiven(), isFalsy("Proxy object's 'set'", name);
}

export function $defineThrough(proxy: unknown, key: unknown, how: unknown): void {
  if (!$trapsOf(proxy)!.define(key, how)) isFalsy("Proxy's 'defineProperty'", key);
}

export function $hasThrough(proxy: unknown, key: unknown): boolean {
  return $trapsOf(proxy)!.has(keyOf(key));
}

export function $ownsThrough(proxy: unknown, key: unknown): boolean {
  return $trapsOf(proxy)!.describe(keyOf(key)) !== undefined;
}

export function $removeThrough(proxy: unknown, key: unknown): boolean {
  if (!$trapsOf(proxy)!.remove(keyOf(key))) $isRefused("Unable to delete property.");
  return true;
}

export function $isThrough(x: unknown): boolean {
  return $trapsOf(x) !== null;
}

/** A method is asked for before the arguments are computed. */
export function $wayThrough(x: unknown, name: string, isSymbol: boolean): unknown {
  return $trapsOf(x) === null ? undefined : $getThrough(x, isSymbol ? $symbolThrough(name) : name);
}

export function $invokeThrough(proxy: unknown, name: unknown, args: unknown[]): unknown {
  return $callAll($getThrough(proxy, name), proxy, args);
}

export function $keysThrough(proxy: unknown): string[] {
  const traps = $trapsOf(proxy)!, all: string[] = [];
  for (const key of traps.keys()) if (typeof key === "string" && traps.isEnumerable(key)) all.push(key);
  return all;
}

export function* $keysLeftThrough(proxy: unknown): Generator<string> {
  const traps = $trapsOf(proxy)!, all = traps.keys(), above = $isUntyped() ? traps.above() : $behind(proxy);
  for (const key of all) if (typeof key === "string" && traps.isEnumerable(key)) yield key;
  if ($isUntyped() && above !== null) for (const key of $keysIn(above)) if (!all.includes(key)) yield key;
}

export function $eachThrough(proxy: unknown, withSymbols: boolean, except: unknown[], visit: (key: unknown, value: unknown) => void): void {
  const traps = $trapsOf(proxy)!;
  for (const key of traps.keys()) if ((withSymbols || typeof key === "string") && !except.includes(key) && traps.isEnumerable(key)) visit(key, traps.get(key, proxy));
}

export function $isListThrough(proxy: unknown): boolean {
  if ($trapsOf(proxy)!.isRevoked) throw new TypeError("Array.isArray cannot be called on a Proxy that has been revoked");
  return $isAnyList($trapsOf(proxy)!.target);
}

export function $tagThrough(proxy: unknown): string {
  const plain = $isListThrough(proxy) ? "Array" : typeof proxy === "function" ? "Function" : "Object", tag = $getThrough(proxy, Symbol.toStringTag);
  return "[object " + (typeof tag === "string" ? tag : plain) + "]";
}

function primitiveOf(proxy: unknown, hint: string): unknown {
  const exotic = $getThrough(proxy, Symbol.toPrimitive);
  if (exotic != null) return $call1(exotic, proxy, hint);
  for (const name of hint === "string" ? ["toString", "valueOf"] : ["valueOf", "toString"]) {
    const method = $getThrough(proxy, name), value = typeof method === "function" ? $call0(method, proxy) : proxy;
    if (!isObject(value)) return value;
  }
  throw new TypeError("No default value");
}

function shown(proxy: unknown): unknown {
  return $trapsOf(proxy)!.isRevoked ? $verbatim("<Revoked Proxy>") : $trapsOf(proxy)!.target;
}

export function $newThrough<A>(proxy: unknown, args: A): unknown {
  const all: List = [];
  for (const each of args) all.push(each);
  return $trapsOf(proxy)!.construct(all, proxy);
}

/** For what the compiler calls it. No proxy has a private member. */
export function $symbolThrough(name): Symbol {
  check(!name.startsWith("@@#"));
  return $$wellKnown(name);
}

export function $levelThrough(proxy: unknown, isFrozen: boolean): void {
  const traps = $trapsOf(proxy)!;
  if (!traps.shut()) throw new TypeError("Unable to prevent extension in Object." + (isFrozen ? "freeze" : "seal"));
  for (const key of traps.keys()) {
    const how: $Shared<$Record<unknown>> = new $Record<unknown>(), found = isFrozen ? traps.describe(key) : undefined;
    if (isFrozen && found === undefined) continue;
    if (isFrozen && "value" in found) how.$set("writable", false);
    how.$set("configurable", false);
    $defineThrough(proxy, key, how);
  }
}

export function $isLevelThrough(proxy: unknown, isFrozen: boolean): boolean {
  const traps = $trapsOf(proxy)!;
  if (traps.isOpen()) return false;
  for (const key of traps.keys()) {
    const found = traps.describe(key);
    if (found !== undefined && (found.configurable || (isFrozen && found.writable))) return false;
  }
  return true;
}
