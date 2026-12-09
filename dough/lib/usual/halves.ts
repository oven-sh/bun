import { $toHalf } from "./math-more.ts";

function bitsOfHalf(x: number): int {
  const half = $toHalf(x), size = Math.abs(half), sign = half < 0 || Object.is(half, -0) ? 0x8000 : 0;
  if (half !== half) return 0x7e00;
  if (size === Infinity) return sign | 0x7c00;
  if (size < 2 ** -14) return sign | ((size * 2 ** 24) | 0);
  let power = -14;
  while (size >= 2 ** (power + 1)) power++;
  return sign | ((power + 15) << 10) | (((size / 2 ** power - 1) * 1024) | 0);
}

function halfOf(bits: int): number {
  const power = (bits >> 10) & 31, rest = bits & 1023, size = power === 0 ? rest * 2 ** -24 : power < 31 ? (1 + rest / 1024) * 2 ** (power - 15) : rest === 0 ? Infinity : NaN;
  return bits >= 0x8000 ? size * -1 : size;
}

export abstract class DataView$halves {
  getFloat16(at: int, isLittle: boolean = false): number {
    return halfOf(this.getUint16(at, isLittle));
  }

  setFloat16(at: int, x: number, isLittle: boolean = false): void {
    this.setUint16(at, bitsOfHalf(x), isLittle);
  }
}
