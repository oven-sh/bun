// Real numbers as fixed-point BigInts, for making tables and for measuring errors.
export class Reals {
  readonly one: bigint;
  readonly pi: bigint;
  readonly ln2: bigint;
  constructor(readonly bits: bigint) {
    this.one = 1n << bits;
    this.pi = 16n * this.series(this.one / 5n, -1n) - 4n * this.series(this.one / 239n, -1n);
    this.ln2 = 2n * this.series(this.one / 3n, 1n);
  }
  mul = (a: bigint, b: bigint) => (a * b) >> this.bits;
  div = (a: bigint, b: bigint) => (a << this.bits) / b;
  /** x + s x^3 / 3 + x^5 / 5 + ...: atan or atanh */
  series(x: bigint, s: bigint): bigint {
    if (x < 0n) return -this.series(-x, s);
    const square = this.mul(x, x);
    let sum = 0n;
    for (let term = x, k = 1n, sign = 1n; term !== 0n; term = this.mul(term, square), k += 2n, sign *= s) sum += (sign * term) / k;
    return sum;
  }
  of(x: number): bigint {
    const bits = new BigUint64Array(new Float64Array([x]).buffer)[0];
    const biased = (bits >> 52n) & 2047n;
    const m = (bits & 0xfffffffffffffn) | (biased === 0n ? 0n : 1n << 52n);
    const e = (biased === 0n ? 1n : biased) - 1075n + this.bits;
    return (x < 0 ? -1n : 1n) * (e >= 0n ? m << e : m >> -e);
  }
  /** Rounded to `digits` bits. */
  toNumber(a: bigint, digits = 53): number {
    if (a < 0n) return -this.toNumber(-a, digits);
    const drop = BigInt(Math.max(a.toString(2).length - digits, 0));
    const m = drop === 0n ? a : (a + (1n << (drop - 1n))) >> drop;
    const e = Number(drop - this.bits);
    return Number(m) * 2 ** (e >> 1) * 2 ** (e - (e >> 1));
  }
  sqrt(a: bigint): bigint {
    const n = a << this.bits;
    if (n === 0n) return 0n;
    let x = 1n << BigInt((n.toString(2).length + 1) >> 1);
    for (let next = (x + n / x) >> 1n; next < x; next = (x + n / x) >> 1n) x = next;
    return x;
  }
  cbrt(a: bigint): bigint {
    if (a <= 0n) return a === 0n ? 0n : -this.cbrt(-a);
    const n = a << (2n * this.bits);
    let x = 1n << BigInt(Math.ceil(n.toString(2).length / 3));
    for (let next = (2n * x + n / (x * x)) / 3n; next < x; next = (2n * x + n / (x * x)) / 3n) x = next;
    return x;
  }
  exp(x: bigint): bigint {
    const k = x / this.ln2;
    const r = x - k * this.ln2;
    let y = this.one;
    for (let term = r, n = 2n; term !== 0n && term !== -1n; term = this.mul(term, r) / n, n++) y += term;
    return k >= 0n ? y << k : y >> -k;
  }
  log(x: bigint): bigint {
    const k = BigInt(x.toString(2).length) - this.bits - (x < this.one ? 0n : 1n);
    const m = k >= 0n ? x >> k : x << -k;
    return k * this.ln2 + 2n * this.series(this.div(m - this.one, m + this.one), 1n);
  }
  sin(x: bigint): bigint {
    const r = x % (2n * this.pi);
    const square = this.mul(r, r);
    let sum = 0n;
    for (let term = r, k = 2n; term !== 0n && term !== -1n; term = -this.mul(term, square) / (k * (k + 1n)), k += 2n) sum += term;
    return sum;
  }
  cos = (x: bigint) => this.sin((x % (2n * this.pi)) + this.pi / 2n);
  atan(x: bigint): bigint {
    if (x < 0n) return -this.atan(-x);
    if (x > this.one) return this.pi / 2n - this.atan(this.div(this.one, x));
    let y = x;
    for (let i = 0; i < 3; i++) y = this.div(y, this.one + this.sqrt(this.one + this.mul(y, y)));
    return 8n * this.series(y, -1n);
  }
  atan2(y: bigint, x: bigint): bigint {
    if (x === 0n) return y < 0n ? -this.pi / 2n : this.pi / 2n;
    return this.atan(this.div(y, x)) + (x > 0n ? 0n : y < 0n ? -this.pi : this.pi);
  }
}
