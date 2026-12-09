// Loops that change what could not be told ahead of them
const show = v => (typeof v === "object" && v !== null ? JSON.stringify(v) : String(v));
const attempt = f => { try { return show(f()); } catch (e) { return e.name; } };
const hash = text => { let sum = 0; for (const c of text) sum = (sum * 31 + c.charCodeAt(0)) | 0; return sum; };
const changes = [
  ["o.x = i + 10;", "o.x"], ["o.x++;", "o.x"], ["l[0] = i + 20;", "l[0]"], ["l[l.length] = i;", "l.length"], ["l.push(i);", "l.length"], ["l.pop();", "l[2]"], ["l.length = i;", "l[1]"], ["u[1] = i + 30;", "u[1]"],
  ["v = i + 40;", "v"], ["m.set(1, i);", "m.get(1)"], ["m.delete(1);", "m.get(1)"], ["m.set(i + 5, i);", "m.size"], ["o.y = i + 1;", "o.y"], ["delete o.z;", "o.z"], ["g[0] = [i, i];", "g[0][0]"], ["g[0][0] = i;", "g[0][0]"],
  ["o.p = { x: i };", "o.p.x"], ["o.p.x = i;", "o.p.x"], ["q[0] = i + 50;", "Math.max.apply(null, q)"], ["q.push(i + 60);", "q.length"], ["rest.push(i);", "rest.length"], ["rest[0] = i + 70;", "Math.max(...rest)"],
];
const loops = [
  "for (let i = 0; i < n; i++) { C }", "for (let i = 0; i < n; i++) { if (i === k) break; C }", "for (let i = 0; i < n; i++) { if (i === k) return [R]; C }", "for (let i = 0; i < n; i++) { C if (i === k) break; }",
  "for (let i = 0; i < n; i++) { N C }", "for (let i = 0; i < n; i++) { if (i === k) { N break; } C }", "for (let j = 0; j < 2; j++) { N for (let i = 0; i < n; i++) { if (i === k) break; C } }",
  "a: for (let j = 0; j < 3; j++) { N for (let i = 0; i < n; i++) { if (i === k) continue a; C } break; }", "a: for (let j = 0; j < 3; j++) { for (let i = 0; i < n; i++) { if (i === k) break a; C } N }",
  "let j = 0; a: while (j++ < 3) { N for (let i = 0; ; i++) { if (i >= k) continue a; C } }", "let j = 0; a: while (j++ < 3) { for (let i = 0; i < n; i++) { if (i === k) continue a; C } N break; }",
  "a: for (const j of u) { N for (let i = 0; ; i++) { if (i >= k) continue a; C } }", "a: for (const j in u) { N for (let i = 0; ; i++) { if (i >= k) continue a; C } }",
  "let i = 0; while (true) { if (i >= n) break; C i++; }", "let i = 0; do { if (i === k) break; C } while (++i < n);", "for (let j = 0; j < 2; j++) { for (let i = 0; i < n; i++) { if (i === k) break; C } for (let q = 0; q < 2; q++) N }",
  "try { for (let i = 0; i < n; i++) { if (i === k) throw 0; C } } catch { N }", "s += inner(n, k, change);", "for (const i of [0, 1, 2]) { if (i === k) break; C }",
];
let serial = 0;
for (const loop of loops) {
  const all = [];
  for (const [change, read] of changes) {
    for (const how of ["change(i);", "{ const f = change; f(i); }", "h.it(i);", change]) {
      const run = new Function(`const inner = (n, k, f) => { for (let i = 0; i < n; i++) { if (i === k) return i; f(i); } return -1; };
        return (o, l, u, m, g, n, k, ...rest) => { /* ${++serial} */ let v = 1, s = 0; const q = [n, k]; const change = i => { ${change} }, h = { it: change }, before = ${read};
          ${loop.replaceAll("C", how).replaceAll("R", read).replaceAll("N", `s = (s * 31 + (${read} | 0)) | 0;`)} return [s, before, ${read}]; };`)();
      for (let r = 0; r < 40; r++) all.push(attempt(() => run({ x: 1, z: 2, p: { x: 3 } }, [4, 5, 6], new Uint8Array([7, 8]), new Map([[1, 9]]), [[1, 2], [3, 4]], r % 5, (r >> 2) % 4, 1, 2)));
    }
  }
  console.log(loop, hash(all.join()));
}

function A(t) { this.t = t; this.list = [1, 0, 0]; }
function B(t) { this.s = 0; this.t = t; this.list = [2, 0, 0]; }
function C(t) { this.a = this.b = 0; this.list = [3, 0, 0]; this.t = t; }
function clamp() { while (this.t > 0 && this.list[this.t - 1] === 0) this.t--; return this.t; }
for (const it of [A, B, C]) it.prototype.clamp = clamp;
const users = [o => o.clamp() + 1, o => o.clamp() * 2, (o, p) => o.clamp() + p.clamp(), o => { let s = 0; for (let i = 0; i < 2; i++) { o.t = 3; s += o.clamp(); } return s; }];
const some = [];
for (let r = 0; r < 900; r++) for (const use of users.slice(0, 1 + (r >> 7))) some.push(attempt(() => use(r > 700 && r % 3 === 0 ? new C(3) : r & 1 ? new A(3) : new B(2), r > 800 && r % 7 === 0 ? { t: 1, list: [0], clamp } : r === 899 ? null : new B(3))));
console.log(hash(some.join()));
