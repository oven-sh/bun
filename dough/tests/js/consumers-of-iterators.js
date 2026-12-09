// The methods of iterators that call back, and methods of scripts that are named like those of arrays.
const log = [];
const show = v => { try { return typeof v === "function" ? "f" : (JSON.stringify(v) ?? String(v)); } catch { return "?"; } };
const list = [3, 1, 4, 1, 5, 9, 2, 6], set = new Set(list), map = new Map(list.map(v => [v, v * 2])), bytes = Uint8Array.from(list), reals = list.map(v => v + 0.5);
let closed = 0, asked = 0;
function* gen() { try { for (const v of list) yield v; } finally { closed++; } }
class Sub extends Iterator { k = 0; next() { return this.k < list.length ? { done: false, value: list[this.k++] } : { done: true, value: undefined }; } }
class Closes extends Sub { return() { closed++; return {}; } }
class Refuses extends Sub { return() { closed++; return 1; } }
class Throws extends Sub { return() { closed++; throw new RangeError("return"); } }
class Own extends Sub { [Symbol.iterator]() { asked++; return [7][Symbol.iterator](); } }
class Odd extends Iterator { k = 0; next() { return this.k++ < 2 ? { done: false, value: this.k } : 5; } }
class Late extends Iterator { k = 0; get next() { asked++; return () => ({ done: this.k > 3, value: this.k++ }); } }
class None extends Iterator {}
class Plain { k = 0; next() { return { done: this.k > 4, value: this.k++ }; } return() { closed++; return {}; } }
const sources = {
  list: "list.values()", keys: "list.keys()", pairs: "list.entries()", set: "set.values()", setPairs: "set.entries()", mapKeys: "map.keys()", mapValues: "map.values()", mapPairs: "map.entries()",
  bytes: "bytes.values()", reals: "reals.values()", text: "'a\\u{1F600}b'[Symbol.iterator]()", empty: "[].values()", gen: "gen()", sub: "new Sub()", closes: "new Closes()", refuses: "new Refuses()",
  throws: "new Throws()", own: "new Own()", odd: "new Odd()", late: "new Late()", none: "new None()", from: "Iterator.from(new Plain())", mapped: "list.values().map(v => v + 1)", genMapped: "gen().map(v => v + 1)",
  either: "(i & 1 ? gen() : new Closes())", three: "[list, set.values(), gen()][i % 3]",
};
const uses = {
  some: "$.some(v => v === 5)", none: "$.some(v => v === 77)", every: "$.every(v => v !== 4)", find: "$.find((v, k) => k === 2)", lacks: "$.find(v => v === 77)", sum: "$.reduce((s, v, k) => s + v + k, 0)", sum1: "$.reduce((s, v, k) => s + v + k)",
  each: "(n = 0, [$.forEach((v, k) => { n += k; }), n])", self: "$.some(function () { 'use strict'; return this !== undefined; }, 5)", count: "$.find(function () { return arguments.length !== 2; })", fails: "$.some(v => { if (v === 4 || i === 900) throw new EvalError('in'); })",
  trace: "(() => { try { $.forEach(function inner() { throw new Error('x'); }); } catch (e) { return e.stack.split('\\n').slice(1, 3).map(l => l.trim().replace(/[(](?!native|unknown).*/, '')).join(); } })()",
  bad: "$.some(i === 900 ? 5 : v => v === 1)", bound: "$.some(((a, v) => v === a).bind(null, 4))", native: "$.every(Boolean)", rest: "(it = $, [it.find((v, k) => k === 1), it.next?.()])", loop: "(() => { let s = ''; for (const v of $) s += v; return s; })()", leaves: "(() => { for (const v of $) if (v > 3) return v; })()",
};
const names = { list, set, map, bytes, reals, gen, Sub, Closes, Refuses, Throws, Own, Odd, Late, None, Plain };
for (const [sn, s] of Object.entries(sources)) {
  for (const [un, u] of Object.entries(uses)) {
    const f = new Function(...Object.keys(names), `return function (i) { let n, it; return ${u.replace("$", () => s)}; }`)(...Object.values(names)), seen = new Map();
    closed = asked = 0;
    for (let i = 0; i < 1000; i++) { let r; try { r = show(f(i)); } catch (e) { r = e.name + ": " + e.message; } seen.set(r, (seen.get(r) ?? 0) + 1); }
    log.push(`${sn} ${un} ${[...seen].join(" ")} ${closed} ${asked}`);
  }
}
const protos = { list: Object.getPrototypeOf([].values()), set: Object.getPrototypeOf(set.values()), gen: gen.prototype, sub: Sub.prototype };
const deeds = {
  method: p => ((p.some = () => "mine"), () => delete p.some),
  above: () => { const was = Iterator.prototype.some; Iterator.prototype.some = () => "above"; return () => (Iterator.prototype.some = was); },
  asks: p => ((p[Symbol.iterator] = function () { asked++; return [5].values(); }), () => delete p[Symbol.iterator]),
  asksAbove: () => { const was = Iterator.prototype[Symbol.iterator]; Iterator.prototype[Symbol.iterator] = function () { asked++; return this; }; return () => (Iterator.prototype[Symbol.iterator] = was); },
  next: p => { const was = Object.getOwnPropertyDescriptor(p, "next"); p.next = () => ({ done: true }); return () => (was ? Object.defineProperty(p, "next", was) : delete p.next); },
  closes: p => ((p.return = () => (closed++, {})), () => delete p.return),
  grows: () => (list.push(8), set.add(8), () => (list.pop(), set.delete(8))),
};
for (const [dn, deed] of Object.entries(deeds)) {
  for (const [sn, p] of Object.entries(protos)) {
    for (const isInside of [false, true]) {
      const f = new Function("now", ...Object.keys(names), `return function (i) { return ${sources[sn]}.some(v => (now(), v === 8 || v === 5)); }`)(() => { if (due) (due = false), (undo = deed(p)); }, ...Object.values(names));
      var due = false, undo = null, said = [];
      closed = asked = 0;
      for (let i = 0; i < 1500; i++) f(i);
      if (isInside) due = true; else undo = deed(p);
      for (let i = 0; i < 3; i++) { try { said[i] = show(f(i)); } catch (e) { said[i] = e.name; } }
      undo();
      log.push(`${dn} ${sn} ${isInside} ${said[0]} ${said[1]} ${said[2]} ${closed} ${asked} ${show(f(0))}`);
    }
  }
}
class Just { constructor(v) { this.v = v; } map(f) { return new Just(f(this.v)); } filter(f) { return f(this.v) ? this : none; } forEach(f) { f(this.v); } reduce(f, s) { return f(s, this.v); } }
class Nothing { map() { return this; } filter() { return this; } forEach() {} reduce(f, s) { return s; } }
const none = new Nothing(), Some = v => ({ v, map: f => Some(f(v)), filter: f => (f(v) ? Some(v) : none), forEach: f => void f(v), reduce: (f, s) => f(s, v) });
const kinds = { just: i => new Just(i), none: () => none, some: Some, list: i => [i, i + 1], bytes: i => Uint8Array.of(i), iter: i => [i].values(), real: i => [i + 0.5], holes: i => [, i] };
const all = Object.keys(kinds);
for (const a of all) for (const b of all) {
  const f = new Function("return function (x) { let n = 0; const y = x.map(v => v + 1).filter(v => v & 1); y.forEach(v => { n += v; }); return n; }")(), g = new Function("return function (x) { return x.reduce((s, v) => s + v, 1); }")();
  let sum = 0;
  for (let i = 0; i < 1200; i++) { const kind = i === 1100 ? "some" : i === 1150 ? "list" : i % 3 ? a : b; sum += f(kinds[kind](i)) + g(kinds[kind](i)); }
  log.push(`${a} ${b} ${sum}`);
}
for (const other of [new Set([1, 2]), new Map([[1, 2]]), { forEach(f) { f(9); } }, new Uint8Array(2), { forEach: null }, null]) {
  const f = new Function("return function (x) { let n = 0; x.forEach(v => { n += v + 1; }); return n; }")();
  let sum = 0;
  for (let i = 0; i < 1200; i++) try { sum += f(i & 1 ? [1, 2, 3] : other); } catch (e) { sum += e.name.length; }
  log.push("each " + sum);
}
try { new Iterator(); } catch (e) { log.push(e.name); }
try { Reflect.construct(Sub, [], Iterator); log.push("made"); } catch (e) { log.push(e.name); }
for (let i = 0; i < 1500; i++) { const it = Reflect.construct(Sub, [], i === 1400 ? Object : Closes); if (i >= 1399 && i <= 1401) log.push(`${it instanceof Closes} ${it.k}`); }
console.log(log.join("\n"));
