export abstract class Map$more<K, V> {
  static groupBy<T, G>(items: Each<T>, keyOf: (x: $AsKept<T>, i: int) => G): Map<G, $Placed<T[]>> {
    const made = new Map<G, $Placed<T[]>>();
    let i = 0;
    for (const item of items) {
      const x = $asKept(item), key = keyOf(x, i++);
      if (!made.has(key)) made.set(key, []);
      made.get(key)!.push(x);
    }
    return made;
  }

  $mapped(key: (key: K) => K, value: (value: V) => V): Map<K, V> {
    const made = new Map<K, V>();
    for (const [k, v] of this) made.set(key(k), value(v));
    return made;
  }

  getOrInsert(key: K, value: Own<V>): View<V> {
    if (!this.has(key)) this.set(key, value);
    return this.get(key) as V;
  }

  getOrInsertComputed(key: K, make: (key: K) => V): View<V> {
    if (!this.has(key)) this.set(key, make(typeof key === "number" ? key + 0 : key));
    return this.get(key) as V;
  }

  forEach(visit: (value: V, key: K, all: Map<K, V>) => void): void {
    for (const [k, v] of this) visit(v, k, this);
  }
}

class Twice<K, C> implements Value {
  constructor(private keys: C) {}

  $next(): boolean {
    return this.keys.$next();
  }

  $cur(): [View<K>, View<K>] {
    return [this.keys.$cur(), this.keys.$cur()];
  }
}

function twice<K, C>(all: Set<K>, keys: Own<C>): Twice<K, C> {
  return new Twice<K, C>(keys);
}

export abstract class Set$more<K> {
  forEach(visit: (value: K, key: K, all: Set<K>) => void): void {
    for (const k of this) visit(k, k, this);
  }

  entries() {
    return twice(this, this.keys());
  }

  union<O>(other: O): Set<K> {
    const made = new Set<K>(this);
    sizeOf(other, "union");
    everyKey(other, k => (made.add(k), true));
    return made;
  }

  intersection<O>(other: O): Set<K> {
    const made = new Set<K>();
    if (this.size <= sizeOf(other, "intersection")) for (const k of this) other.has(k) && made.add(k);
    else everyKey(other, k => (this.has(k) && made.add(k), true));
    return made;
  }

  difference<O>(other: O): Set<K> {
    const made = new Set<K>(this);
    if (this.size <= sizeOf(other, "difference")) for (const k of this) other.has(k) && made.delete(k);
    else everyKey(other, k => (made.delete(k), true));
    return made;
  }

  symmetricDifference<O>(other: O): Set<K> {
    const made = new Set<K>(this);
    sizeOf(other, "symmetricDifference");
    everyKey(other, k => (this.has(k) ? made.delete(k) : made.add(k), true));
    return made;
  }

  isSubsetOf<O>(other: O): boolean {
    if (this.size > sizeOf(other, "isSubsetOf")) return false;
    for (const k of this) if (!other.has(k)) return false;
    return true;
  }

  isSupersetOf<O>(other: O): boolean {
    return this.size >= sizeOf(other, "isSupersetOf") && everyKey(other, k => this.has(k));
  }

  isDisjointFrom<O>(other: O): boolean {
    if (this.size > sizeOf(other, "isDisjointFrom")) return everyKey(other, k => !this.has(k));
    for (const k of this) if (other.has(k)) return false;
    return true;
  }
}

function sizeOf<O>(other: O, name: string): number {
  if (!$isDynamic(other) && $kindOf(other) !== $Kind.Record) return other.size;
  if (other === null || (typeof other !== "object" && typeof other !== "function")) throw new TypeError("Set operation expects first argument to be an object");
  const size = $numberOf(other.size);
  if (size !== size) throw new TypeError("Set operation expects first argument to have non-NaN 'size' property");
  if (size <= -1) throw new RangeError("Set operation expects first argument to have non-negative 'size' property");
  if (!$canBeCalled(other, "has")) throw new TypeError("Set.prototype." + name + " expects other.has to be callable");
  if (!$canBeCalled(other, "keys")) throw new TypeError("Set.prototype." + name + " expects other.keys to be callable");
  return Math.trunc(size);
}

function everyKey<O>(other: O, test): boolean {
  return $asMade(other, (it): boolean => {
    if ($kindOf(it) === $Kind.Record) {
      for (const k of $cursorIn(it.keys())) if (!test(k)) return false;
    } else {
      for (const k of it.keys()) if (!test(k)) return false;
    }
    return true;
  });
}
