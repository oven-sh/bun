{
  class Bag { constructor(n) { this.n = n; } *[Symbol.iterator]() { for (let i = 0; i < this.n; i++) yield i < 2 || this.n < 5 ? i : "t" + i; } }
  const three = { *[Symbol.iterator]() { yield 1; yield 2; yield 3; } }, log = [];
  const byHand = n => ({ [Symbol.iterator]() { let i = 0; return { next: () => (i === 3 && n > 280 ? 5 : { done: i >= (n & 3) + 1, value: i++ }), return() { log.push("closed"); return {}; } }; } });
  const told = { *[Symbol.iterator]() { yield 0; yield new Error("x").stack.split("\n").slice(1, 4).map(l => l.trim().split(" ")[1]).join(); } };
  const sum = (...all) => all.length + all[0];
  const all = [
    i => [...three, i].join(),
    i => [i, ...new Bag(i > 200 ? 6 : i & 3)].join(),
    i => { try { return [...byHand(i)].join() + log.join(); } catch (e) { return e.name + e.message + log.join(); } },
    function asks(i) { return [...told].join(); },
    i => sum(...three, ...new Bag(2)),
    i => { if (i === 290) three[Symbol.iterator] = 1; try { return [...three].length; } catch (e) { return e.message; } },
  ];
  let h = 0;
  for (let i = 0; i < 300; i++) for (const f of all) { let v; try { v = f(i); } catch (e) { v = e.name; } for (const c of String(v)) h = (h * 31 + c.charCodeAt(0)) | 0; }
  console.log("spreads of what scripts iterate", h);
}
{
  const log = [];
  function* three() { yield 1; yield 2; yield 3; }
  function* count(n) { for (let k = 0; k < n; k++) yield k; }
  function* range(a, b, step = 1) { for (let i = a; i < b; i += step) yield i; return "end"; }
  function* both(n) { for (let i = 0; i < n; i++) { yield i; yield -i - 0.5; } }
  function* either(n) { yield "head"; for (let i = 0; i < n; i++) if (i & 1) yield i; else yield "e" + i; yield "tail"; }
  function* each(a) { for (const x of a) yield x; }
  function* twice(n) { for (const x of count(n)) yield x * 2; }
  function* odd(n) { for (const x of twice(n)) if (x % 4) yield x; }
  function* cross(a, b) { for (const x of a) for (const y of b) yield x * 10 + y; }
  function* tidy(n) { try { for (let i = 0; i < n; i++) yield i; } finally { log.push("f" + n); } }
  function* stubborn(n) { try { yield n; yield n + 1; } finally { yield "more"; log.push("never"); } }
  function* fails(n, at) { for (let i = 0; i < n; i++) { if (i === at) throw new RangeError("at " + i); yield i; } }
  function* catches(n, f) { for (let i = 0; i < n; i++) { let v; try { v = f(i); } catch (e) { v = e.message; } yield v; } }
  function* pairs(n, i) { for (let k = 0; k < n; k++) yield k === 2 && i % 50 === 49 ? new Set([k, i]) : k === 1 ? [k] : [k, i]; }
  function* entries(o) { for (const k in o) yield [k, o[k]]; }
  function* shut(n) { for (let i = 0; i < n; i++) yield () => i + n; }
  function* sent(n) { let s = ""; for (let i = 0; i < n; i++) s += yield s.length; }
  function* none() {}
  function* fib() { let [a, b] = [0, 1]; for (;;) { yield a; [a, b] = [b, a + b]; } }
  function* trace(i) { yield 1; yield i % 40 === 39 ? new Error("x").stack.split("\n").slice(1, 3).map(l => l.trim().split(" ")[1]).join() : 2; }
  function* odds(o) { for (let n = o; n; n = n.next) yield n.v; }
  class Span { constructor(a, b) { this.a = a; this.b = b; } *[Symbol.iterator]() { for (let i = this.a; i < this.b; i++) yield i; } *back() { for (let i = this.b; i-- > this.a; ) yield i; } }
  const kind = i => (i < 120 ? i : i < 200 ? i + 0.5 : i < 260 ? "t" + i : i);
  const all = [
    i => { let t = 0; for (const v of three()) t += v * i; return t; },
    i => { let t = 0; for (const v of count(i & 7)) t += v; return t; },
    i => { let t = ""; for (const v of range(kind(i), i + 3, i > 280 ? 2 : undefined)) t += v; return t; },
    i => { let t = 0; for (const v of both(i & 3)) t += v; return t; },
    i => { let t = ""; for (const v of either(i % 5)) t += v; return t; },
    i => { let t = 0; for (const v of each(i < 150 ? [1, 2, i] : i < 220 ? new Set([i, 3]) : "12")) t += v; return t; },
    i => { let t = 0; for (const v of odd(i & 7)) t += v; return t; },
    i => { let t = 0; for (const v of cross([1, 2, i & 3], [4, 5])) t += v; return t; },
    i => { let t = 0; for (const v of tidy(4)) { if (v === (i & 7)) break; t += v; } return t + log.splice(0).join(); },
    i => { for (const v of tidy(3)) if (v === (i & 3)) return v + "r" + log.length; return log.splice(0).join(); },
    i => { let t = ""; for (const v of stubborn(i)) { t += v; if (i & 1) break; } return t + log.splice(0).join(); },
    i => { let t = 0; try { for (const v of fails(4, i % 60)) t += v; } catch (e) { t += e.message; } return t; },
    i => { let t = 0; try { for (const v of tidy(4)) { if (i % 30 === 29 && v === 2) throw new Error("body"); t += v; } } catch (e) { t += e.message; } return t + log.splice(0).join(); },
    i => { let t = ""; for (const v of catches(3, k => { if (k === 1 && i % 20 === 19) throw new Error("c"); return kind(i); })) t += v; return t; },
    i => { let t = ""; for (const [a, b] of pairs(4, i)) t += a + ":" + b; return t; },
    i => { let t = ""; for (const [a] of pairs(3, i)) t += a; for (const [, b] of pairs(3, i)) t += b; return t; },
    i => { let t = ""; try { for (const [a, b] of each([[1, 2], i % 70 === 69 ? 5 : [3, 4]])) t += a + b; } catch (e) { t += e.name; } return t; },
    i => { let t = ""; for (const [k, v] of entries({ a: i, b: kind(i) })) t += k + v; return t; },
    i => { const fs = []; for (const f of shut(3)) fs.push(f); return fs.map(f => f() + i).join(); },
    i => { let t = 0; for (const v of sent(i & 3)) t += v; return t; },
    i => { let t = i; for (const v of none()) t += v; return t; },
    i => { let t = 0; for (const v of fib()) { if (v > i * i * i * i) break; t = v; } return t; },
    i => { let t = ""; for (const v of trace(i)) t += v; return t; },
    i => { let t = 0; for (const v of odds({ v: i, next: { v: kind(i), next: i > 230 ? { w: 1, v: 2 } : null } })) t += v; return t; },
    i => { let t = 0; for (const v of new Span(i, i + 3)) t += v; for (const v of new Span(0, 3).back()) t = t * 2 + v; return t; },
    i => { const g = count(3); let t = 0; for (const v of g) { t += v; if (i & 1) break; } return t + String(g.next().done); },
    i => { const g = count(4); let t = 0; for (const v of g) t += v + (i % 9 === 0 ? g.next().value : 0); return t; },
    i => { const g = three(); if (i & 1) { let t = 0; for (const v of g) t += v; return t; } return g.next().value; },
    i => { let t = 0; a: for (const x of count(3)) { for (const y of three()) { if (y === 2 && x === (i & 3)) continue a; if (x + y === 5 && i & 4) break a; t += x * y; } t++; } return t; },
    i => [...three(), ...count(i & 3)].join(),
    i => count(3).next().value + i,
    i => { const g = three(); const [a, b] = [g.next(), g.next()]; return a.value + b.value + i + String(b.done) + g.next().value + g.next().done; },
    i => { let t = 0; for (const v of count(3)) { t += v; if (i === 270 && v === 1) count.prototype.return = () => (log.push("own"), {}); if (v === 1 && i & 1) break; } return t + log.splice(0).join(); },
    i => { let t = 0; for (const v of three()) { t += v; if (i === 280 && v === 1) Object.getPrototypeOf(three.prototype).next2 = 1, (three.prototype.next = () => ({ done: true })); } return t; },
    i => { if (i === 290) both.prototype = { [Symbol.iterator]: () => [7, 8].values() }; let t = 0; for (const v of both(2)) t += v; return t; },
  ];
  let h = 0;
  for (let i = 0; i < 300; i++) for (const f of all) for (const c of String(f(i))) h = (h * 31 + c.charCodeAt(0)) | 0;
  console.log("generators in their loops", h);
}
