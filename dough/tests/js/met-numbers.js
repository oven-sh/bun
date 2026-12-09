// What is taken for a number where ways meet, near remainders, digits, queues
let serial = 0;
const make = (names, body) => new Function(`/* ${++serial} */ return (${names}) => { ${body} }`)();
const text = v => (Object.is(v, -0) ? "-0" : typeof v + String(v));
const attempt = f => { try { return text(f()); } catch (e) { return e.name; } };
const sum = all => all.join().split("").reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 0);
const far = f => JSON.parse("1", () => f());

const others = [1, 2.5, -0, NaN, 2 ** 31, -(2 ** 31), 1e300, "7", "x", null, undefined, true, 5n, [3], { valueOf: () => 9 }, Symbol.iterator];
const loops = {
  resets: "let x = b, s = 0; for (let i = 0; i < n; i++) { x = x * b + 1; if (i === at) x = o; s += x; } return s;",
  field: "let x = b, s = 0; for (let i = 0; i < n; i++) { x += b; if (i === at) x = w.v; s -= x; } return s;",
  element: "let x = b, s = 1; for (let i = 0; i < n; i++) { x -= b; if (i === at) x = w.l[0]; s *= x; } return s;",
  map: "let x = b, s = 0; for (let i = 0; i < n; i++) { x += b; if (i === at) x = w.m.get(1); if (x < 3) s++; } return s + text(x);",
  call: "let x = b, s = 0; for (let i = 0; i < n; i++) { x += b; if (i === at) x = far(() => o); s += x * 2; } return s;",
  round: "let x = b; for (let i = 0; i < n; i++) { x = x * b + i; if (i === at) x = o; } return x;",
  three: "let s = 0; for (let i = 0; i < n; i++) { const t = i === at ? o : i & 1 ? w.v : i * b; s += t; } return s;",
  stores: "let x = b; for (let i = 0; i < n; i++) { w.log.push(i); x = x + b; if (i === at) { w.log.push('in'); x = o; } w.log.push(x - 1); } return w.log.map(text).join();",
  objects: "let s = 0; for (let i = 0; i < n; i++) { const p = { a: i, b }; let x = i * b; if (i === at) { p.a = 50; x = o; } s += x + p.a; if (i === n - 1) w.log.push(p); } return s + JSON.stringify(w.log);",
  two: "let x = b, y = b, s = 0; for (let i = 0; i < n; i++) { x += b; y -= b; if (i === at) { x = w.v; y = o; } s += x - y; } return s;",
  swapped: "let x = b, y = o; for (let i = 0; i < n; i++) { if (i === at) { const t = x; x = y; y = t; } else x = x * b; } return text(x) + text(y);",
  caught: "let x = b, s = 0; for (let i = 0; i < n; i++) { try { x += b; if (i === at) x = o; s += x; } catch { x = b; s += 100; } } return s;",
  inner: "let s = 0; for (let j = 0; j < 2; j++) { let x = j * b; for (let i = 0; i < n; i++) { if (i === at) x = o; else x += b; } s += x; } return s;",
  chosen: "let s = 0; for (let i = 0; i < n; i++) { let x; switch (i === at ? 0 : 1 + (i & 1)) { case 0: x = o; break; case 1: x = i * b; break; default: x = w.v; } s += x; } return s;",
};
for (const [name, body] of Object.entries(loops)) {
  const seen = [];
  for (const b of [2, 0.5]) for (const usual of [3, 1.25]) {
    const f = make("n, at, b, o, w, far, text", body);
    const call = (n, at, o, v) => attempt(() => f(n, at, b, o, { v, l: [o], m: new Map([[1, o]]), log: [] }, far, text));
    for (let r = 0; r < 60; r++) call(6, r % 8, usual, usual);
    for (const o of others) seen.push(call(5, 2, o, usual), call(5, 4, o, o), call(5, 9, o, usual), call(3, 0, usual, o));
  }
  console.log(name, sum(seen));
}

const reals = [0, -0, 0.5, 1, 1.5, 2, 3, 3.0000000000000004, 2.9999999999999996, 6, 7.25, -0.5, -1.5, -3, -7.25, 5e-324, 1e-323, 1.5e-323, 1e308, 1.7e308, 2 ** 53, 2 ** 54, Infinity, -Infinity, NaN];
for (const [p, q] of [[1.25, 1.5], [-1.25, 1.5], [9.5, 1.5], [1.25, -1.5]]) {
  const f = make("p, q", "return p % q;"), h = make("p", "return [p % 1.5, p % 9007199254740881, p % 0.1, p % -1.5, p % Infinity];"), seen = [];
  for (let r = 0; r < 100; r++) f(p, q), h(p);
  for (const x of reals) { seen.push(...h(x).map(text)); for (const y of reals) seen.push(text(f(x, y))); }
  console.log("near", p, q, sum(seen));
}

for (const way of ["+c", "c - '0'", "Number(c)", "parseInt(c)", "parseInt(c, 10)", "parseFloat(c)", "c * 2", "c | 0", "-c", "~~c", "isNaN(c)", "isFinite(c)", "c / 3", "c % 4", "c ** 2", "c << 1", "parseInt(c, 16)", "c - c", "c++"]) {
  const each = make("t, text", `const all = []; for (let i = 0; i < t.length; i++) { let c = t[i]; all.push(text(${way})); } return all.join();`);
  const over = make("t, text", `const all = []; for (let c of t) all.push(text(${way})); return all.join();`), seen = [];
  for (let r = 0; r < 60; r++) each("0123456789", text), over("0123456789", text);
  for (const t of ["0", "9", "/:", "12 3", "1.5", "-4", "a1f", "\t\n ﻿", "٠１", "\u{1d7d8}7", ""]) seen.push(each(t, text), over(t, text));
  console.log(way, sum(seen));
}

const spoil = [() => {}, q => Object.freeze(q), q => Object.preventExtensions(q), q => (q.length = 3), q => q[5], q => q.unshift(-1), q => q.pop(), q => (q[200000] = 1), q => Object.defineProperty(q, "length", { writable: false }), q => q.splice(0, 20), q => (q.x = 1)];
for (const most of [3, 50, 200, 9000]) {
  const seen = [];
  for (const it of spoil) {
    const f = make("q, n, most, at, it", "let s = 0; for (let i = 0; i < n; i++) { s += q.push(i); if (q.length > most) s += q.shift() + q.length; if (i === at) it(q); } return s + ' ' + q.length + ' ' + q[0] + ' ' + q.at(-1);");
    for (let r = 0; r < 3; r++) f([], most + 300, most, -1, it);
    seen.push(attempt(() => f([], most + 300, most, most + 100, it)), attempt(() => f({ length: 0, push: x => x, shift: () => 1, at: () => 2 }, 5, most, -1, it)), attempt(() => f([0.5], most + 300, most, -1, it)));
  }
  console.log("queue", most, sum(seen));
}

const given = {
  early: "const get = i => { if (i === at) return o; return i * b; };",
  both: "const get = i => { if (i === at) return o; return w.v; };",
  handed: "const inner = i => { if (i === at) return o; return i * b; }, get = i => inner(i);",
  chosen: "const get = i => (i === at ? o : i * b);",
  getter: "let k = 0; const it = { get v() { if (k === at) return o; return k * b; } }, get = i => ((k = i), it.v);",
  logged: "const get = i => { w.log.push(i); if (i === at) return o; w.log.push(-i); return i * b; };",
};
for (const [name, head] of Object.entries(given)) {
  const seen = [];
  for (const b of [2, 0.5]) for (const usual of [3, 1.25]) {
    const f = make("n, at, b, o, w", `${head} let s = 0; for (let i = 0; i < n; i++) s -= get(i) * 2; return s + w.log.join();`);
    const call = (n, at, o, v) => attempt(() => f(n, at, b, o, { v, log: [] }));
    for (let r = 0; r < 80; r++) call(6, r % 8, usual, usual);
    for (const o of others) seen.push(call(5, 2, o, usual), call(5, 4, o, o), call(3, 0, usual, o));
  }
  console.log(name, sum(seen));
}

for (const way of ["a[n / 2 & 7] + n / 2", "n / 4 + 1", "n * 0.5 + 1", "0.25 * n - 1", "1 / (n / 2 + 0)", "(n / 1073741824) + 1", "a[n / 2]", "n / 2 / 2 + 1"]) {
  const f = make("n, a", `let s = 0; for (let i = 0; i < 2; i++) s = ${way}; return s;`), a = [1, 2, 3, 4, 5, 6, 7, 8];
  for (let r = 0; r < 200; r++) f(way.includes("1073") ? 0 : (r & 3) * 4, a);
  console.log(way, [0, -0, 1, 2, 3, 4, -1, -2, -4, -8, 2 ** 30, -(2 ** 30), 2 ** 31 - 2, -(2 ** 31), 2 ** 31, 0.5].map(n => text(f(n, a))).join());
}

const lengthOf = v => (v.calls++, v.n), view = { calls: 0, n: 24 }, big = new Uint32Array([606018069, 942878249]);
const enters = (x, m) => { let t = x, u = 1; for (let i = 0; i < JSON.parse("1", () => lengthOf(view)); i++) { u += i; u = (i < 7 ? t : m.get(i & 1)) + 1; t += big[0] + big[1]; } return t + " " + u; };
const flips = o => { let s = 0; for (let i = 0; i < 9; i++) { s += typeof o.x === "boolean" ? 100 : o.x > 5; if (i & 1) { o.x = i > 3; continue; } o.x = big[0] * 16 + i; } return s; };
console.log("longs", [...new Set(Array.from({ length: 300 }, () => enters(2, new Map([[0, 3], [1, 3]])) + " " + flips({ x: 2 ** 33 })))].join());
