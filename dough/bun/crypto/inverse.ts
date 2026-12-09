"use dough";
// The inverse modulo an odd number by Bernstein and Yang's division steps, which take the same time for every number.
import { add128, join128, low64, mulWideSigned, opaque, shr128, u64, wide, wrapI64, wrapU64 } from "dough";

const STEPS = 60;
const DIGIT: u64 = 0xfffffffffffffffn;

function signOf(x: u64): u64 {
  "use inline";
  return opaque(wrapU64(wrapI64(x) >> 63n));
}

/** a and b of a + 2^32 b, which have signs */
function halves(x: u64): [u64, u64] {
  "use inline";
  const low = wrapU64(wrapI64(x << 32n) >> 32n);
  return [low, wrapU64(wrapI64(x - low) >> 32n)];
}

/** Digits of 60 bits, and above them one that has the sign */
class Signed<T extends u64[]> implements Value {
  constructor(
    readonly low: T,
    readonly top: u64,
  ) {}

  static of<T extends u64[]>(a: T): Signed<T> {
    "use inline";
    const digits = a.map((x, i) => (wrapU64(x << u64(4 * i)) & DIGIT) | (i === 0 ? 0n : a[i - 1] >> u64(64 - 4 * i))) as T;
    return new Signed<T>(digits, a[a.length - 1] >> u64(64 - 4 * a.length));
  }

  get words(): T {
    "use inline";
    return this.low.map((x, i) => (x >> u64(4 * i)) | wrapU64((i + 1 < this.low.length ? this.low[i + 1] : this.top) << u64(60 - 4 * i))) as T;
  }

  /** With m added if it is negative, and then negated if `sign` says so */
  settled(sign: u64, m: Signed<T>): Signed<T> {
    const isNegative = signOf(this.top);
    const one = (x: u64, y: u64, carry: u64): u64 => wrapU64(wrapU64(wrapU64(wrapU64(x + (y & isNegative)) ^ sign) - sign) + carry);
    let carry: u64 = 0n;
    const low = this.low.map((x, i) => {
      const sum = one(x, m.low[i], carry);
      carry = wrapU64(wrapI64(sum) >> 60n);
      return sum & DIGIT;
    }) as T;
    return new Signed<T>(low, one(this.top, m.top, carry));
  }
}

/** (x a + y b + z c) / 2^60, which leaves nothing over */
function mixed<T extends u64[]>(x: u64, a: Signed<T>, y: u64, b: Signed<T>, hasThird: boolean, z: u64, c: Signed<T>): Signed<T> {
  "use inline";
  let sum = wide(0n);
  const step = (p: u64, q: u64, r: u64): u64 => {
    "use inline";
    sum = add128(add128(sum, mulWideSigned(x, p)), mulWideSigned(y, q));
    if (hasThird) sum = add128(sum, mulWideSigned(z, r));
    const digit = low64(sum) & DIGIT;
    sum = join128(shr128(sum, 60), wrapU64(wrapI64(shr128(sum, 64)) >> 60n));
    return digit;
  };
  step(a.low[0], b.low[0], c.low[0]);
  const low = a.low.map((_, i) => (i + 1 < a.low.length ? step(a.low[i + 1], b.low[i + 1], c.low[i + 1]) : step(a.top, b.top, c.top))) as T;
  return new Signed<T>(low, low64(sum));
}

/** by / a modulo `modulus`. Both are less than it, `factor` is -1/modulus modulo 2^64, and zero gives zero. */
export function quotient<T extends u64[], D>(cpu: D, by: T, a: T, modulus: T, factor: u64): T {
  const m = Signed.of<T>(modulus);
  let f = m, g = Signed.of<T>(a), d = new Signed<T>(a.map(_ => 0n as u64) as T, 0n), e = Signed.of<T>(by);
  let eta: u64 = 0xffffffffffffffffn;
  for (let left = ((a.length * 9437) >> 6) + 1; left > 0; left -= STEPS) {
    let x = f.low[0] | wrapU64(f.low[1] << 60n), y = g.low[0] | wrapU64(g.low[1] << 60n);
    let u: u64 = 1n, v: u64 = 0n, q: u64 = 0n, r: u64 = 1n;
    for (let half = 0; half < 2; half++) {
      let first: u64 = 1n, second: u64 = 1n << 32n;
      for (let i = 0; i < STEPS / 2; i++) {
        const isAhead = signOf(eta), isOdd = opaque(wrapU64(0n - (y & 1n)));
        const swaps = isAhead & isOdd;
        const nextX = x ^ ((x ^ y) & swaps), nextFirst = first ^ ((first ^ second) & swaps);
        eta = wrapU64((eta ^ swaps) - 1n);
        y = wrapU64(y + (wrapU64((x ^ isAhead) - isAhead) & isOdd)) >> 1n;
        second = wrapU64(second + (wrapU64((first ^ isAhead) - isAhead) & isOdd));
        x = nextX;
        first = wrapU64(nextFirst << 1n);
      }
      const [a, b] = halves(first), [c, h] = halves(second);
      [u, v, q, r] = [wrapU64(a * u + b * q), wrapU64(a * v + b * r), wrapU64(c * u + h * q), wrapU64(c * v + h * r)];
    }
    const dSign = signOf(d.top), eSign = signOf(e.top);
    const forD = wrapU64((u & dSign) + (v & eSign)), forE = wrapU64((q & dSign) + (r & eSign));
    const overD = wrapU64(forD - wrapU64(u * d.low[0] + v * e.low[0]) * factor) & DIGIT;
    const overE = wrapU64(forE - wrapU64(q * d.low[0] + r * e.low[0]) * factor) & DIGIT;
    const nextF = mixed<T>(u, f, v, g, false, 0n, m), nextD = mixed<T>(u, d, v, e, true, wrapU64(forD - overD), m);
    g = mixed<T>(q, f, r, g, false, 0n, m);
    e = mixed<T>(q, d, r, e, true, wrapU64(forE - overE), m);
    f = nextF;
    d = nextD;
  }
  return d.settled(signOf(f.top), m).settled(0n, m).words;
}
