// What one place takes a value for, another place knows better
const one = f => f(), any = f => f();
const xs = (() => { let z = 1; const l = []; for (var i = 0; i < 2; i++) l.push(() => z); return l; })();
const ys = (() => { let p = 1, q = 2, r = 3; p++, q++, r++; const l = []; for (var i = 0; i < 2; i++) l.push(() => r + q - p); return l; })();
const both = f => one(f) + any(f);
let s = 0;
for (let i = 0; i < 3000; i++) s += any(ys[i & 1]) + any(xs[i & 1]);
for (let r = 0; r < 5; r++) for (let i = 0; i < 3000; i++) s += both(xs[i & 1]);
for (let i = 0; i < 300; i++) s += both(ys[i & 1]);
console.log(s);

function* gives(a) { yield a; yield a + 1; }
const listed = o => { let t = 0; for (const it of [o, gives(o.x)]) t += it.next === undefined ? it.x : it.next().value; return t; };
const sum = a => { let t = 0; for (let i = 0; i < a.length; i++) t += a[i]; return t; };
const chain = (first, n) => { let at = first, t = 0; for (let i = 0; i < n; i++) { t += at.v; at = at.next; } return t; };
const named = (o, n) => { let it, t = 0; for (let i = 0; i < n; i++) { it = o; t += it.v; } return t; };
const zero = (o, n) => { let kept = 0; const read = () => kept; for (let i = 0; i < n; i++) { kept = 0; o.v = 0; kept += JSON.stringify(read(), null, 0).length; } return kept + o.v; };
const ring = () => { const a = [1], b = { v: 2, next: null }; a.v = 1; a.next = b; b.next = a; return a; };
const lists = [[1, 2, 3], new Float64Array([1.5, 2]), new Int32Array([4, 5, 6, 7]), [0.5, 1]];
const all = [0, 0, 0, 0, 0];
for (let r = 0; r < 2000; r++) {
  all[0] += listed({ x: r });
  all[1] += sum(lists[r < 500 ? 1 : r % (r < 900 ? 2 : 4)]);
  all[2] += chain(ring(), r & 7);
  all[3] += named(r & 1 ? { v: 1 } : { w: 0, v: 2 }, r & 7);
  all[4] += zero({ v: r }, r & 3);
}
console.log(all.join());
