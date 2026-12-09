// Annotations. The compiler checks each one instead of trusting it, and under plain Bun they are ordinary functions.

type Scoped = <T>(body: () => T) => T;
const compiler: { region: Scoped; noHeap: Scoped } | undefined = (globalThis as any).__annotations;

/**
 * Objects created during `body` that provably do not outlive it are bump-allocated, are not reference counted,
 * may form cycles, and are freed together when it returns. Everything else is managed as usual.
 */
export const region: Scoped = compiler?.region ?? (body => body());

/** Fails the build if `body` may allocate or grow an object, array or string, other than to throw. */
export const noHeap: Scoped = compiler?.noHeap ?? (body => body());

/** Checks that `x` is a 32-bit integer, which lets whatever stores it use four bytes. */
export function i32(x: number | undefined): number {
  const n = x! | 0;
  if (n !== x) throw new RangeError("not an i32");
  return n;
}

/** Checks that `x` is present, which keeps the `undefined` of an out-of-bounds read from spreading. */
export function must<T>(x: T | null | undefined): T {
  if (x == null) throw new TypeError("missing value");
  return x;
}
