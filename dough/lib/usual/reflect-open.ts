import { remove } from "./dynamic.ts";
import { $mustBeTarget, Reflect } from "./reflect.ts";

type List = Gc<unknown[]>;
type Members = $Shared<$Record<unknown>>;
declare function $is<T>(x: unknown): boolean;
declare function $isOnlyRead(x, key): boolean;

function keyOf(key: unknown): string | Symbol {
  return typeof key === "symbol" ? key : $textOf(key);
}

function isProxy(x: unknown) {
  return $mentions("Proxy()") && $trapsOf(x) !== null;
}

export function $descriptorOf(x: unknown, key: unknown): unknown {
  return Object.getOwnPropertyDescriptor(x, key);
}

/** Once it is settled that a value is stored */
function store(receiver: unknown, key: string | Symbol, value: unknown): boolean {
  if (receiver === null || (typeof receiver !== "object" && typeof receiver !== "function")) return false;
  const old = $descriptorOf(receiver, key), how: Members = new $Record<unknown>();
  if (old !== undefined && !old.writable) return false;
  how.$set("value", value);
  if (old === undefined) for (const name of ["writable", "enumerable", "configurable"]) how.$set(name, true);
  if (!isProxy(receiver)) return Reflect.defineProperty(receiver, key, how);
  $defineThrough(receiver, key, how);
  return true;
}

function storeInShut(list: unknown, key: string | Symbol, value: unknown): boolean {
  try {
    list[key] = value;
    return true;
  } catch (e) {
    if (e instanceof TypeError) return false;
    throw e;
  }
}

function isObject(x: unknown): boolean {
  return x !== null && (typeof x === "object" || typeof x === "function");
}

export abstract class Reflect$open {
  static get(x: unknown, written: unknown, receiver: unknown = x): unknown {
    return Reflect.get$3(x, written, receiver);
  }

  static get$3(x: unknown, written: unknown, receiver: unknown): unknown {
    $mustBeTarget(x, "get");
    if (x instanceof $Record) return x.$getFor($keyOf(written), receiver);
    if (isProxy(x)) return $trapsOf(x)!.get(keyOf(written), receiver);
    if (written === "size" && x !== receiver && $asMade(x, (it): boolean => $kindOf(it) === $Kind.Map || $kindOf(it) === $Kind.Set)) throw new TypeError($nameOfClass(x) + " operation called on non-" + $nameOfClass(x) + " object");
    check(x === receiver || !$asMade(x, (it): boolean => $kindOf(it) === $Kind.Instance || $kindOf(it) === $Kind.Object));
    return x[written];
  }

  static set(x: unknown, written: unknown, value: unknown, receiver: unknown = x): boolean {
    return Reflect.set$4(x, written, value, receiver);
  }

  static set$4(x: unknown, written: unknown, value: unknown, receiver: unknown): boolean {
    $mustBeTarget(x, "set");
    const key = keyOf(written);
    if (isProxy(x)) return $trapsOf(x)!.set(key, value, receiver);
    if (x instanceof $Record) {
      for (let o: $Record<unknown> | null = x; o !== null; o = o.$parent) {
        if ($mentions("Proxy()") && o.$through !== undefined) return $trapsOf(o.$through)!.set(key, value, receiver);
        if (!o.$hasOwn(key)) continue;
        const found = Object.getOwnPropertyDescriptor(o, key);
        if ("value" in found ? !found.writable : found.set === undefined) return false;
        if (!("value" in found)) return $call1(found.set, receiver, value), true;
        break;
      }
      if (x !== receiver) return store(receiver, key, value);
      if (!x.$isOpen && !x.$hasOwn(key)) return false;
    } else if ($mentions("freeze") && (Object.isFrozen(x) || ($levelAside(x) > 0 && !(key in x)))) {
      return false;
    } else if ($mentions("%seals") && x === receiver && $hasRules(x) && Object.hasOwn(x, key === "length" || !(Number($stringOf(key)) >= 0) ? key : "length")) {
      return storeInShut(x, key, value);
    } else if (!$isOpened() && $asMade(x, (it): boolean => $isOnlyRead(it, key))) {
      return false;
    } else if (x !== receiver) {
      check($is<List>(x) || typeof x === "function");
      return store(receiver, key, value);
    }
    x[key] = value;
    return true;
  }

  static deleteProperty(x: unknown, written: unknown): boolean {
    $mustBeTarget(x, "deleteProperty");
    const key = keyOf(written);
    if (isProxy(x)) return $trapsOf(x)!.remove(key);
    if ((x instanceof $Record || $is<List>(x)) && $descriptorOf(x, key)?.configurable === false) return false;
    return remove(x, key);
  }

  static ownKeys(x: unknown): List {
    $mustBeTarget(x, "ownKeys");
    return isProxy(x) ? $trapsOf(x)!.keys() : [...Object.getOwnPropertyNames(x), ...Object.getOwnPropertySymbols(x)];
  }

  static getOwnPropertyDescriptor(x: unknown, key: unknown): unknown {
    $mustBeTarget(x, "getOwnPropertyDescriptor");
    return $descriptorOf(x, key);
  }

  static defineProperty(x: unknown, written: unknown, how: unknown): boolean {
    $mustBeTarget(x, "defineProperty");
    const key = keyOf(written);
    if (isProxy(x)) return $trapsOf(x)!.define(key, how);
    try {
      Object.defineProperty(x, key, how);
    } catch (e) {
      if (e instanceof TypeError && (e.message.startsWith("Attempting to ") || e.message === "Unable to delete property.")) return false;
      throw e;
    }
    return true;
  }

  static getPrototypeOf(x: unknown): unknown {
    $mustBeTarget(x, "getPrototypeOf");
    return Object.getPrototypeOf(x);
  }

  static setPrototypeOf(x: unknown, to: unknown): boolean {
    $mustBeTarget(x, "setPrototypeOf");
    if (isProxy(x)) return $trapsOf(x)!.putBelow(to);
    try {
      Object.setPrototypeOf(x, to);
    } catch {
      return false;
    }
    return true;
  }

  static isExtensible(x: unknown): boolean {
    $mustBeTarget(x, "isExtensible");
    return Object.isExtensible(x);
  }

  static preventExtensions(x: unknown): boolean {
    $mustBeTarget(x, "preventExtensions");
    if (isProxy(x)) return $trapsOf(x)!.shut();
    Object.preventExtensions(x);
    return true;
  }

  static construct(f: unknown, args: unknown, asked: unknown = f): unknown {
    return Reflect.construct$3(f, args, asked);
  }

  static construct$3(f: unknown, args: unknown, asked: unknown): unknown {
    if (!$isMaker(f)) throw new TypeError("Reflect.construct requires the first argument be a constructor");
    if (asked !== f && !$isMaker(asked)) throw new TypeError("Reflect.construct requires the third argument be a constructor if present");
    if (!isObject(args)) throw new TypeError("Reflect.construct requires the second argument be an object");
    const all = $argumentsIn(args);
    return $constructed(f, all, asked);
  }

  static apply(f: unknown, self: unknown, args: unknown): unknown {
    if (typeof f !== "function") throw new TypeError("Reflect.apply requires the first argument be a function");
    if (!isObject(args)) throw new TypeError("Reflect.apply requires the third argument be an object");
    return $callAll(f, self, $argumentsIn(args));
  }
}
