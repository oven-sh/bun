// varints, rationals, powers modulo, digits in any base
function encode(n) {
  const out = [];
  n = BigInt(n);
  do {
    let b = Number(n & 0x7fn);
    n >>= 7n;
    if (n) b |= 0x80;
    out.push(b);
  } while (n);
  return out;
}
function decode(bytes, at = 0) {
  let r = 0n,
    s = 0n,
    i = at;
  for (;;) {
    if (i >= bytes.length) throw new RangeError("cut at " + i);
    const b = bytes[i++];
    r |= BigInt(b & 0x7f) << s;
    s += 7n;
    if (!(b & 0x80)) return { value: r, next: i };
  }
}
const zigzag = n => (n < 0n ? (-n << 1n) - 1n : n << 1n),
  unzigzag = n => (n & 1n ? -((n + 1n) >> 1n) : n >> 1n);
function gcd(a, b) {
  if (a < 0n) a = -a;
  if (b < 0n) b = -b;
  while (b) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}
class Rational {
  constructor(n, d = 1n) {
    n = BigInt(n);
    d = BigInt(d);
    if (d === 0n) throw new RangeError("division by zero");
    if (d < 0n) {
      n = -n;
      d = -d;
    }
    const g = gcd(n, d) || 1n;
    this.n = n / g;
    this.d = d / g;
  }
  plus(o) {
    return new Rational(this.n * o.d + o.n * this.d, this.d * o.d);
  }
  times(o) {
    return new Rational(this.n * o.n, this.d * o.d);
  }
  over(o) {
    return new Rational(this.n * o.d, this.d * o.n);
  }
  compare(o) {
    const x = this.n * o.d - o.n * this.d;
    return x < 0n ? -1 : x > 0n ? 1 : 0;
  }
  toString() {
    return this.d === 1n ? String(this.n) : this.n + "/" + this.d;
  }
  decimals(k) {
    let r = this.n < 0n ? -this.n : this.n,
      s = (this.n < 0n ? "-" : "") + r / this.d + ".";
    r %= this.d;
    for (let i = 0; i < k; i++) {
      r *= 10n;
      s += r / this.d;
      r %= this.d;
    }
    return s;
  }
  valueOf() {
    return Number(this.n) / Number(this.d);
  }
}
function power(b, e, m) {
  let r = 1n;
  b %= m;
  while (e > 0n) {
    if (e & 1n) r = (r * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return r;
}
function isPrime(n) {
  if (n < 2n) return false;
  for (const p of [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n]) {
    if (n === p) return true;
    if (n % p === 0n) return false;
  }
  let d = n - 1n,
    s = 0;
  while (!(d & 1n)) {
    d >>= 1n;
    s++;
  }
  outer: for (const a of [2n, 3n, 5n, 7n, 11n, 13n]) {
    let x = power(a, d, n);
    if (x === 1n || x === n - 1n) continue;
    for (let i = 1; i < s; i++) {
      x = (x * x) % n;
      if (x === n - 1n) continue outer;
    }
    return false;
  }
  return true;
}
function base(n, b) {
  const A = "0123456789abcdefghijklmnopqrstuvwxyz";
  let s = "",
    neg = n < 0n;
  if (neg) n = -n;
  const B = BigInt(b);
  do {
    s = A[Number(n % B)] + s;
    n /= B;
  } while (n);
  return (neg ? "-" : "") + s;
}
module.exports = { encode, decode, zigzag, unzigzag, gcd, Rational, power, isPrime, base };
