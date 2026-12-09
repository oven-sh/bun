// Loops in which a call is seldom. What it changes is seen by the next round.
let serial = 0;
const hash = s => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };
const far = f => JSON.parse("1", () => f());
const changes = ["m.bytes = new Uint8Array(8).fill(3)", "m.bytes.buffer.transfer()", "m.list.length = 2", "m.list = [9, 9.5, 'x']", "m.list[1] = 'y'", "m.step = 2", "m.step = 0.5", "m.step = '1'", "delete m.step",
  "Object.defineProperty(m, 'step', { get: () => 3 })", "Object.setPrototypeOf(m, { add: (a, b) => a - b })", "m.add = (a, b) => a * b", "outer.v++", "m.extra = 1", "Object.freeze(m)", "throw new Error('far')", "m.at = 900", "m.at = 'end'"];
const loops = [
  "for (let i = 0; i < n; i++) { U; if (i % 50 === 49) C; T; }", "for (let i = 0; i < n; i++) { if (i % 50 !== 49) { U; continue; } C; T; }", "let i = 0; do { U; if (i % 50 === 49) C; T; } while (++i < n);",
  "for (let i = 0; ; i++) { switch (i % 50) { case 0: U; break; case 1: T; break; case 2: U; case 3: T; continue; case 49: C; break; case 48: if (i >= n) return s; default: U; } T; }",
  "for (let i = 0; i < n; i++) { U; if (i % 50 === 49) for (let j = 0; j < 2; j++) C; T; }", "for (let k = 0; k < 2; k++) for (let i = 0; i < n; i++) { U; if (i % 50 === 49) { C; if (k) break; } T; }",
  "out: for (let k = 0; k < 3; k++) { for (let i = 0; i < n; i++) { U; if (i % 50 === 49) { C; if (i > 90) continue out; } T; } s += 'e'; }", "for (let i = 0; i < n; i++) { try { U; if (i % 50 === 49) C; } catch (e) { s += e.message; } T; }",
  "for (let i = 0; i < n; i++) { try { U; if (i % 50 === 49) C; } finally { T; } }", "for (const i of all) { U; if (i % 50 === 49) C; T; }", "let i = 0; const once = () => { if (i % 50 === 49) C; }; for (; i < n; i++) { U; once(); T; }",
  "let o = { a: 0 }; for (let i = 0; i < n; i++) { U; o = { a: o.a + 1 }; if (i % 50 === 49) C, (s += far(() => o.a)); T; } s += o.a;", "let x = 0; for (let i = 0; i < n; i++) { U; if (i % 50 === 49) x = C; else if (i % 50 === 20) x = 0.5; s += x; T; }",
  "m.at = 0; for (let left = 300; m.at < n && left-- > 0; m.at++) { const i = m.at; U; if (i % 50 === 49) C; T; }", "for (let i = 0; i < n; i++) { U; if (i % 50 === 49) C; for (let j = 0; j < 3; j++) T; }",
];
class Twice { add(a, b) { return a + 2 * b; } }
class Less { add(a, b) { return a - b; } }
const plain = { add: (a, b) => a + b }, makers = [() => Object.create(plain), () => new Twice(), () => new Less()];
for (const [loop, kinds] of loops.flatMap(it => [[it, 1], [it, 3]])) {
  const all = [];
  for (const change of changes) {
    const source = loop.replaceAll("U", "t = m.add(t, m.step) + m.bytes[i & 7] + m.list[i & 1] + outer.v").replaceAll("T", "s = (s + t + m.step).slice(-40)").replaceAll("C", `far(() => { if (now) { ${change}; } return i; })`);
    const run = new Function("far", "outer", "all", `/* ${++serial} */ return (m, n, now) => { let s = "", t = 0; ${source} return s; };`)(far, { v: 1 }, Array.from({ length: 120 }, (_, i) => i));
    for (let r = 0; r < 8; r++) {
      const m = Object.assign(kinds === 1 ? Object.create({ add: (a, b) => a + b }) : makers[r % kinds](), { bytes: new Uint8Array(8).fill(1), list: [1, 2, 3], step: 1, at: 0 });
      try { all.push(run(m, 120, r === 5 || r === 6)); } catch (e) { all.push(e.name); }
    }
  }
  console.log(loop, kinds, hash(all.join()));
}
