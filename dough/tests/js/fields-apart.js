// What one object has outlasts a store to another, which turns out to be the same
let serial = 0;
const hash = s => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };
const far = f => JSON.parse("1", () => f());
const bodies = [
  "const t = p.a; q.a = x; return t + p.a;", "p.a = x; q.a = 9; return p.a;", "p.a = 1; q.a = 2; p.b = 3; q.b = 4; return p.a * p.b + q.a * q.b;", "p.a = x; q.a = 2; r.a = 3; return p.a + q.a * 10 + r.a * 100;", "p.a = x; q.a = 2; q.a = 5; p.b = 1; return p.a;",
  "p.a = x; q.a = 2; const t = p.a; r.a = 3; return t + p.a;", "p.a = x; if (n > 1) q.a = 2; return p.a;", "p.a = x; if (n > 1) q.a = 2; else r.a = 3; return p.a + q.a;", "p.a = x; q.z = 2; q.a = 7; return p.a + (p.z ?? 0);", "p.a = x; delete q.a; q.a = 4; return p.a;",
  "let s = 0; for (let k = 0; k < n; k++) { s += p.a; q.a = k; s += p.a; } return s;", "const t = p.a; let s = 0; for (let k = 0; k < n; k++) { q.a = k; s += p.a; } return s + t;", "let s = 0; for (let k = 0; k < n; k++) { p.a = k; q.a = x; s += p.a; [p, q] = [q, r]; } return s;",
  "p.a = x; q.a = 2; far(() => (p.a = 6)); return p.a;", "p.o = q; r.o = p; return p.o.a;", "p.o = q; r.o = p; p.o.a = 5; return p.a + q.a + r.a;", "const h = { a: x, b: 0 }; keep.push(h); p.a = 3; q.a = 4; return h.a + p.a + keep.pop().a;",
  "add(p, p, q); add(q, p, r); add(r, q, p); return p.a + q.a + r.a + p.b + q.b + r.b;", "add(p, q, r); add(q, r, p); return turn(r, p, q).a + r.b;", "p.a = x; Object.assign(q, { a: 8 }); return p.a;", "p.a = x; q['a'] = 8; q[key] = 3; return p.a;", "p.a = x; with (q) a = 8; return p.a;",
  "p.a = x; heir.a = 8; return p.a + q.a;", "try { p.a = x; q.a = 2; if (n > 2) throw p.a; return p.a; } catch (e) { return e + p.a; }",
];
const add = (o, a, b) => { o.a = a.a + b.a; o.b = a.b + b.a; return o; }, turn = (o, a, b) => { const t = a.a; o.a = a.b * b.a; o.b = t * b.b + a.a; return o; };
const make = r => ({ a: r & 3, b: 1.5, o: null }), ways = [(p, q, r) => [p, p, r], (p, q, r) => [p, q, p], (p, q, r) => [p, q, q], p => [p, p, p], (p, q, r) => [p, Object.create(p), r], (p, q, r) => [p, { set a(v) { p.a = v + 1; }, get a() { return 2; }, b: 0, o: null }, r]];
for (const body of bodies) {
  const text = names => `/* ${++serial} */ const key = "a"; ${names} => { const heir = Object.create(q); ${body} };`, all = [];
  const run = new Function("far", "add", "turn", "keep", text("return (p, q, r, x, n)"))(far, add, turn, []);
  for (let r = 0; r < 90; r++) { const three = [make(r), make(r + 1), make(r + 2)], [a, b, c] = r < 50 || r & 1 ? three : ways[(r >> 1) % ways.length](...three); all.push(run(a, b, c, r & 4 ? r : r + 0.5, r % 5), a.a, b.a); }
  for (const way of [(...three) => three, ...ways.slice(0, 4)]) {
    if (body.includes("[p, q] =")) break;
    const fixed = new Function("far", "add", "turn", "keep", "three", text("const [p, q, r] = three; return (x, n)"))(far, add, turn, [], way(make(0), make(1), make(2)));
    for (let r = 0; r < 60; r++) all.push(fixed(r & 7, r % 5) % 1000);
  }
  console.log(body.slice(0, 60), hash(all.join()));
}

// The same slot has another name on a way that is not taken
const names = Array.from({ length: 30 }, (_, i) => "n" + i);
for (const other of names) {
  const run = new Function(`/* ${++serial} */ return (o, q, isFirst, w) => { let t; out: { if (isFirst) { t = o.first; break out; } w.${other} = 1; return o.${other}; } q.first = t + 5; return o.first; };`)();
  let sum = 0;
  for (let r = 0; r < 80; r++) { const o = r & 1 ? { first: r } : { [other]: r }; sum += run(o, r > 60 && r & 1 ? o : { first: 0 }, r & 1, { [other]: 0 }); }
  console.log(other, sum);
}
