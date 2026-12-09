export type JS = unknown;
export const MAX_STRING_LENGTH = 2147483647;

export function throwType(message: string): never {
  throw new TypeError(message);
}

export function throwRange(message: string): never {
  throw new RangeError(message);
}

export function throwSyntax(message: string): never {
  throw new SyntaxError(message);
}

export function describe<T>(x: T): string {
  return $textOf(x);
}

export function toPrimitive(x: unknown, hint: string): unknown {
  return x;
}
