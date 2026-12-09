// Remainders of doubles by whole numbers, and doubles compared with small integers
const by1 = x => x % 1, by2 = x => x % 2, by3 = x => x % 3, by1000 = x => x % 1000, byMost = x => x % 2147483647, byLess = x => x % -3, by0 = x => x % 0;
const by31 = x => x % 2147483648, by32 = x => x % 4294967296, byLarge = x => x % 1000000000039, byHalf = x => x % 2.5, byHuge = x => x % 1e18;
const byAny = (x, y) => x % (y | 0), isOne = x => (x === 1 ? 1 : 0), isNotZero = x => (x !== 0 ? 1 : 0), isLess = x => (x === -5 ? 1 : 0);
const show = x => (Object.is(x, -0) ? "-0" : String(x));
const odd = [0, -0, 0.5, 1, 1.5, -1, -4, -5, -6.5, 2 ** 31, 2 ** 32 + 1, 2 ** 52 - 1, 2 ** 52, 2 ** 52 + 1, 2 ** 53 + 2, 2 ** 62 + 1024, 2 ** 63 - 1024, 2 ** 63, 2 ** 64, 1e300, 5e-324, 4503599627370495.5, -(2 ** 40), NaN, Infinity, -Infinity];
let sum = 0;
for (let i = 0; i < 30000; i++) {
  const x = i * 1048577 * 3;
  sum += by1(x) + by2(x) + by3(x) + by1000(x) + byMost(x) + byLess(x) + byAny(x, 1 + (i & 63)) + isOne(x / 3145731) + isNotZero(x) + isLess(-x / 3145731);
  sum += by31(x * x) + by32(x * 40503) + byLarge(x * 99991) + byHalf(x) + (byHuge(x * x) % 7);
  if (i % 7500 === 7499) for (const f of [by31, by32, byLarge, byHalf, byHuge, by1, by2, by3, by1000, byMost, byLess, by0, isOne, isNotZero, isLess]) console.log(odd.map(v => show(f(v))).join());
  if (i % 7500 === 7499) for (const y of [1, 2, 7, 0, -2]) console.log(odd.map(v => show(byAny(v, y))).join());
}
function steps(n) {
  let count = 0;
  for (; n !== 1; count++) n = n % 2 ? 3 * n + 1 : n / 2;
  return count;
}
for (let i = 150000; i < 160000; i++) sum += steps(i);
console.log(sum);
