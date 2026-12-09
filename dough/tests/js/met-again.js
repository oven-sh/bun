// What has been stored on one way is read where the ways meet; properties of several shapes; the length of what may be no list
let serial = 0;
const hash = s => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };
const show = v => (Object.is(v, -0) ? "-0" : typeof v + v);
const far = f => JSON.parse("1", () => f());
const odd = [NaN, -0, 0.5, 2 ** 31, -1, "7", undefined, true, null, 3];
const bodies = [
  "P += x; if (P >= 3) P -= 3; return P;", "if (P > x) P = x; return P;", "if (x > 2) P = 1; else P = 0.5; return P;", "if (x > 2) P = x; else Q = x; return P + Q;", "P = x; if (x > 2) q.a = 9; return P;", "P = x; if (x > 2) far(() => (P = 8)); return P;",
  "P = 1; if (x > 2) P = true; return P;", "P = 1; if (x > 2) P = 's'; return P;", "P = x; switch (x) { case 1: P = 5; break; case 2: P = 2.5; case 3: P += 1; break; default: Q = 4; } return P + Q;",
  "let s = 0; for (let k = 0; k < n; k++) { P += x; if (P > 5) P -= 5; s += P; } return s;", "P = x; let s = 0; for (let k = 0; k < n; k++) { if (k & 1) P = k; s += P; } return s;", "const t = P; let s = 0; for (let k = 0; k < n; k++) { if (k === 2) P = 7; s += P; } return s + t;",
  "let s = 0; for (let k = 0; k < n; k++) { P = k; if (k === 1) continue; if (k === 3) break; P = x; s += P; } return s + P;", "P = x; try { if (n > 2) { P = 4; throw 1; } P = 5; } catch { Q = P; } return P + Q;", "P = x; if (n > 1) { P = 2; if (n > 2) { P = 3; if (n > 3) q.a = 4; } } return P;",
  "P = x; if (n > 2) delete p.a; else P = 3; return P;", "P = x >>> 0; if (n > 2) P = -1; return P;", "P = x * 65536 * 65536; if (n > 2) P = 1; return P;", "P = -0; if (n > 2) P = 0; return 1 / P;", "P = x; n > 2 && (P = 6); n > 3 || (Q = P); return P + Q;",
  "P = x; if (n > 2) Object.defineProperty(p, 'a', { get: () => 11, configurable: true }); else P = 2; return P;", "P = x; for (let j = 0; j < 2; j++) { for (let k = 0; k < n; k++) if (k) P += 1; Q = P; } return P + Q;",
];
for (const [P, Q] of [["p.a", "p.b"], ["u", "v"], ["U", "V"]]) for (const body of bodies) {
  globalThis.U = 1, globalThis.V = 2;
  const run = new Function("far", `/* ${++serial} */ let u = 1, v = 2; const peek = () => u + v; return (p, q, x, n) => { ${body.replaceAll("P", P).replaceAll("Q", Q).replace("define" + P + "roperty", "defineProperty")} };`)(far), all = [];
  for (let r = 0; r < 70; r++) { const p = { a: r & 3, b: 1.5 }; all.push(show(run(p, r > 50 && r & 1 ? p : { a: 0, b: 0 }, r < 45 ? r % 5 : odd[r % odd.length], r % 5)), show(p.a)); }
  console.log(P, body.slice(0, 60), hash(all.join()));
}

const made = [() => ({ v: 1, w: 2 }), () => ({ w: 3, v: 4 }), () => Object.assign([1, 2], { v: 5, w: 1 }), () => ({ get v() { return ++serial & 3; }, w: 1 }), () => Object.create({ v: 6, w: 7 }), () => ({ length: 9, v: 1, w: 1 }), () => "text", () => new Proxy([1], {}), () => new Uint8Array(3), () => ({ get length() { return 4; }, v: 0, w: 0 })];
for (const body of ["return o.v + o.v;", "const t = o.v; o.v = 9; return t + o.v;", "const t = o.v; q.v = 9; return t + o.v;", "const t = o.v; o.w = 9; return t + o.v;", "const t = o.v; far(() => (o.v = 8)); return t + o.v;", "const t = o.v; delete o.v; return t + o.v;",
  "const t = o.v; o.z = 1; return t + o.v;", "let s = 0; for (let k = 0; k < 3; k++) { s += o.v; if (k) o.v = k; s += o.v; } return s;", "return o.length;", "return o.length ? o[0] : o.v;", "if (!o.v) return 0; return o.length + ':' + o.v;", "let n = 0; while (o.length && n < 3) n++, (o = q); return n;"]) {
  const run = new Function("far", `/* ${++serial} */ return (o, q) => { ${body} };`)(far), all = [];
  serial = 1000 + body.length;
  for (let r = 0; r < 90; r++) { const o = made[r < 50 ? r % 3 : r % made.length](); all.push(show(run(o, r > 40 && r & 1 ? o : made[r % 3]()))); }
  console.log(body.slice(0, 60), hash(all.join()));
}
