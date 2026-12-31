// An old object takes two values around a BigInt that a rare block keeps, and keeps the first.
class H {
  a = null;
  big = null;
  c = null;
}
const all = Array.from({ length: 200000 }, () => new H()),
  y = {};
function fill(o, id, a, m, n) {
  let s = 0;
  for (let k = 0; k < n; k++) {
    const p = a * a + 7n;
    o.a = { id };
    if (o.big === null) o.big = p;
    o.c = y;
    if (p % m === 0n) s++;
  }
  return s;
}
const A = 123456789012345678901234567n + BigInt(process.argv.length),
  M = (1n << 127n) - 1n,
  n = process.argv.length - 1;
for (let round = 0; round < 60; round++) {
  for (let i = 0; i < all.length; i++) all[i].big = null;
  for (let i = 0; i < all.length; i++) fill(all[i], i, A, M, n);
  for (let i = 0; i < all.length; i++) {
    const w = all[i].a;
    if (w.id !== i) {
      console.log("all[" + i + "].a.id is", w.id);
      process.exit(1);
    }
  }
}
console.log("ok");
