// For guests: BigInts are those of JavaScript

export function $bigOfInt(x: int): bigint {
  return $H.bigOfI64(i64(x)) as bigint;
}

export function $bigOfText(literal: string): bigint {
  return literal.startsWith("-") ? $bigNegated($bigOfText(literal.slice(1))) : ($global("BigInt")(literal) as bigint);
}

export function $big0(a: bigint, b: bigint): bigint {
  return op0(a, b) as bigint;
}

export function $big1(a: bigint, b: bigint): bigint {
  return op1(a, b) as bigint;
}

export function $big2(a: bigint, b: bigint): bigint {
  return op2(a, b) as bigint;
}

export function $big3(a: bigint, b: bigint): bigint {
  return op3(a, b) as bigint;
}

export function $big4(a: bigint, b: bigint): bigint {
  return op4(a, b) as bigint;
}

export function $big5(a: bigint, b: bigint): bigint {
  return op5(a, b) as bigint;
}

export function $big6(a: bigint, b: bigint): bigint {
  return op6(a, b) as bigint;
}

export function $big7(a: bigint, b: bigint): bigint {
  return op7(a, b) as bigint;
}

export function $big8(a: bigint, b: bigint): bigint {
  return op8(a, b) as bigint;
}

export function $big9(a: bigint, b: bigint): bigint {
  return op9(a, b) as bigint;
}

export function $big10(a: bigint, b: bigint): bigint {
  return op10(a, b) as bigint;
}

export function $big11(a: bigint, b: bigint): bigint {
  return op11(a, b) as bigint;
}

export function $bigOrder(a: unknown, b: unknown): number {
  return $H.compare(a, b);
}

export function $bigEquals(a: bigint, b: bigint): boolean {
  return $H.areSame(a, b);
}

export function $bigNegated(a: bigint): bigint {
  return $H.negate(a) as bigint;
}

export function $bigComplement(a: bigint): bigint {
  return $H.complement(a) as bigint;
}

export function $isNotZero(a: bigint): boolean {
  return $H.isTruthy(a);
}

export function $wordOfBig(a: bigint): u64 {
  return $H.wordOf(a);
}

export abstract class BigInt$js {
  static $call(x: unknown): bigint {
    return $global("BigInt")(x) as bigint;
  }
}
