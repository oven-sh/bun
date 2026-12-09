// Prints the same in every engine.
"use strict";
const say = typeof print === "function" ? print : console.log;
let seed = 7;
const random = n => (seed = (seed * 48271) % 2147483647) % n;
const pick = list => list[random(list.length)];
let digest = 0;
function note(text) {
  for (let i = 0; i < text.length; i++) digest = (digest * 31 + text.charCodeAt(i)) | 0;
}
const objects = Array.from({ length: 50 }, (_, id) => ({ id })), symbols = [Symbol("a"), Symbol("b"), Symbol.iterator];
const show = v => (Array.isArray(v) ? v.map(show).join() : typeof v === "object" && v !== null ? "o" + v.id : Object.is(v, -0) ? "-0" : typeof v + String(v));
function key(range) {
  const n = random(range);
  return pick([n, n, n * 1024, -n, n + 0.5, "k" + n, String(n), BigInt(n), 2n ** 70n + BigInt(n), n * 2 ** 32, pick(objects), pick(symbols), pick([NaN, -0, 0, null, undefined, true, false, ""])]);
}
function round(isMap) {
  const range = pick([3, 30, 300, 3000]);
  const c = isMap ? new Map() : new Set();
  const add = () => (isMap ? c.set(key(range), random(9)) : c.add(key(range)));
  const iterators = [];
  const change = () => {
    const what = random(100);
    if (what < 40) add();
    else if (what < 70) note(show(c.delete(key(range))));
    else if (what < 72) for (let i = random(range); i > 0; i--) add();
    else if (what < 74) { let n = random(range); for (const k of c.keys()) { if (n-- <= 0) break; if (random(4)) c.delete(k); } }
    else if (what < 75) c.clear();
    else if (what < 80) { const first = c.keys().next(); if (!first.done) c.delete(first.value); }
  };
  for (let i = random(600); i > 0; i--) {
    const what = random(100);
    if (what < 50) change();
    else if (what < 60) note(show(c.has(key(range))) + c.size);
    else if (what < 65 && isMap) note(show(c.get(key(range))));
    else if (what < 70) iterators.push(pick([c.keys, c.values, c.entries]).call(c));
    else if (what < 90 && iterators.length) { const r = pick(iterators).next(); note(show(r.value) + r.done); }
    else if (what < 92) { let n = 0; c.forEach((v, k) => { note(show(k)); if (++n < 300 && random(3) === 0) change(); }); }
    else if (what < 94) { let n = 0; for (const e of c) { note(show(e)); if (++n < 300 && random(3) === 0) change(); } }
    else if (what < 95) note(show([...(isMap ? new Map(c) : new Set(c))]));
    else if (what < 97 && isMap) note(show(c.getOrInsertComputed(key(range), k => (change(), 5))) + show(c.getOrInsert(key(range), 6)));
    else if (!isMap) {
      const other = new Set(Array.from({ length: random(range) }, () => key(range)));
      const sly = { size: other.size, has: v => (random(9) || change(), other.has(v)), keys: () => other.keys() };
      const r = c[pick(["union", "intersection", "difference", "symmetricDifference", "isSubsetOf", "isSupersetOf", "isDisjointFrom"])](pick([other, c, sly]));
      note(r instanceof Set ? show([...r]) : show(r));
    }
  }
  for (const it of iterators) note(show([...it]));
  note(show([...c]));
}
function weakRound() {
  const w = new WeakMap(), model = new Map(), kept = [];
  for (let i = 0; i < 3000; i++) {
    const o = { id: i };
    w.set(o, [i]);
    if (random(4) === 0) { kept.push(o); model.set(o, i); }
    if (random(10) === 0 && kept.length) { const k = pick(kept); note(show(w.delete(k)) + model.delete(k)); }
  }
  for (const k of kept) note(show(w.has(k)) + model.has(k) + show(w.get(k)));
}
for (let i = 0; i < 100; i++) {
  round(i % 2 === 0);
  if (i % 100 === 0) weakRound();
  if (i % 50 === 49) say(i + " " + digest);
}
