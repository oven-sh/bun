// A method that has run once has let go of its caches, and a plait makes closures of it.
function setUp(o) {
  o.m = function () { let s = 0; for (let i = 0; i < 2; i++) s += this.a + this.b + this.c + this.d + this.e + this.f; return s; };
  return o;
}
const proto = setUp({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 }), it = Object.create(proto);
console.log(it.m());
for (let i = 0; i < 1000; i++) new Function("return " + i)();
for (let i = 0; i < 100000; i++) setUp({});
function count(o) { let n = 0; for (let i = 0; i < 1000; i++) if (o.m) n++; return n; }
let all = 0;
for (let i = 0; i < 2000; i++) all += count(it);
console.log(all, it.m());
