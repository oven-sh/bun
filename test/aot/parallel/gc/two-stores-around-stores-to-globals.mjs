// An old object takes two values around stores to globals, and keeps the first.
class H {
  a = null;
  b = null;
}
const all = Array.from({ length: 100000 }, () => new H());
globalThis.g = null;
globalThis.h = null;
var last = null;
function f(o, x, y, z, d, k) {
  o.a = x;
  g = y;
  globalThis.h = y;
  last = y;
  o.b = z;
}
function loop(o, x, y, z, n) {
  for (let k = 0; k < n; k++) {
    o.a = x;
    g = y;
    globalThis.h = y;
    last = y;
    o.b = z;
  }
}
for (let r = 0; r < 20; r++)
  for (let i = 0; i < all.length; i++) {
    f(all[i], { id: i }, { id: -1 }, all, {}, "k");
    loop(all[i], { id: i }, { id: -2 }, all, process.argv.length);
  }
console.log(all.every((o, i) => o.a.id === i) && last.id === -2 ? "ok" : "BAD");
