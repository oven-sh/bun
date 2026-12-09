// Each length has code of its own, and so has a divisor that comes again
let state = 88172645463325252n;
const digit = () => (state = BigInt.asUintN(64, state * 6364136223846793005n + 1442695040888963407n));
const below = n => Number((digit() >> 20n) % BigInt(n));
const odd = [0n, 1n, 2n ** 63n, 2n ** 64n - 2n, 2n ** 64n - 1n];
function made(digits) {
  const isOdd = below(2) === 0;
  let all = 0n;
  for (let i = 0; i < digits; i++) all = (all << 64n) | (isOdd && below(4) > 0 ? odd[below(5)] : digit());
  return all;
}
let hash = 0;
const note = (...all) => {
  for (const it of all) for (const c of typeof it === "bigint" ? it.toString(16) : String(it)) hash = (Math.imul(hash, 31) + c.charCodeAt(0)) | 0;
};
for (let n = 0; n <= 20; n++) {
  for (let m = 0; m <= 20; m++) {
    for (let k = 0; k < 4; k++) {
      const a = k & 1 ? -made(n) : made(n), b = k & 2 ? -made(m) : made(m), by = BigInt(below(130));
      note(a + b, a - b, a * b, a * a, a & b, a | b, a ^ b, a << by, a >> by, ~a, -a, a < b, a === b, a == b, a >= 0n, !a, Number(a), a < Number(b), a.toString(2), a.toString(32));
      if (b !== 0n) note(a / b, a % b, (a * b - 1n) % b, (b * 3n + 1n) % b, (b * 70000n - 1n) % b);
    }
  }
  console.log(n, hash);
}
const near = (bits, less) => 2n ** BigInt(bits) - less;
const divisors = [near(127, 1n), near(130, 5n), near(255, 19n), near(256, 2n ** 32n + 977n), near(521, 1n), near(128, 2n ** 64n - 1n), near(192, 2n ** 63n), near(700, 3n), 2n ** 64n, 2n ** 64n + 1n, 2n ** 96n];
for (const digits of [2, 3, 4, 5, 6, 7, 8, 9, 10, 13, 16, 41, 96, 97]) divisors.push(made(digits) + 2n ** 64n, -made(digits) - 2n ** BigInt(64 * digits - 64) - 2n ** 64n);
for (const p of divisors) {
  const size = p < 0n ? -p : p, digits = (size.toString(16).length + 15) >> 4;
  let x = made(digits) % p;
  for (let k = 0; k < 30; k++) {
    const q = made(below(digits + 2));
    note((x = (x * x + q) % p), (q * p) % p, (q * p - 1n) % p, (size * size - 1n) % p, -((size - 1n) ** 2n) % p, near(128 * digits, 1n) % p, made(below(2 * digits + 3)) % p);
  }
  console.log(digits, hash);
}
function tests(a, b, other) {
  return (a === b ? 1 : 0) | (a == b ? 2 : 0) | (a === 0n ? 4 : 0) | (a > 0n ? 8 : 0) | (a <= 0n ? 16 : 0) | (a & 1n ? 32 : 0) | (other === 0n ? 64 : 0) | (other ? 128 : 0) | (Number(a & 3n) << 8);
}
let sum = 0;
for (let i = 0; i < 60000; i++) sum = (sum * 3 + tests(BigInt((i % 7) - 3), BigInt((i % 5) - 2), i < 50000 ? BigInt(i % 3) : [0, "", Symbol.iterator, 0n, null, 1n][i % 6])) | 0;
console.log(sum, Number(2n ** 64n + 2n ** 11n), Number(2n ** 64n + 2n ** 11n + 1n), Number(2n ** 200n + 2n ** 147n + 1n), Number(-(2n ** 1024n)), 2n ** 64n < NaN, 2n ** 70n > 1e21);
