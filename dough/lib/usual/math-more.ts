export function $toHalf(x: number): number {
  const size = Math.abs(x);
  if (!(size < 65520)) return size === size ? x * Infinity : NaN;
  if (size === 0) return x;
  let step = 2 ** -24;
  while (size >= step * 2048) step *= 2;
  // The sum rounds to even.
  const rounded = (size / step + 2 ** 52 - 2 ** 52) * step;
  return x < 0 ? -rounded : rounded;
}

/** Parts that do not overlap, the smallest first. It traps if one on the way is too large. */
function addTo(parts: number[], value: number): void {
  let x = value, used = 0;
  for (let i = 0; i < parts.length; i++) {
    const y = parts[i], isLess = Math.abs(x) < Math.abs(y), high = x + y, low = isLess ? x - (high - y) : y - (high - x);
    check(Math.abs(high) < Infinity);
    if (low !== 0) parts[used++] = low;
    x = high;
  }
  parts.length = used;
  parts.push(x);
}

export abstract class Math$rare {
  static f16round(x: number): number {
    return $toHalf(x);
  }

  static sumPrecise<T>(all: T): number {
    const parts: number[] = [];
    let odd = 0.0, isAllMinusZero = true;
    for (const item of all) {
      if (typeof item !== "number") throw new TypeError("Math.sumPrecise was passed a non-number");
      isAllMinusZero &&= Object.is(item, -0);
      if (Math.abs(item) < Infinity) addTo(parts, item);
      else odd += item;
    }
    if (odd !== 0) return odd;
    if (isAllMinusZero) return -0;
    let n = parts.length - 1, high = parts[n], low = 0.0;
    while (n > 0 && low === 0) {
      const x = high, y = parts[--n];
      high = x + y;
      low = y - (high - x);
    }
    const isHalf = n > 0 && low !== 0 && low < 0 === parts[n - 1] < 0 && high + low * 2 - high === low * 2;
    return 0 + (isHalf ? high + low * 2 : high);
  }
}
