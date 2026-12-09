import { $bigAsked, $wholeAsked } from "./asked.ts";
import { $CodedRangeError } from "./coded.ts";
import { bigFromI64, bigFromU64, JSBigInt } from "./engine-bigint.ts";

export abstract class DataView$big {
  getBigUint64(at: int, isLittle: boolean = false): JSBigInt {
    return bigFromU64(this.$word(at, isLittle));
  }

  getBigInt64(at: int, isLittle: boolean = false): JSBigInt {
    return bigFromI64(this.$word(at, isLittle));
  }

  setBigUint64(at: int, x: JSBigInt, isLittle: boolean = false): void {
    this.$putWord(at, x.low64(), isLittle);
  }

  setBigInt64(at: int, x: JSBigInt, isLittle: boolean = false): void {
    this.$putWord(at, x.low64(), isLittle);
  }
}

function wordOf(x: JSBigInt, isSigned: boolean): u64 {
  if (x.fits64(isSigned)) return x.low64();
  const digits = x.toString(10), groups: string[] = [], first = x.isNegative ? 1 : 0;
  let end = digits.length;
  for (; end - 3 > first && x.bitLength() > 32; end -= 3) groups.unshift(digits.slice(end - 3, end));
  const range = isSigned ? ">= -(2n ** 63n) and < 2n ** 63n" : ">= 0n and < 2n ** 64n";
  throw new $CodedRangeError("ERR_OUT_OF_RANGE", 'The value of "value" is out of range. It must be ' + range + ". Received " + [digits.slice(0, end), ...groups].join("_") + "n");
}

export abstract class Buffer$big {
  readBigUInt64LE($offset: int = 0): JSBigInt {
    return bigFromU64(this.$word($offset, 8, true));
  }

  writeBigUInt64LE($value: JSBigInt, $offset: int = 0): int {
    return this.$putWord($offset, 8, true, wordOf($value, false));
  }

  readBigUint64LE($offset: int = 0): JSBigInt {
    return bigFromU64(this.$word($offset, 8, true));
  }

  writeBigUint64LE($value: JSBigInt, $offset: int = 0): int {
    return this.$putWord($offset, 8, true, wordOf($value, false));
  }

  readBigInt64LE($offset: int = 0): JSBigInt {
    return bigFromI64(this.$word($offset, 8, true));
  }

  writeBigInt64LE($value: JSBigInt, $offset: int = 0): int {
    return this.$putWord($offset, 8, true, wordOf($value, true));
  }

  readBigUInt64BE($offset: int = 0): JSBigInt {
    return bigFromU64(this.$word($offset, 8, false));
  }

  writeBigUInt64BE($value: JSBigInt, $offset: int = 0): int {
    return this.$putWord($offset, 8, false, wordOf($value, false));
  }

  readBigUint64BE($offset: int = 0): JSBigInt {
    return bigFromU64(this.$word($offset, 8, false));
  }

  writeBigUint64BE($value: JSBigInt, $offset: int = 0): int {
    return this.$putWord($offset, 8, false, wordOf($value, false));
  }

  readBigInt64BE($offset: int = 0): JSBigInt {
    return bigFromI64(this.$word($offset, 8, false));
  }

  writeBigInt64BE($value: JSBigInt, $offset: int = 0): int {
    return this.$putWord($offset, 8, false, wordOf($value, true));
  }
}
