// A number is divided behind the test that it is a multiple: integers, fractions, zeros, negative numbers and numbers beyond 2^53.
"use strict";
const out = [];
const show = v => (Array.isArray(v) ? "[" + v.map(show) + "]" : Object.is(v, -0) ? "-0" : typeof v + ":" + String(v));
function factors(n) {
  const list = [];
  for (let d = 2; d * d <= n; d++)
    while (n % d === 0) {
      list.push(d);
      n /= d;
    }
  if (n > 1) list.push(n);
  return list;
}
function strip(n, d) {
  let k = 0;
  while (n % d === 0 && k < 70) {
    n /= d;
    k++;
  }
  return [n, k];
}
function strip2(n, d) {
  let k = 0;
  while (n % d == 0 && k < 70) {
    n = n / d;
    k++;
  }
  return [n, k];
}
function stripWhole(n, d) {
  n |= 0;
  d |= 0;
  let k = 0;
  while (n % d === 0 && k < 70) {
    n /= d;
    k++;
  }
  return [n, k];
}
function zeroFirst(n, d) {
  n |= 0;
  d |= 0;
  if (0 === n % d) return n / d;
  return -1;
}
function notZero(n, d) {
  n |= 0;
  d |= 0;
  if (n % d !== 0) return "rest";
  return n / d;
}
function swapped(n, d) {
  n |= 0;
  d |= 0;
  if (n % d === 0) return d / n;
  return 0;
}
function changed(n, d) {
  n |= 0;
  d |= 0;
  if (n % d === 0) {
    n += 1;
    return n / d;
  }
  return 0;
}
function other(n, d) {
  n |= 0;
  d |= 0;
  if (n % d === 0) {
    d += 1;
    return n / d;
  }
  return 0;
}
function joined(n, d) {
  n |= 0;
  d |= 0;
  let r = 0;
  if (n % d === 0) r = 1;
  return [r, n / d];
}
function either(n, d, b) {
  n |= 0;
  d |= 0;
  if (b || n % d === 0) return n / d;
  return 0;
}
function both(n, d, b) {
  n |= 0;
  d |= 0;
  if (b && n % d === 0) return n / d;
  return 0;
}
function divisors(n) {
  const list = [];
  for (let i = 1; i * i <= n; i++)
    if (n % i === 0) {
      list.push(i);
      if (i !== n / i) list.push(n / i);
    }
  return list;
}
function perfect(n) {
  let s = 1;
  for (let i = 2; i * i <= n; i++) if (n % i === 0) s += i + (i * i === n ? 0 : n / i);
  return s === n;
}
function radix(n, b) {
  let k = 0,
    r = 0;
  for (let i = 0; i < 30; i++) {
    if (n % b === 0) {
      n = n / b;
      k++;
    } else {
      r += n % b;
      n = (n - (n % b)) / b;
    }
    if (n === 0) break;
  }
  return [k, r, n];
}
function lcm(a, b) {
  let x = a,
    y = b;
  while (y) {
    const t = x % y;
    x = y;
    y = t;
  }
  return (a / x) * b;
}
const N = [
  0,
  -0,
  1,
  -1,
  2,
  -2,
  6,
  -6,
  12,
  97,
  360,
  1024,
  2147483647,
  -2147483648,
  4294967296,
  9007199254740991,
  9007199254740992,
  1e300,
  0.5,
  6.5,
  NaN,
  Infinity,
  -Infinity,
  "12",
  null,
  undefined,
  true,
  2 ** 40 * 3,
];
const D = [1, -1, 2, -2, 3, 4, 5, 7, 0, -0, 0.5, 1.5, NaN, Infinity, 2147483647, -2147483648, "3", null, 1e300];
const F = {
  strip,
  strip2,
  stripWhole,
  zeroFirst,
  notZero,
  swapped,
  changed,
  other,
  joined,
  both: (n, d) => both(n, d, 1),
  either: (n, d) => either(n, d, n > 5),
};
for (let turn = 0; turn < 30; turn++) {
  const from = out.length;
  for (const f in F)
    for (const n of N) for (const d of D) out.push(f + " " + show(n) + " " + show(d) + " = " + show(F[f](n, d)));
  for (let n = -5; n < 130; n++) {
    out.push(
      "factors " +
        n +
        " " +
        show(factors(n)) +
        show(divisors(n)) +
        perfect(n) +
        show(radix(n, 2 + (turn % 5))) +
        lcm(n, 12),
    );
  }
  for (const n of [2 ** 31, 2 ** 32 * 3, 600851475143, 999999000001, 2147483646, 1e15])
    if (turn === 0 || n < 1e10) out.push("large " + show(factors(n)));
  if (turn !== 0 && turn !== 29) out.length = from;
}
for (const n of [10n, 12n]) {
  try {
    out.push(show(strip(n, 2n)));
  } catch (e) {
    out.push(e.message);
  }
}
console.log(out.join("\n"));
