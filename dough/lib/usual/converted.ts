declare function $reformed<T>(x: unknown): T;

export function $converted<T>(x: unknown): T {
  stackGuard();
  return $reformed<T>(x);
}

export function $convertedItems<T>(from: unknown[]): T[] {
  return from.map(x => $converted<T>(x));
}

export function $convertedValues<V>(from: $Record<unknown>): $Record<V> {
  const made = new $Record<V>();
  from.$each((key, value) => made.$set(key, $converted<V>(value)));
  return made;
}

export function $mustBeAtMost(list: unknown[], length: int): void {
  check(list.length <= length);
}
