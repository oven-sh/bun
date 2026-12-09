// Literals that get more properties later on, and large functions that are put in place or left to themselves.
function show(name, f, n = 1500) {
  let h = 0;
  for (let i = 0; i < n; i++) {
    let v;
    try { v = f(i); } catch (e) { v = "!" + e.name; }
    for (const c of typeof v === "string" ? v : JSON.stringify(v)) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
  }
  console.log(name, h);
}
const kept = [];
show("further down", i => { const o = { a: i }; o.b = 1; o.c = o; o.c = i + 0.5; kept[i & 7] = o; return o; });
show("perhaps", i => { const o = { a: i, b: 2, c: 3 }; if (i % 3) o.d = i; if (i > 1400) o.e = "late"; kept[i & 7] = o; return o; });
show("from nothing", i => { const o = {}; o.a = 1; o.b = 2; o.c = 3; o.d = 4; o.e = i; o.f = 6; kept[0] = o; return o; });
show("assigned anew", i => { let o = { a: 1 }; o.b = 2; const first = o; o = { c: i }; o.d = 4; o.b = 5; o = [first, o]; o.e = 1; return [o, o.e]; });
show("another of that name", i => { const o = { a: 1 }; { const o = { z: i }; o.y = 2; kept[1] = o; } o.b = 3; return [o, kept[1]]; });
show("inside of one", i => { const o = { a: { b: i }, c: [{ d: 1 }] }; o.e = 1; o.a.f = 2; o.c[0].g = 3; return o; });
show("spread", i => { const o = { ...kept[i & 7], x: i }; o.y = 1; o.a = 0; return o; });
show("computed", i => { const o = { ["k" + (i & 3)]: i }; o.k1 = "one"; o.z = 0; return o; });
show("accessors", i => { const o = { get a() { return i; }, set a(v) { this.b = v; } }; o.a = 5; o.c = 6; return [o.a, o]; });
show("a setter above", i => { const o = { __proto__: { set x(v) { kept[2] = v; } }, a: 1 }; o.x = i; o.y = 2; return [o, kept[2]]; });
show("frozen", i => { "use strict"; const o = { a: 1 }; if (i % 5 === 0) Object.freeze(o); o.b = i; return o; });
show("many", i => { const o = { a: 1 }; o.b = o.c = o.d = o.e = o.f = o.g = o.h = o.i = o.j = o.k = o.l = o.m = o.n = o.o = o.p = o.q = o.r = o.s = o.t = o.u = o.v = o.w = o.x = o.y = o.z = o.A = o.B = o.C = o.D = o.E = o.F = o.G = o.H = o.I = o.J = i; return o; });

function ring(n) {
  const nodes = Array.from({ length: n }, (_, i) => ({ id: i, isOdd: i % 2 === 1 }));
  nodes.forEach((v, i) => {
    v.next = nodes[(i + 1) % n];
    v.next.prev = v;
  });
  let sum = 0;
  for (let v = nodes[0], k = 0; k < 3 * n; k++, v = v.isOdd ? v.next : v.next.next.prev) sum += v.id + v.prev.id;
  return sum + Object.keys(nodes[n - 1]).join();
}
console.log(ring(20000), ring(3), ring(5000));
function never(n) {
  const all = [], other = { count: 0 };
  for (let i = 0; i < n; i++) all.push({ x: i, y: -i }), (other.count = other.count + 1);
  if (n < 0) all[0].z = 1;
  return JSON.stringify(all[n - 1]) + other.count;
}
console.log(never(30000), never(2));
const top = Array.from({ length: 9000 }, (_, i) => ({ id: i }));
for (const it of top) it.twice = it.id * 2;
for (const it of top) it["thrice"] = it.id * 3;
console.log(JSON.stringify(top[8999]), top.reduce((sum, it) => sum + it.twice + it.thrice, 0));

class Grid {
  constructor(n) { this.n = n; this.cells = Array.from({ length: n * n }, (_, i) => (i * 7) % 11); this.visits = 0; }
  around(x, y, visit) {
    const n = this.n;
    for (let j = y - 1; j <= y + 1; j++) {
      for (let i = x - 1; i <= x + 1; i++) {
        const a = (i + n) % n, b = (j + n) % n, v = this.cells[b * n + a];
        this.visits++;
        if (v === 3 && (i + j) % 5 === 0) continue;
        if (v > 9 && this.visits % 7 === 0) this.cells[b * n + a] = 1;
        else if (v < 2 && this.visits % 11 === 0) this.cells[b * n + a] = 10;
        if (visit(v, i - x, j - y) === false) return "stopped " + this.visits;
      }
    }
    return "all";
  }
}
const grid = new Grid(9);
show("a function made on the spot", i => {
  let sum = 0, far = 0, odd = 0;
  const how = grid.around(i % 9, (i >> 3) % 9, (v, dx, dy) => {
    sum += v * (dx + 2) - dy;
    if (dx * dx + dy * dy > 1) far += v / 2;
    if (v & 1) odd++;
    else if (v === 4 && i > 1450) throw new RangeError("four");
    if (i > 1400 && i % 2 && sum > 20) return false;
    if (i === 1300) sum += 0.25;
    if (i === 1301) odd = "x" + odd;
  });
  return [sum, far, odd, how];
});
show("one that is kept", i => { let n = 0; const f = v => void (n += v); grid.around(1, 2, (kept[3] = f)); kept[3](i); return n; });
show("none", i => grid.around(3, 4, i > 1490 ? undefined : v => v < 11));

function wrapped(mode, at, core) {
  if (mode === "#") return at;
  const via = core[at % core.length];
  switch (mode) {
    case "@": return (at + via.b) % core.length;
    case "*": return (at + via.a) % core.length;
    case "<": return (at + (via.b = (via.b + core.length - 1) % core.length)) % core.length;
    case "{": return (at + (via.a = (via.a + core.length - 1) % core.length)) % core.length;
    case ">": { const t = (at + via.b) % core.length; via.b = (via.b + 1) % core.length; return t; }
    case "}": { const t = (at + via.a) % core.length; via.a = (via.a + 1) % core.length; return t; }
    case "!": throw new TypeError("no mode");
    default: return at % core.length;
  }
}
const core = Array.from({ length: 50 }, (_, i) => ({ a: i % 7, b: i % 5 }));
const step = i => wrapped("#$@*<{>}!"[Math.min(i >> 9, 8)], i, core) + wrapped("$#>"[i % 3], i + 1, core);
show("more and more of it runs", step, 4200);

function lift(list, i) {
  let moved = 0;
  while (i > 0) {
    const up = (i - 1) >> 1;
    if (wrapped("$", list[up], core) + list[up] <= wrapped("#", list[i], core) + (list[i] % 50)) break;
    [list[up], list[i]] = [list[i], list[up]];
    moved += wrapped("@", i, core) > 25 ? 2 : 1;
    i = up;
  }
  return moved;
}
const heap = [];
show("from here", i => lift(heap, heap.push((i * 7919) % 1000) - 1), 4000);
show("from there", i => lift(heap, i % heap.length) + lift(heap, heap.length - 1), 4000);
