// Prints the same in every engine.
"use strict";
const say = typeof print === "function" ? print : console.log;
let seed = 1;
const random = n => (seed = (seed * 48271) % 2147483647) % n;
const pick = list => list[random(list.length)];
let digest = 0;
function note(text) {
  for (let i = 0; i < text.length; i++) digest = (digest * 31 + text.charCodeAt(i)) | 0;
}
function show(v, depth = 0) {
  if (!Array.isArray(v)) return typeof v === "object" && v !== null ? "o" + v.id : Object.is(v, -0) ? "-0" : typeof v + String(v);
  return depth > 2 ? "[]" : v.length + "[" + Object.keys(v).map(k => k + ":" + show(v[k], depth + 1)).join() + "]";
}
const objects = [0, 1, 2].map(id => ({ id, toString: () => "o" + id }));
const value = () => pick([random(10), random(1000), -random(5), 0.5, NaN, -0, "s" + random(5), undefined, null, true, pick(objects), 2 ** 40]);
const index = a => pick([0, 1, -1, 2, -2, random(a.length + 1), -random(a.length + 1), a.length, a.length + 3, Infinity, -Infinity, undefined, NaN]);
function fresh() {
  const a = [];
  const n = pick([0, 1, 2, 5, 20, 130, 300, 700]);
  for (let i = 0; i < n; i++) a.push(value());
  if (random(3) === 0) for (let i = 0; i < n; i++) if (random(4) === 0) delete a[i];
  return a;
}
function meddle(a) {
  switch (random(14)) {
    case 0: a.length = random(a.length + 1); break;
    case 1: a.push(value()); break;
    case 2: a.shift(); break;
    case 3: a.pop(); break;
    case 4: delete a[random(a.length + 1)]; break;
    case 5: a[random(a.length + 5)] = value(); break;
    case 6: if (random(20) === 0) Object.defineProperty(a, random(a.length + 1), { value: 1, writable: true, configurable: true, enumerable: false }); break;
    case 7: a.unshift(value()); break;
  }
}
const sly = (a, v) => (random(5) ? v : { valueOf() { meddle(a); return v; } });
function callback(a, result) {
  const often = pick([0, 0, 3, 30]);
  return (...args) => {
    if (often && random(often) === 0) meddle(a);
    note(show(args[0], 3) + show(args[1], 3));
    return result(...args);
  };
}
const order = (x, y) => (String(x) < String(y) ? -1 : String(x) > String(y) ? 1 : 0);
const steps = [
  a => a.push(value(), value()), a => a.pop(), a => a.shift(), a => a.unshift(value(), value()),
  a => { for (let i = random(200); i > 0; i--) { note(show(a.shift())); if (random(2)) a.push(value()); if (random(9) === 0) note(show(a[random(a.length + 1)]) + a.length); } },
  a => { for (let i = random(400); i > 0; i--) { note(show(pick([() => a.unshift(i), () => a.unshift(i, value()), () => a.unshift(), () => a.splice(0, random(6)), () => a.pop(), () => a.shift(), () => a.push(i), () => a[random(a.length + 1)]])())); } },
  a => { for (let i = random(300); i > 0; i--) a.unshift(i); for (let i = random(400); i > 0; i--) note(show(a.pop())); },
  a => a.splice(sly(a, index(a)), sly(a, index(a)), ...Array.from({ length: random(4) }, value)), a => a.splice(index(a)), a => a.splice(),
  a => a.slice(sly(a, index(a)), sly(a, index(a))), a => a.concat(a, value(), [value(), , value()]), a => a.reverse(),
  a => a.fill(value(), sly(a, index(a)), sly(a, index(a))), a => a.copyWithin(sly(a, index(a)), sly(a, index(a)), sly(a, index(a))),
  a => a.indexOf(value(), sly(a, index(a))), a => a.lastIndexOf(value(), sly(a, index(a))), a => a.includes(value(), sly(a, index(a))),
  a => a.lastIndexOf(value()), a => a.at(sly(a, index(a))), a => a.join(pick([undefined, "", "-", "ab", "一"])), a => a.sort(), a => a.sort(order),
  a => a.toSorted(), a => a.toSorted(order), a => a.toReversed(), a => a.toSpliced(sly(a, index(a)), sly(a, index(a)), value()),
  a => [...a.with(sly(a, index(a)), value())], a => [a, [a, [1]]].flat(pick([0, 1, 2, Infinity])), a => a.flatMap(callback(a, x => [x, x])),
  a => a.map(callback(a, x => x)), a => a.filter(callback(a, () => random(2))), a => a.forEach(callback(a, () => 0)),
  a => a.some(callback(a, () => random(50) === 0)), a => a.every(callback(a, () => random(50))), a => a.find(callback(a, () => random(50) === 0)),
  a => a.findIndex(callback(a, () => random(50) === 0)), a => a.findLast(callback(a, () => random(50) === 0)),
  a => a.findLastIndex(callback(a, () => random(50) === 0)), a => a.reduce(callback(a, (s, x) => x)), a => a.reduceRight(callback(a, (s, x) => x), 0),
  a => [...a], a => Array.from(a), a => Array.from(a, callback(a, x => x)), a => [...a.entries()], a => [...a.keys()],
  a => { let n = 0; for (const x of a) { note(show(x)); if (random(9) === 0) meddle(a); if (++n > 900) break; } },
  a => { a[a.length + pick([1, 500, 2000, 70000, 2 ** 31])] = value(); a.length = random(400); },
  a => { a.length += random(50); }, a => { a.extra = value(); }, a => { for (const k in a) note(k); }, a => { const [x, y, ...z] = a; return [x, y, z]; },
  a => { const n = 70000 + random(100); for (let i = n; i > n - 12000; i--) a[i] = i; a.length = 70010; a.splice(200, 69700); },
  a => { if (random(8) === 0) pick([Object.freeze, Object.seal, Object.preventExtensions])(a); },
  a => { if (random(8) === 0) Object.defineProperty(a, "length", { writable: false }); },
];
const measures = [
  (x, y) => x - y, (x, y) => y - x, (x, y) => x.id - y.id, (x, y) => y.id - x.id, (x, y) => x[1] - y[1], (x, y) => y.length - x.length,
  (x, y) => x[0] - y[1], (x, y) => (y = x.id) - (x = y), (x, y) => x - x, function (x, y) { return y[0] - x[0]; },
];
const measured = [() => random(50), () => random(50) / 4 - 3, () => pick([0, -0, Infinity, -Infinity, 1e300, -5e-324, random(9)]), () => ({ id: random(9) }), () => [random(5), random(5)], () => "abc".slice(random(4)), () => [7, 7]];
steps.push(() => {
  const make = pick(measured), by = random(measures.length), a = Array.from({ length: pick([random(200), 900]) }, make);
  return by === 6 && make !== measured.at(-1) ? 0 : a.sort(measures[by]);
});
steps.push(() => Array.from({ length: pick([5, 900]) }, () => "ab".repeat(random(2)) + pick(["", "\0", "\xff", "\u0100", "\ud800", "zzzzzzz", random(99)]) + random(30)).sort());
class Sub extends Array {}
function round(indexedProto) {
  let a = fresh();
  if (random(8) === 0) Object.setPrototypeOf(a, Sub.prototype);
  for (let i = 0; i < 12; i++) {
    const step = random(steps.length);
    try {
      note(show(steps[step](a)));
    } catch (e) {
      note(e.name);
    }
    note(show(a));
    if (a.length > 3000) a = fresh();
  }
}
for (let i = 0; i < 3000; i++) {
  if (i === 2400) Array.prototype[3] = "inherited";
  round();
  if (i % 50 === 49) say(i + " " + digest);
}

{
  const out = [];
  let seed = 7;
  const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8;
  const by = (list, f) => list.sort(f);
  for (let round = 0; round < 60; round++) {
    const list = Array.from({ length: round % 7 === 0 ? 100 + round : round % 20 }, (_, i) => ({ key: next() % 10, i }));
    if (round > 50 && list.length > 3) { delete list[1]; list[2] = undefined; }
    by(list, (x, y) => x.key - y.key);
    out.push(list.map(x => (x ? x.key + ":" + x.i : x)).join() + " " + list.length + Object.keys(list).length);
  }
  out.push(by([3, 1, 2], (x, y) => x > y).join(), by([3, 1, 2], () => NaN).join(), by([3, 1, 2], (x, y) => ({ valueOf: () => x - y })).join());
  const shrinking = [5, 4, 3, 2, 1];
  out.push(by(shrinking, (x, y) => ((shrinking.length = 0), x - y)).join());
  for (const bad of [() => 1n, () => { throw new RangeError("no"); }]) try { by([2, 1], bad); } catch (e) { out.push(e.name); }
  try { by(Object.freeze([2, 1]), (x, y) => x - y); } catch (e) { out.push(e.name); }
  console.log(out.join("\n"));
}
{
  const rank = s => s.length % 7, log = [];
  let drift = 0, calls = 0;
  const moving = x => x.n + (drift++ >> 1), odd = x => (x.n % 5 === 0 ? NaN : x.n), big = x => BigInt(x.n), far = x => (x.n % 3 ? Infinity : x.n);
  const exact = (list, key, sign) => list.map((x, i) => [x, i]).sort((p, q) => (sign * key(p[0]) < sign * key(q[0]) ? -1 : sign * key(p[0]) > sign * key(q[0]) ? 1 : p[1] - q[1])).map(p => p[0]);
  for (let round = 0; round < 300; round++) {
    const n = [0, 1, 2, 3, 5, 9, 63, 64, 65, 200][round % 10];
    const list = Array.from({ length: n }, (_, i) => ({ n: (i * 7919 + round * 31) % 23, at: { x: ((i * 104729 + round) % 11) / 4 - 1 }, s: "x".repeat((i * 13 + round) % 17), i, d: i % 9 }));
    const ids = l => l.map(x => x.i).join();
    const same = (got, key, sign) => ids(got) === ids(exact(list, key, sign));
    log.push(same(list.slice().sort((a, b) => rank(a.s) - rank(b.s)), x => rank(x.s), 1), same(list.slice().sort((a, b) => b.at.x - a.at.x), x => x.at.x, -1));
    log.push(same(list.slice().sort(function (a, b) { return new Date(a.d) - new Date(b.d); }), x => x.d, 1), same(list.toSorted((a, b) => Math.abs(b.n - 9) - Math.abs(a.n - 9)), x => Math.abs(x.n - 9), -1));
    log.push(same(list.slice().sort((a, b) => moving(a) - moving(b)), x => x.n, 1), same(list.slice().sort((a, b) => far(a) - far(b)), far, 1));
    log.push(list.slice().sort((a, b) => odd(a) - odd(b)).length === n, same(list.slice().sort((a, b) => rank(a.s) - rank(a.s)), x => 0, 1));
    try { list.slice().sort((a, b) => big(a) - big(b)); log.push(n < 2); } catch (e) { log.push(e instanceof TypeError); }
    try { calls = 0; list.slice().sort((a, b) => (++calls > 3 ? a.no.such : a.at.x) - (++calls > 3 ? b.no.such : b.at.x)); log.push(n < 3); } catch (e) { log.push(e instanceof TypeError); }
    log.push(same(list.slice().sort((a, b) => [3, a.n, 1].sort((p, q) => Math.abs(p) - Math.abs(q))[1] - [3, b.n, 1].sort((p, q) => Math.abs(p) - Math.abs(q))[1]), x => [3, x.n, 1].sort((p, q) => p - q)[1], 1));
    const inner = x => [3, x.n, 1].sort((p, q) => Math.abs(p) - Math.abs(q))[1];
    log.push(same(list.slice().sort((a, b) => inner(a) - inner(b)), inner, 1), new Int16Array(list.map(x => x.n - 9)).sort((a, b) => Math.abs(a) - Math.abs(b)).join() === exact(list, x => Math.abs(x.n - 9), 1).map(x => x.n - 9).join());
    const holes = [5, , -3, undefined, 4, -9]; holes.sort((a, b) => Math.abs(a) - Math.abs(b)); log.push(holes.join() === "-3,4,5,-9,," && !(5 in holes));
    const shrinks = [5, -3, 4, -9, 1]; shrinks.sort((a, b) => Math.abs(shrinks.pop() ? a : a) - Math.abs(shrinks.pop() ? b : b)); log.push(shrinks.join() === "1,-3,4,5,-9");
  }
  console.log("by keys", log.length, log.filter(x => !x).length);
  for (let n = 30; n < 140; n += 7) {
    const q = Array.from({ length: n }, (_, i) => i); let sum = 0;
    for (let i = 0; i < 400; i++) { sum = (Math.imul(sum, 31) + (q.shift() ?? -1) + q.length + (i % 50 < n % 13 ? (q[3] ?? 0) : 0)) | 0; if (i % (3 + n % 9)) q.push(i); if (i % 90 === 89) q.extra = q.slice(1, 4).join(); if (i % 70 === 69) q.unshift(7, 8); }
    console.log("queue", n, sum, q.length, Object.keys(q).length, q.extra);
  }
  console.log([0, -0, NaN, 1.5, null, undefined, true, 2n].map(v => [[1, , -0, 1.5, 2n, null, undefined, true, NaN].indexOf(v), ["aa", "bb", "cc", "dd", "e", "", 1, "ff", "g" + "g", "中中"].indexOf("ggg".slice(1))].join()).join(" "));
}
{
  let seed = 7, h = 0;
  const below = n => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) % n;
  const key = x => x.k;
  const inner = x => [3, 1, 2, x.k].sort((p, q) => Math.abs(p) - Math.abs(q))[3];
  const add = all => all.forEach(e => (h = (Math.imul(h, 31) + e.i) | 0));
  for (let n = 0; n < 70; n++) {
    for (let r = 0; r < 3; r++) {
      const a = Array.from({ length: n }, (_, i) => ({ k: r === 2 ? [Infinity, -Infinity, 0, -0, 1.5][below(5)] : below(r === 0 ? 3 : 1000) - 20, i }));
      add(a.slice().sort((x, y) => key(x) - key(y)));
      add(a.toSorted((x, y) => key(y) - key(x)));
      if (r < 2) add(a.slice().sort((x, y) => inner(x) - inner(y)));
    }
  }
  console.log("by keys, within one another", h);
  const texts = ["", "a", "bc", "def", "ghijklmno", "pqrstuvwxyz012345", "é", "中", "文字", "😀😀😀", "一二三四五六七八九十"];
  for (let i = 0; i < 3000; i++) {
    const from = below(2) * 7;
    const joined = Array.from({ length: below(11) }, () => texts[from + below(from === 0 ? 7 + below(2) : 4)]).join(["", "", ",", " - ", "123456789", "、"][below(6)]);
    for (let k = 0; k < joined.length; k++) h = (Math.imul(h, 31) + joined.charCodeAt(k)) | 0;
  }
  console.log("short joins", h);
}
{
  let seed = 11, h = 0;
  const below = n => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) % n;
  const note = v => (h = (Math.imul(h, 31) + (typeof v === "number" ? v : String(v).length)) | 0);
  for (let round = 0; round < 40; round++) {
    const a = Array.from({ length: round === 7 ? 9000 : round === 21 ? 3000 : 30 + below(90) }, (_, i) => i);
    if (round % 5 === 0) delete a[45];
    for (let i = 0; i < (round % 14 === 7 ? 12000 : 400); i++) {
      const what = below(round % 14 === 7 && i % 3000 > 0 ? 91 : 100);
      if (what < 48) note(a.shift());
      else if (what < 90) note(a.push(i));
      else if (what < 94) note(a[below(a.length + 2)]);
      else if (what < 95) note(a.pop());
      else if (what < 96) note(a.unshift(-i));
      else if (what < 97) note((a[a.length + below(3)] = i));
      else if (what < 98) note((a.length = Math.max(a.length - below(3), 0) + below(3)));
      else if (i % 9 === 0) note([a.join(), JSON.stringify(a), Object.keys(a), [...a], a.slice(2), a.indexOf(i - 3), a.push(1, 2)][below(7)]);
      note(a.length);
    }
  }
  console.log("shifted", h);
}
