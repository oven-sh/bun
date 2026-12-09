export abstract class Number$more {
  static readonly POSITIVE_INFINITY: number = Infinity;
  static readonly NEGATIVE_INFINITY: number = -Infinity;
  static readonly NaN: number = NaN;

  static $call<T>(x: T): number {
    return $numberOf(x);
  }

  static parseInt(s: string, radix?: int): number {
    return parseInt(s, radix);
  }

  static parseFloat(s: string): number {
    return parseFloat(s);
  }

  static isInteger<T>(x: T): boolean {
    return typeof x === "number" && x - x === 0 && Math.trunc(x) === x;
  }

  static isSafeInteger<T>(x: T): boolean {
    return typeof x === "number" && Math.abs(x) <= 9007199254740991 && Math.trunc(x) === x;
  }

  static isNaN<T>(x: T): boolean {
    return typeof x === "number" && x !== x;
  }

  static isFinite<T>(x: T): boolean {
    return typeof x === "number" && x - x === 0;
  }

  toString$1(radix: int = 10): string {
    if (radix < 2 || radix > 36) notBetween("toString() radix", "2 and 36");
    return this.$$toString(radix);
  }

  toFixed(places: int = 0): string {
    if (places < 0 || places > 100) notBetween("toFixed()", "0 and 100");
    return this.$$toFixed(places);
  }

  toExponential(places?: int): string {
    if (!isFinite(this)) return $str(this);
    if (places !== undefined && (places < 0 || places > 100)) notBetween("toExponential()", "0 and 100");
    return this.$$toExponential(places);
  }

  toPrecision(count?: int): string {
    if (count === undefined || !isFinite(this)) return $str(this);
    if (count < 1 || count > 100) notBetween("toPrecision()", "1 and 100");
    return this.$$toPrecision(count);
  }
}

function notBetween(what: string, bounds: string): never {
  throw new RangeError(what + " argument must be between " + bounds);
}

/** -1 if no list has such a place */
export function $placeInList(x: number): i32 {
  "use inline";
  const whole = x | 0;
  return whole === x ? whole : -1;
}

export function $numberInAny(x: unknown): number {
  "use inline";
  return typeof x === "number" ? x : $plus(x);
}

/** Bun takes `false` for less. */
export function $orderSaidBy<T>(x: T): number {
  return $asMade(x, (it): number => (typeof it === "boolean" ? (it ? 1 : -1) : $numberOf(it)));
}

export function $lessForFalse(x: unknown): unknown {
  return x === false ? -1 : x;
}

export function $numberOf<T>(x: T): number {
  return $asMade(x, (it): number => {
    if ($kindOf(it) === $Kind.Foreign) return $numberOfAny(it);
    if (it === undefined) return NaN;
    if (it === null) return 0;
    if (typeof it === "boolean") return it ? 1 : 0;
    if (typeof it === "number" || typeof it === "string") return $toNumber(it);
    if (typeof it === "symbol") throw new TypeError("Cannot convert a symbol to a number");
    if ($hasMember(it, "$shape")) return $numberOf($primitiveFor(it, "number"));
    if ($kindOf(it) === $Kind.Function && $isUntyped()) return $numberOf($primitiveOfHeld(it, "number"));
    if ($isUntyped() && typeof it === "symbol") throw new TypeError("Cannot convert a symbol to a number");
    if ($isUntyped() && typeof it !== "bigint" && $methodAside(it, "@@toPrimitive") !== undefined) return $numberOf($plainly($call1($methodAside(it, "@@toPrimitive"), it, "number")));
    if ($isUntyped() && typeof it !== "bigint" && $methodAside(it, "valueOf") !== undefined) return $numberOf($plainly($call0($methodAside(it, "valueOf"), it)));
    if ($hasMember(it, "$number")) return it.$number();
    if ($hasMember(it, "@@toPrimitive")) return $numberOf($plainly(it[Symbol.toPrimitive]("number")));
    if ($kindOf(it) === $Kind.Record) return $methodIn(it, "valueOf") === undefined ? $toNumber($textOf(it)) : $numberOf($plainly($methodIn(it, "valueOf").call(it)));
    if ($kindOf(it) !== $Kind.Record && "valueOf" in it) {
      const value = it.valueOf();
      if (value === null || typeof value !== "object") return $numberOf($plainly(value));
    }
    return $toNumber($textOf(it));
  }, "Function Record Error $number @@toPrimitive valueOf", (): number => $numberOf($primitiveBeside(x, "number")));
}

export function $placeIfGiven(x: unknown): int | undefined {
  return x === undefined ? undefined : $integerOf($numberOf(x));
}

export function $withoutSign(x: unknown): unknown {
  return x === 0 ? 0 : x;
}

export function $textIfGiven(x: unknown): string | undefined {
  return x === undefined ? undefined : $textOf(x);
}

declare function $hasBigInts(): boolean;

export function $plus<T>(x: T): number {
  if (typeof x === "bigint") throw new TypeError("Conversion from 'BigInt' to 'number' is not allowed.");
  if ($isUntyped() && $hasBigInts() && typeof x === "object" && x !== null && $mayBeAnything(x)) return $plus<unknown>($numericOf(x));
  return $numberOf(x);
}

/** What an object gives for itself */
export function $plainly<T>(x: T): T {
  if (!$isDynamic(x) && typeof x === "bigint") $refuse("It is not known whether this may become a number");
  check(x == null || isPlain(x));
  return x;
}

function isPlain<T>(x: T): boolean {
  return typeof x === "number" || typeof x === "string" || typeof x === "boolean";
}

function plainNumber<T>(x: T): number {
  return typeof x === "number" || typeof x === "string" ? $toNumber(x) : x === true ? 1 : 0;
}

/** `Object(x) === x` */
export function $$isObject<T>(x: T): boolean {
  return x !== null && (typeof x === "object" || typeof x === "function");
}

/** `==` */
export function $looselyEquals<A, B>(a: A, b: B): boolean {
  if (a == null || b == null) return a == null && b == null;
  if (typeof a === typeof b) return a === b;
  if (isPlain(a) && isPlain(b)) return plainNumber(a) === plainNumber(b);
  if ($$isObject(a) !== $$isObject(b)) return $$isObject(a) ? $looselyEquals($primitiveOf(a), b) : $looselyEquals(a, $primitiveOf(b));
  if (typeof a === "symbol" || typeof b === "symbol") return false;
  if (typeof a !== "bigint" && typeof b !== "bigint") return false;
  return $isGuest() ? $areAlike(a, b) : $bigOrder(a, b) === 0;
}

/** `ToPrimitive` without a hint */
export function $primitiveOf<T>(x: T) {
  return $asMade(x, (it): unknown => {
    if ($kindOf(it) === $Kind.Primitive) return it;
    if ($kindOf(it) === $Kind.Foreign) return $primitiveOfAny(it);
    if ($hasMember(it, "$shape")) return $primitiveFor(it, "default");
    if ($kindOf(it) === $Kind.Function && $isUntyped()) return $primitiveOfHeld(it, "default");
    if ($isUntyped() && $methodAside(it, "@@toPrimitive") !== undefined) return $plainly($call1($methodAside(it, "@@toPrimitive"), it, "default"));
    if ($isUntyped() && $methodAside(it, "valueOf") !== undefined && $classNameOf(it) !== "Date") return $plainly($call0($methodAside(it, "valueOf"), it));
    if ($hasMember(it, "@@toPrimitive")) return $plainly(it[Symbol.toPrimitive]("default"));
    if ($kindOf(it) === $Kind.Record) return $methodIn(it, "valueOf") === undefined ? $textOf(it) : $plainly($methodIn(it, "valueOf").call(it));
    if ($hasMember(it, "valueOf") && !$hasMember(it, "$primitive")) return $plainly(it.valueOf());
    return $textOf(it);
  }, "Function Record Error Date @@toPrimitive valueOf", (): unknown => $primitiveBeside(x, "default"));
}

export function $numbersIn(list): number[] {
  const all: number[] = [];
  for (const x of list) all.push($numberOf(x));
  return all;
}

declare function $mayBeAnything(x): boolean;
