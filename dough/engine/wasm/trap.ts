"use dough";

/** WebAssembly cannot catch it. */
export class Trap {
  constructor(readonly message: string) {}
}

export function trap(message: string): never {
  "use cold";
  throw new Trap(message);
}

export function outOfBounds(): never {
  "use cold";
  trap("Out of bounds memory access");
}

export function unreachable(): never {
  "use cold";
  trap("Unreachable code should not be executed");
}

export function exhausted(): never {
  "use cold";
  trap("Maximum call stack size exceeded");
}

export function badCall(): never {
  "use cold";
  trap("call_indirect to a signature that does not match");
}
