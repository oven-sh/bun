import { Arith, asIntN, asUintN, bigFromI64, bigFromInt, bigFromNumber, bigFromU64, bigFromString, bigOp, bigToString, compareBigs } from "./engine-bigint.ts";
import { compareBigToNumber, complementBig, JSBigInt, parseBigInt } from "./engine-bigint.ts";

export { JSBigInt as $Big };

export function $bigOfInt(x: int): JSBigInt {
  return bigFromInt(x);
}

export function $bigOfText(literal: string): JSBigInt {
  return literal.startsWith("-") ? parseBigInt(literal.slice(1)).negated() : parseBigInt(literal);
}

// By the numbers of the operators in compiler/ir.ts

export function $big0(a: JSBigInt, b: JSBigInt): JSBigInt {
  return bigOp(Arith.Add, a, b);
}

export function $big1(a: JSBigInt, b: JSBigInt): JSBigInt {
  return bigOp(Arith.Sub, a, b);
}

export function $big2(a: JSBigInt, b: JSBigInt): JSBigInt {
  return bigOp(Arith.Mul, a, b);
}

export function $big3(a: JSBigInt, b: JSBigInt): JSBigInt {
  return bigOp(Arith.Div, a, b);
}

export function $big4(a: JSBigInt, b: JSBigInt): JSBigInt {
  return bigOp(Arith.Mod, a, b);
}

export function $big5(a: JSBigInt, b: JSBigInt): JSBigInt {
  return bigOp(Arith.Pow, a, b);
}

export function $big6(a: JSBigInt, b: JSBigInt): JSBigInt {
  return bigOp(Arith.And, a, b);
}

export function $big7(a: JSBigInt, b: JSBigInt): JSBigInt {
  return bigOp(Arith.Or, a, b);
}

export function $big8(a: JSBigInt, b: JSBigInt): JSBigInt {
  return bigOp(Arith.Xor, a, b);
}

export function $big9(a: JSBigInt, b: JSBigInt): JSBigInt {
  return bigOp(Arith.Shl, a, b);
}

export function $big10(a: JSBigInt, b: JSBigInt): JSBigInt {
  return bigOp(Arith.Shr, a, b);
}

export function $big11(a: JSBigInt, b: JSBigInt): JSBigInt {
  return bigOp(Arith.UShr, a, b);
}

export function $bigOrder<A, B>(a: A, b: B): number {
  if (typeof a === "bigint" && typeof b === "bigint") return compareBigs(a, b);
  if (typeof a === "bigint" && typeof b === "number") return compareBigToNumber(a, b);
  if (typeof a === "number" && typeof b === "bigint") return -compareBigToNumber(b, a);
  if (typeof a === "number" && typeof b === "number") return a < b ? -1 : a > b ? 1 : a === b ? 0 : NaN;
  if (typeof a === "string" && typeof b === "string") return $compare(a, b);
  if (typeof a === "string" && typeof b === "bigint") return -$bigOrder(b, a);
  if (typeof a !== "bigint" || typeof b !== "string") return typeof a === "bigint" ? compareBigToNumber(a, $numberOf(b)) : typeof b === "bigint" ? -compareBigToNumber(b, $numberOf(a)) : $bigOrder($numberOf(a), $numberOf(b));
  const other = bigFromString(b);
  return other === null ? NaN : compareBigs(a, other);
}

export function $bigEquals(a: JSBigInt, b: JSBigInt): boolean {
  return compareBigs(a, b) === 0;
}

export function $bigNegated(a: JSBigInt): JSBigInt {
  return a.negated();
}

export function $bigComplement(a: JSBigInt): JSBigInt {
  return complementBig(a);
}

export function $wordOfBig(a: JSBigInt): u64 {
  return a.low64();
}

export function $signedWordOfBig(a: JSBigInt): i64 {
  return wrapI64(a.low64());
}

export function $wordFor(a: JSBigInt): u64 {
  check(a.fits64(false));
  return a.low64();
}

export function $signedWordFor(a: JSBigInt): i64 {
  check(a.fits64(true));
  return wrapI64(a.low64());
}

export function $bigOfWord(x: u64): JSBigInt {
  return bigFromU64(x);
}

export function $bigOfSignedWord(x: i64): JSBigInt {
  return bigFromI64(wrapU64(x));
}

export function $isNotZero(a: JSBigInt): boolean {
  return !a.isZero();
}

export function $truthOfAny(x: unknown): boolean {
  return x instanceof JSBigInt ? !x.isZero() : $truthy(x);
}

export abstract class JSBigInt$more {
  toString$0(): string {
    return bigToString(this, 10);
  }

  toString$1(radix: int = 10): string {
    if (radix < 2 || radix > 36) throw new RangeError("toString() radix argument must be between 2 and 36");
    return bigToString(this, Math.max(radix, 2));
  }

  valueOf(): JSBigInt {
    return this;
  }

  $number(): number {
    return this.toNumber();
  }
}

export abstract class BigInt {
  static $call<T>(x: T): JSBigInt {
    return $asMade(x, (it): JSBigInt => {
      if (typeof it === "bigint") return it;
      if (typeof it === "boolean") return bigFromInt(it ? 1 : 0);
      if (typeof it === "number") {
        if (it - it !== 0 || Math.trunc(it) !== it) throw new RangeError("Not an integer");
        return bigFromNumber(it);
      }
      if ($hasMember(it, "$number")) return BigInt(it.$number());
      if ($kindOf(it) !== $Kind.Primitive && typeof it !== "symbol") return BigInt($primitiveOf(it));
      if (typeof it !== "string") throw new TypeError("Invalid argument type in ToBigInt operation");
      const made = bigFromString(it);
      if (made === null) throw new SyntaxError("Failed to parse String to BigInt");
      return made;
    }, "$number", (): JSBigInt => BigInt($primitiveOf(x)));
  }

  static asIntN(bits: int, a: JSBigInt): JSBigInt {
    if (bits < 0) throw new RangeError("number of bits cannot be negative");
    return asIntN(bits, a);
  }

  static asUintN(bits: int, a: JSBigInt): JSBigInt {
    if (bits < 0) throw new RangeError("number of bits cannot be negative");
    return asUintN(bits, a);
  }
}
