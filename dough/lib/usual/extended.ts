/** What a class of the program extends in place of `Map` */
export class $MapBelow<K = unknown, V = unknown> {
  readonly $all: $Shared<Map<K, V>> = new Map<K, V>();

  constructor(from?) {
    $mustBeShared<V>();
    if (from != null) for (const entry of from) this.set(entry[0], entry[1]);
  }

  private $hasMore(): void {}

  get [Symbol.toStringTag](): string {
    return "Map";
  }

  get size(): number {
    return this.$all.size;
  }

  has(key: K): boolean {
    return this.$all.has(key);
  }

  get(key: K): V | undefined {
    return this.$all.get(key);
  }

  set(key: K, value: V): this {
    this.$all.set(key, value);
    return this;
  }

  delete(key: K): boolean {
    return this.$all.delete(key);
  }

  clear(): void {
    this.$all.clear();
  }

  getOrInsert(key: K, value: V): V {
    return this.$all.getOrInsert(key, value);
  }

  getOrInsertComputed(key: K, make: (key: K) => V): V {
    return this.$all.getOrInsertComputed(key, make);
  }

  forEach(visit: (value: V, key: K, all: $MapBelow<K, V>) => void): void {
    for (const [k, v] of this.$all) visit(v, k, this);
  }

  keys(): Generator<K> {
    return $lastingKeys<K, $Shared<Map<K, V>>>(this.$all);
  }

  values(): Generator<V> {
    return $lastingValues<V, $Shared<Map<K, V>>>(this.$all);
  }

  entries(): Generator<$Placed<[K, V]>> {
    return $lastingEntries<$Placed<[K, V]>, $Shared<Map<K, V>>>(this.$all);
  }

  [Symbol.iterator](): Generator<$Placed<[K, V]>> {
    return $lastingEntries<$Placed<[K, V]>, $Shared<Map<K, V>>>(this.$all);
  }
}

/** Likewise for `Set` */
export class $SetBelow<K = unknown> {
  readonly $all: $Shared<Set<K>> = new Set<K>();

  constructor(from?) {
    if (from != null) for (const key of from) this.add(key);
  }

  private $hasMore(): void {}

  get [Symbol.toStringTag](): string {
    return "Set";
  }

  get size(): number {
    return this.$all.size;
  }

  has(key: K): boolean {
    return this.$all.has(key);
  }

  add(key: K): this {
    this.$all.add(key);
    return this;
  }

  delete(key: K): boolean {
    return this.$all.delete(key);
  }

  clear(): void {
    this.$all.clear();
  }

  forEach(visit: (value: K, key: K, all: $SetBelow<K>) => void): void {
    for (const key of this.$all) visit(key, key, this);
  }

  keys(): Generator<K> {
    return $lastingValues<K, $Shared<Set<K>>>(this.$all);
  }

  values(): Generator<K> {
    return $lastingValues<K, $Shared<Set<K>>>(this.$all);
  }

  [Symbol.iterator](): Generator<K> {
    return $lastingValues<K, $Shared<Set<K>>>(this.$all);
  }
}
