export abstract class Teller<K, V> {
  abstract put(key: K, value: V): void;
  abstract take(key: K): void;
  abstract clear(): void;
  abstract freeze(): void;
}

export type Mirror<K, V> = Teller<K, V> | undefined;
