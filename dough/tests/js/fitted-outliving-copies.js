"use strict";
// Objects that were made for copies go on living when the copies are gone
class Node { constructor(v) { this.v = v; this.next = null; } get twice() { return this.v * 2; } set half(x) { this.v = x / 2; } kind() { return "node"; } walk(f) { f(this); if (this.next) this.next.walk(f); } }
const kinds = [Node];
for (let i = 0; i < 12; i++) {
  const Base = kinds[i >> 1];
  kinds.push(class extends Base { #own = i; constructor(v) { super(v); this["k" + (i % 3)] = i; this.w = v + 0.5; } kind() { return i % 2 ? "k" + i : super.kind(); } own() { return this.#own; } bump() { return ++this.#own; } });
}
function Old(v) { this.v = v; this.next = null; this.w = v; }
Old.prototype.kind = function () { return "old"; };
Old.prototype.walk = function (f) { f(this); if (this.next) this.next.walk(f); };
Old.prototype.tag = 7;
const literal = v => ({ v, next: null, w: -v, kind() { return "literal"; }, walk(f) { f(this); if (this.next) this.next.walk(f); } });

function make(n, seed) {
  const all = [];
  for (let i = 0; i < n; i++) {
    const k = (i * 7 + seed) % 15;
    all.push(k < 13 ? new kinds[k](i) : k === 13 ? new Old(i) : literal(i));
    if (i % 5 !== 0) all[i - 1].next = all[i];
  }
  return all;
}
const isA = (o, C) => o instanceof C;
function read(all) { let s = 0; for (const o of all) s += o.v + (o.w ?? 0) + (o.tag ?? 0) + o.kind().length + (o.twice ?? 1); return s; }
function write(all, r) { for (const o of all) o.v = (o.v + r) % 1000, (o.w = o.v & 7); }
function descend(all) { let s = 0; for (const o of all) s += (o instanceof Node ? 1 : 0) + (isA(o, kinds[2]) ? 2 : 0) + (isA(o, Old) ? 4 : 0) + ("k1" in o ? 8 : 0); return s; }
function add(all, r) { for (let i = r % 7; i < all.length; i += 7) all[i].late = r; }
function walk(all) { let s = 0; for (let i = 0; i < all.length; i += 5) all[i].walk(o => (s += o.v + (o.late ?? 0))); return s; }
function hidden(all) { let s = 0; for (const o of all) if (o.own) s += o.bump() & 15; return s; }
function setters(all, r) { for (let i = 0; i < all.length; i += 3) all[i].half = r * 2; }
function same(all) { let s = 0; const seen = new Set(all); for (const o of all) if (o.next !== null && seen.has(o.next) && o.next === all[all.indexOf(o.next)]) s++; return s; }

const old = make(300, 0), frozen = Object.freeze(new kinds[3](5)), shut = Object.preventExtensions(new Old(6));
let sum = 0;
for (let r = 0; r < 1500; r++) {
  const all = r % 3 === 0 ? old : r % 3 === 1 ? make(60, r) : old.slice(0, 40).concat(make(40, r));
  sum = (sum + read(all) + descend(all) + walk(all) + hidden(all)) % 1e9;
  write(all, r);
  if (r > 300) add(all, r);
  if (r % 50 === 0) setters(all, r), (sum += same(old));
  for (const o of [frozen, shut]) for (const change of [write, add]) try { change([o], 7 * r); } catch (e) { sum += e instanceof TypeError ? 1 : 1e6; }
}
console.log(sum, JSON.stringify(old.slice(0, 16).map(o => ({ ...o, next: o.next?.v }))), JSON.stringify([frozen, shut]), Object.keys(old[7]).join());
