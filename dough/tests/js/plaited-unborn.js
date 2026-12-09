{
  class Bag { #all = []; list = []; add(v) { this.#all.push(v); this.list.push({ v }); return this; } get size() { return this.#all.length; } }
  const kept = [], add = (a, b, c) => a + b + c, seen = [];
  let text = "", total = 0;
  for (let i = 0; i < 800; i++) {
    const odd = i > 300 && i % 7 === 0 ? "s" : i, bag = new Bag().add(odd).add(1);
    const o = { at: { x: odd, y: [i, { z: odd }] }, gone: 1, last: [] }, p = { o }, ring = { me: null }, other = { ring };
    ring.me = other;
    o.at.y[1].z += 1;
    o.last.push(o.at);
    delete o.gone;
    if (i % 4 === 0) o.at.x = p;
    if (i % 5 === 0) kept.push(p, bag);
    total += bag.size + o.at.y.length + (o.last[0] === o.at) + (ring.me.ring === ring) + ("gone" in o) + bag.list[0].v.toString().length;
    const bound = add.bind(null, odd, 1);
    if (i === 500) Object.defineProperty(add, "name", { value: "renamed" });
    const promise = new Promise((resolve, reject) => { if (i % 3 === 0) resolve(odd); else if (i % 3 === 1) reject(i); else if (i % 9 === 2) throw odd; else if (i % 9 === 5) resolve(1), null.x; });
    if (i % 61 === 0 || i > 790) promise.then(v => seen.push("a" + v), e => seen.push("b" + e));
    else promise.catch(() => {});
    if (i % 61 === 0) new Promise(function named() { text += new Error().stack.split("\n").slice(1, 3).map(l => l.trim().split(" (")[0]).join(); });
    if (i % 53 === 0 || i > 795) text += [JSON.stringify(i % 4 ? o : bag.list), Object.keys(o), bound(2), bound.name, bound.length, new Map().size, new Set().size].join("|") + ";";
  }
  console.log("what is not born in what is not born", total, kept.length, kept[8].o.at.x === kept[8], text);
  Promise.resolve().then(() => console.log("promises made in place", seen.join()));
}
{
  const one = { d: { e: null } }, two = { d: {} }, three = { d: {} };
  let total = 0;
  for (let i = 0; i < 900; i++) {
    total += (one.d?.e?.f ?? one.z?.y ?? 1) + (two.d.x ?? two.w ?? 10) + (three.d.x ?? three.v ?? 100);
    if (i === 300) one.z = { y: 2 };
    if (i === 450) Object.prototype.w = 20;
    if (i === 500) delete Object.prototype.w;
    if (i === 600) Object.setPrototypeOf(three, { v: 200 });
    if (i === 700) delete one.z;
  }
  console.log("what a constant lacks", total);
}
{
  const [mark, kept] = [Symbol("mark"), []], names = ["one", "two"];
  const odd = i => (i < 150 ? i : i < 220 ? i + 0.5 : "t" + i);
  const shown = o => Reflect.ownKeys(o).map(k => { const d = Object.getOwnPropertyDescriptor(o, k); return String(k) + d.enumerable + d.configurable + d.writable + (d.get?.name ?? "") + (d.set?.name ?? "") + (d.value?.name ?? ""); }).join();
  const all = [
    i => { const o = { a: odd(i), get b() { return this.a + 1; } }; return o.b; },
    i => { const o = { a: i, get b() { return this.a; }, set b(v) { this.a = v * 2; } }; o.b = odd(i); return o.b + (i % 40 === 39 ? shown(o) : ""); },
    i => { const o = { set b(v) { this.a = v; }, get b() { return i; }, a: 1 }; o.b = 5; if (i % 50 === 49) kept.push(o); return o.a + o.b; },
    i => { const o = { set only(v) { this.a = v; } }; o.only = i; return String(o.only) + o.a; },
    i => { "use strict"; const o = { get only() { return i; } }; try { o.only = 1; } catch (e) { return e.name + o.only; } },
    i => { const o = { get a() { return 1; }, a: i, get c() { return 1; }, get c() { return odd(i); } }; return o.a + o.c; },
    i => { const o = { [mark]() { return odd(i); }, [names[i > 250 ? 1 : 0]]() { return 2; } }; return o[mark]() + (i % 30 === 29 ? shown(o) : ""); },
    i => { const o = { n: 0, [Symbol.iterator]() { return this; }, next() { return { done: this.n > 2, value: this.n++ + odd(i) }; } }; let t = 0; for (const v of o) t += v; return t; },
    i => { let n = i; const o = { up() { return ++n; }, get now() { return n; }, twice: () => n * 2 }; o.up(); return o.now + o.twice() + (i % 60 === 59 ? o.up.name + o.twice.name : ""); },
    i => { const o = { get self() { return o; }, v: odd(i) }; return o.self.v; },
    i => { const o = { get fails() { if (i % 45 === 44) return new Error("x").stack.split("\n")[1].trim().split(" ").slice(1, 3).join().replace(/,\(.*/, ""); return 1; } }; return o.fails; },
  ];
  let h = 0;
  for (let i = 0; i < 300; i++) for (const f of all) for (const c of String(f(i))) h = (h * 31 + c.charCodeAt(0)) | 0;
  console.log("accessors and methods that are not born", h, kept.map(shown).join("|"));
}
{
  class A {} class B extends A {} class C extends B {} class D {} function Old() {} function Sub() {}
  Object.setPrototypeOf(Sub.prototype, Old.prototype);
  const some = [new A(), new B(), new C(), new D(), new Sub(), new Old(), [], () => 1], bare = Object.create(null), seen = new Proxy({}, { getPrototypeOf: () => B.prototype });
  const sort = v => (v instanceof C ? 1 : v instanceof B ? 2 : v instanceof A ? 3 : v instanceof Old ? 4 : v instanceof Array ? 5 : v instanceof Object ? 6 : 7);
  const all = [
    i => sort(some[i & 7]),
    i => { const v = i > 200 && i & 1 ? i : some[i & 7]; if (v instanceof A) return "a"; return "no"; },
    i => { const v = i > 210 ? bare : some[i & 3]; if (v instanceof Object) return "o"; return "no"; },
    i => { const v = i > 220 ? (i & 1 ? seen : Object.create(seen)) : some[i & 3]; if (v instanceof A) return "a"; return "no"; },
    i => { if (i === 230) Object.setPrototypeOf(D.prototype, C.prototype); return sort(some[3]); },
    i => { if (i === 240) Object.setPrototypeOf(B.prototype, Old.prototype); return sort(some[i & 7]) + "" + sort(some[2]); },
    i => { if (i === 250) Object.setPrototypeOf(Old.prototype, A.prototype); const v = some[i & 7]; return v instanceof A ? "a" : "no"; },
    i => { const v = some[i & 7]; let t = 0; if (v instanceof Sub) t++; if (i === 260) Object.setPrototypeOf(v, D.prototype); if (v instanceof Sub) t += 2; return t; },
    i => { if (i === 270) Old.prototype = {}; return sort(some[5]); },
    i => { if (i === 280) Object.defineProperty(C, Symbol.hasInstance, { value: () => true }); return sort(some[i & 7]); },
  ];
  let h = 0;
  for (let i = 0; i < 300; i++) for (const f of all) { let v; try { v = f(i); } catch (e) { v = e.name; } for (const c of String(v)) h = (h * 31 + c.charCodeAt(0)) | 0; }
  console.log("lineages", h);
}
{
  const m = new Map(), s = new Set(), keys = ["a", "b", 3, {}, 1.5, "c" + 1], other = new Map();
  const all = [
    i => { const k = keys[i % 6]; if (!m.has(k)) m.set(k, []); m.get(k).push(i); return m.get(k).length; },
    i => { const k = i & 31; if (!m.has(k)) { if (i & 1) m.set(k, [i]); } return String(m.get(k)); },
    i => { const k = "t" + (i & 15); let v = other.get(k); if (v === undefined) other.set(k, (v = 0)); else if (i % 7 === 0) other.delete("t" + (i & 3)); other.set(k, v + 1); return other.get(k) + "" + other.size; },
    i => { const k = i % 9; if (s.has(k)) { if (i > 200) s.clear(); } else s.add(k); return s.has(k) + "" + s.size; },
    i => { const k = keys[i & 1]; if (i & 2) other.set(k, i); else other.set("z" + (i & 7), i); return other.get(k); },
    i => { const n = new Map(); for (let k = 0; k < 12; k++) { if (!n.has(k & 7)) n.set(k & 7, 0); n.set(k & 7, n.get(k & 7) + i); } return [...n.values()].join(); },
  ];
  let h = 0;
  for (let i = 0; i < 300; i++) for (const f of all) { let v; try { v = f(i); } catch (e) { v = e.name; } for (const c of String(v)) h = (h * 31 + c.charCodeAt(0)) | 0; }
  console.log("places over a meeting", h);
}
{
  function who(a, b) { return String(this) + a + b; }
  class W { constructor(n) { this.n = n; this.tell = this.tell.bind(this); } tell() { return this.n; } }
  const odd = Object.assign(function (a) { return a; }, { p: 1 });
  const all = [
    i => { const f = who.bind(i); return f(1, 2) + f.name + f.length; },
    i => { const { tell } = new W(i); return tell() + tell.name; },
    i => { const f = who.bind("t"); f.listener = who; f.n = i; return Object.keys(f) + f(f.n) + (f.listener === who) + Object.getOwnPropertyNames(f); },
    i => (i > 200 ? odd : who).bind(null).name + (i > 220 ? Math.max : who).bind(0).length + new (who.bind(1))(i).constructor.name,
    i => { if (i === 250) Object.defineProperty(who, "name", { value: "other" }); return who.bind(1).name; },
  ];
  let h = 0;
  for (let i = 0; i < 300; i++) for (const f of all) { let v; try { v = f(i); } catch (e) { v = e.name; } for (const c of String(v)) h = (h * 31 + c.charCodeAt(0)) | 0; }
  console.log("bound to this alone", h);
}

// What meets its like from the other way stays what others refer to.
{
  function* holds(o) { yield o; }
  const all = [
    i => { let p, q; if (i & 1) { p = { x: 1 }; q = { a: p }; } else { p = { x: 2 }; q = { a: p }; } p.x++; return (q.a === p) + ":" + q.a.x; },
    i => { let q, p; if (i & 1) { p = { x: 1 }; q = [p]; } else { p = { x: 2 }; q = [p, 1]; } p.x++; return (q[0] === p) + ":" + q[0].x; },
    i => { let p, q; if (i & 1) { p = [1]; q = { a: p }; } else { p = [2]; q = { a: p }; } p[0]++; return (q.a === p) + ":" + q.a[0]; },
    i => { let p, q; if (i & 1) { p = { x: 1 }; q = { a: { b: p } }; } else { p = { x: 2 }; q = { a: { b: p } }; } p.x++; return (q.a.b === p) + ":" + q.a.b.x; },
    i => { let p, q; if (i & 1) { p = { x: 1 }; q = holds(p); } else { p = { x: 2 }; q = holds(p); } p.x++; const a = q.next().value; return (a === p) + ":" + a.x; },
    i => { let p, q; if (i & 1) { p = [1, 2]; q = p.values(); } else { p = [3, 4]; q = p.values(); } p[0] = 9; return q.next().value; },
  ];
  const seen = new Set();
  for (let i = 1; i < 1000; i++) for (const [k, f] of all.entries()) seen.add(k + ":" + f(i));
  console.log("met", [...seen].join());
}

// What is replaced in each round goes round in parts.
{
  class V { constructor(x, y) { this.x = x; this.y = y; } add(o) { return new V(this.x + o.x, this.y + o.y); } }
  const row = Array.from({ length: 12 }, (_, k) => k), start = new V(1, 2), kept = [], odd = [0.5, "s", null, { valueOf: () => kept.length }];
  const all = [
    (i, v) => { let p = { x: 0, y: v }; for (let k = 0; k < i % 13; k++) p = { x: p.x + k, y: p.y }; return JSON.stringify(p); },
    (i, v) => { let p = start; for (let k = 0; k < i % 13; k++) p = p.add({ x: v, y: k }); return (p === start) + JSON.stringify(p) + start.x; },
    (i, v) => { const first = { n: 0 }, last = row.slice(0, i % 13).reduce((a, x) => ({ n: a.n + x + v }), first); first.n++; return (last === first) + ":" + last.n; },
    (i, v) => row.reduce(([lo, hi], x) => [Math.min(lo, x * v), Math.max(hi, x * v)], [9, -9]).join(),
    (i, v) => { let p = { x: 0 }; for (let k = 0; k < 12; k++) { if (i > 300 && k === 5) kept[0] = p; p.x++; p = { x: p.x + v }; } return p.x + ":" + kept[0]?.x; },
    (i, v) => { let p = { x: 0 }, q = { x: 1 }; for (let k = 0; k < i % 13; k++) [p, q] = [q, { x: p.x + q.x + v }]; return p.x + ":" + q.x + (p === q); },
    (i, v) => { let p = { x: 0 }, q = p; for (let k = 0; k < i % 13; k++) { p.x += 2; p = { x: p.x + v }; } return p.x + ":" + q.x + (p === q); },
    (i, v) => { let p = { x: 0, up: null }; for (let k = 0; k < i % 13; k++) p = { x: k, up: p }; let n = 0; for (; p; p = p.up) n++; return n; },
    (i, v) => { let p = { x: 0 }; for (let k = 0; k < 12; k++) { if (k === i % 29) break; if (k & 1) continue; p = i > 350 && k > 8 ? { y: 1, x: p.x } : { x: p.x + v }; } return JSON.stringify(p); },
    (i, v) => { let p = [0, 1]; try { for (let k = 0; k < 12; k++) { p = [p[1], p[0] + v]; if (i > 320 && k === 7) throw p; } } catch (e) { return (e === p) + p.join(); } return p.join(); },
    (i, v) => { let s = { a: 0, b: "b", c: row }; for (let k = 0; k < 12; k++) for (let m = 0; m < (i & 3); m++) s = { ...s, a: s.a + v }; return s.a + s.b + (s.c === row); },
    (i, v) => { const a = { lo: 9, hi: -9, n: "n" }; for (let k = 0; k < i % 13; k++) { const x = row[k] * v; if (x < a.lo) a.lo = x; if (x > a.hi) a.hi = x; } return JSON.stringify(a); },
    (i, v) => { const a = { x: 0 }, b = i & 1 ? a : { x: 5 }; if (i & 2) a.x = v; else if (i & 4) b.x = 2; return a.x + ":" + b.x + (a === b); },
    (i, v) => { const a = { x: 0, y: 0 }; switch (i & 3) { case 0: a.x = v; break; case 1: a.y = 1; case 2: a.z = 2; break; default: kept[2] = a; } a.x++; return JSON.stringify(a) + (kept[2] === a); },
    (i, v) => { const a = { s: 0 }; for (let k = 0; k < 3; k++) { for (let m = 0; m < i % 5; m++) a.s += v; if (i > 310 && k === 1) kept[3] = a; } return a.s + ":" + kept[3]?.s; },
    (i, v) => { const a = { s: 0 }, b = a; try { if (i & 1) a.s = 1; if (i > 330) v.x.y; } catch { return "c" + b.s; } return a.s; },
    (i, v) => { const first = { s: 0, n: 0 }, last = row.reduce((a, x) => { a.s += x * v; if (x & 1) a.n++; return a; }, i & 1 ? first : { s: 1, n: 1 }); return JSON.stringify([first, last]) + (first === last); },
    (i, v) => row.reduce((a, x) => { a.s += x * v; if (i > 340 && x === 4) return { s: 0.5 }; return a; }, { s: 0 }).s,
    (i, v) => { const c = [0, 0]; if (i & 1) c[0] = v; else c[1]++; if (i & 2) c[2] = 3; return c.join(); },
    (i, v) => { for (let k = 0; k < 12; k++) { const p = { k, v }; if (k === i % 15) return JSON.stringify((kept[1] = p)) + (kept[1] === p); } return "none"; },
  ];
  let h = 0;
  for (let i = 0; i < 420; i++) for (const f of all) for (const c of String(f(i, i > 380 ? odd[i & 3] : 1))) h = (h * 31 + c.charCodeAt(0)) | 0;
  console.log("in parts", h);
}
