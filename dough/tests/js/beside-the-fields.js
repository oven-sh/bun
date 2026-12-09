// Objects that were made to fit and do not, and that stay.
"use strict";
class Node {
  constructor(i, weight) {
    this.id = i;
    this.weight = weight;
    this.cost = 0;
    this.next = null;
  }
  total() {
    return this.id + this.weight + this.cost;
  }
  get twice() {
    return seen.add(this), 2 * this.weight;
  }
  set twice(v) {
    seen.add(this), (this.weight = v / 2);
  }
}
const seen = new Set();
const read = o => o.id + o.weight + o.cost + (o.next === null ? 0 : o.next.weight) + (o.extra ?? 0);
const write = (o, v) => void ((o.cost = v), (o.weight += 1), (o.weight -= 1));
const call = o => o.total();
const viaAccessor = o => ((o.twice = o.twice), o.weight);
const add = (o, v) => void (o.extra = v);
const make = (count, weightOf) => {
  const all = Array.from({ length: count }, (_, i) => new Node(i, weightOf(i)));
  for (const [i, o] of all.entries()) o.next = i % 3 === 0 ? null : all[(i + 1) % count];
  return all;
};
function round(all, v) {
  let s = 0;
  for (const o of all) write(o, v), (s += read(o) + call(o));
  return s;
}
function rounds(all, count, valueOf) {
  let s = 0;
  for (let i = 0; i < count; i++) s += round(all, valueOf(i));
  return s;
}
function across(o, change) {
  const before = o.cost + o.weight;
  change(o);
  o.cost = before;
  return o.cost + o.weight + o.id;
}
const fits = make(40, i => i);
console.log(rounds(fits, 3000, i => i & 7));
if (process.env.STOPS_EARLY) process.exit(0);
const misfits = make(40, i => i + 0.5), leavers = make(40, i => i), mixed = [...fits.slice(0, 10), ...misfits.slice(0, 10), ...leavers.slice(0, 10)];
for (const o of leavers) o.id = "n".length + 0.25;
let same = new Set();
for (const end = performance.now() + 400; performance.now() < end; ) same.add([rounds(misfits, 20, i => i & 3), rounds(leavers, 20, i => i + 0.5), rounds(mixed, 20, i => i & 1)].join());
console.log([...same]);
const fresh = make(10, i => i), all = [...mixed, ...fresh];
console.log(rounds(all, 2000, i => i & 3), all.reduce((s, o) => s + viaAccessor(o), 0), all.every(o => seen.has(o)), seen.size);
for (let i = 0; i < 2000; i++) for (const o of all) viaAccessor(o);
console.log(seen.size);
const changes = [() => {}, o => void (o.id = 1.5), o => add(o, 3), o => void delete o.extra, o => void (o.id = "7"), o => Object.defineProperty(o, "cost", { enumerable: false }), o => Object.setPrototypeOf(o, { total: () => 1 }), o => Object.preventExtensions(o)];
let sum = 0;
for (let i = 0; i < 3000; i++) for (const o of all) sum += across(o, changes[0]), (o.cost = 0);
console.log(sum);
for (const change of changes) console.log(all.map(o => across(o, change)).join(), round(all, 2), JSON.stringify(all[12], ["id", "weight", "cost", "extra"]), Object.keys(all[25]).join());
const fails = (f, o) => { try { f(o, 9); } catch { return true; } return false; };
console.log(all.filter(o => fails(add, o)).length, round(all, 5), all.filter(o => fails(write, Object.freeze(o))).length, all.map(read).join());
