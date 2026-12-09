import { weakPairs } from "../memory.ts";
import { $asWord } from "../primitives.ts";

function mustBeObject<K>(key: K, message: string): void {
  if ($asMade(key, (it): boolean => (typeof it === "symbol" ? Symbol.keyFor(it) !== undefined : $kindOf(it) === $Kind.Primitive || typeof it === "bigint"))) throw new TypeError(message + " non-registered symbol" + (message.endsWith(" a") ? "" : "s"));
}

export class WeakMap<K, V> {
  private readonly all = new $Ties<V>();

  constructor(from?: Each<[K, V]>) {
    if (from != null) for (const [k, v] of from) this.set(k, v);
  }

  has(key: K): boolean {
    return this.all.has(key);
  }

  get(key: K): View<V> | undefined {
    return this.all.get(key);
  }

  set(key: K, value: Own<V>): this {
    mustBeObject(key, "WeakMap keys must be objects or");
    this.all.set(key, value);
    return this;
  }

  delete(key: K): boolean {
    return this.all.delete(key);
  }

  getOrInsert(key: K, value: Own<V>): View<V> {
    if (!this.has(key)) this.set(key, value);
    return this.get(key) as V;
  }

  getOrInsertComputed(key: K, make: (key: K) => V): View<V> {
    mustBeObject(key, "WeakMap keys must be objects or");
    if (!this.has(key)) this.set(key, make(key));
    return this.get(key) as V;
  }

  $show(p): void {
    p.out.add("WeakMap {}");
  }
}

export class WeakSet<K> {
  private readonly all = new $Ties<boolean>();

  constructor(from?: Each<K>) {
    if (from != null) for (const k of from) this.add(k);
  }

  has(key: K): boolean {
    return this.all.has(key);
  }

  add(key: K): this {
    mustBeObject(key, "WeakSet values must be objects or");
    this.all.set(key, true);
    return this;
  }

  delete(key: K): boolean {
    return this.all.delete(key);
  }

  $show(p): void {
    p.out.add("WeakSet {}");
  }
}

class Target<T> {
  constructor(readonly value: T) {}
}

/** What stays until the program has seen to all that is due */
const kept: unknown[] = [];

export function $letGoOfTargets(): void {
  kept.length = 0;
}

export class WeakRef<T> {
  private readonly pair: WeakPairs = weakPairs(2);

  constructor(target: T) {
    mustBeObject(target, "First argument to WeakRef should be an object or a");
    this.pair[0] = $knownBy(target);
    this.pair[1] = $asWord(new Target<T>(target));
    this.deref();
  }

  deref(): T | undefined {
    const found = this.pair[1] as Target<T> | null;
    if (found !== null && !isSameWord(kept.at(-1), $asWord(found))) kept.push($asWord(found));
    return found?.value;
  }
}
