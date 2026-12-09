const log = [];
class Own extends Error {}
const kind = i => (i % 7 === 0 ? { code: i } : i % 7 === 1 ? "t" + i : i % 7 === 2 ? new Own("o" + i) : i % 7 === 3 ? null : i % 7 === 4 ? undefined : i);
function fail(v) { throw v; }
function check(i) { if (i & 1) throw new RangeError("odd " + i); return i; }
function deep(i) { return check(i) + 1; }
function tidy(i) { try { return check(i); } finally { log.push(i); } }
function again(i) { try { return check(i); } catch (e) { e.seen = i; throw e; } }
function* some(n, at) { for (let k = 0; k < n; k++) { if (k === at) throw k; yield k; } }
class Box { constructor(i) { this.a = i; if (i % 5 === 0) throw this; this.b = i; } get c() { if (this.a % 3 === 0) throw this.a; return 1; } }
const text = e => (e instanceof Error ? e.name + e.message + e.seen + e.stack.split("\n")[1].trim().split(" ")[1] : JSON.stringify(e));
const all = [
  i => { const x = kind(i); try { throw x; } catch (e) { return text(e); } },
  i => { let s = 0; for (let k = 0; k < 4; k++) { let t = k; try { t += 10; if ((k + i) & 1) fail(k); t += 100; } catch (e) { s += e; } s += t; } return s; },
  i => { let [s, n] = ["", 0]; while (n < 3) { try { n++; fail(kind(i + n)); } catch (e) { s += text(e); if (n === (i & 3)) break; continue; } s += "never"; } return s + n; },
  i => { try { return deep(i); } catch (e) { return text(e); } },
  i => { try { return tidy(i); } catch (e) { return text(e) + log.splice(0).join(); } },
  i => { try { return again(i); } catch (e) { return text(e); } },
  i => { try { try { return check(i); } catch (e) { return fail(kind(i)); } } catch (e) { return "outer" + text(e); } },
  i => { try { try { check(i); } finally { log.push("f"); } } catch { return "ignored" + log.splice(0).join(); } return log.splice(0).join(); },
  i => { let s = 0; try { for (const v of some(4, i & 7)) s += v; } catch (e) { s += 100 * e; } return s; },
  i => { let s = 0; for (const v of some(3, 9)) { try { if (v === i % 3) fail(v); s += 1; } catch (e) { s += 10 * e; } } return s; },
  i => { let s = 0; try { [1, 2, 3].forEach(v => { if (v === (i & 3)) throw v; s += v; }); } catch (e) { s = -s - e; } return s; },
  i => { try { return new Box(i).c; } catch (e) { return text(e); } },
  i => { const fs = []; for (let k = 0; k < 2; k++) { try { let own = k + i; fs.push(() => own); fail(k); } catch (e) { fs.push(() => e + k); } } return fs.map(f => f()).join(); },
  i => { const o = { a: i, list: [i] }; try { o.a++; fail(o); } catch (e) { e.a += 2; e.list.push(1); } return o.a + o.list.join(); },
  i => { let x = i; try { x = x * 1.5; x = fail(x) + 1; } catch (e) { return x + e; } },
  i => { try { const [a, b] = { [Symbol.iterator]() { return { next() { if (i & 1) throw i; return { value: i, done: false }; }, return() { log.push("r"); return {}; } }; } }; return a + b + log.splice(0).join(); } catch (e) { return e + log.splice(0).join(); } },
];
let h = 0;
for (let i = 0; i < 400; i++) for (const f of all) for (const c of String(f(i))) h = (h * 31 + c.charCodeAt(0)) | 0;
console.log("what is thrown to a catch at hand", h);
function long(n) { let s = 0; try { for (let i = 0; ; i++) { try { if (i % 3 === 0) fail(i); s++; } catch (e) { s += e & 3; if (e > n) fail(s); } } } catch (e) { return e + 1; } }
console.log(long(30000), long(10));
