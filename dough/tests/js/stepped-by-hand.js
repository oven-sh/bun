// Iterators of arrays, maps and sets whose `next` is called by the program, as older compilers write `for of`.
const show = (...all) => console.log(all.map(v => JSON.stringify(v)).join(" "));
const values = o => o[Symbol.iterator].call(o);
function drain(o, meanwhile) {
  const all = [];
  for (var it = values(o), step = it.next(); !step.done; step = it.next()) all.push(step.value), meanwhile(o, all.length);
  meanwhile(o, -1);
  all.push(step, it.next(), it.next());
  return all;
}
function by(name, o) {
  const all = [];
  for (var it = o[name](), step = it.next(); !step.done; step = it.next()) all.push(step.value);
  return all;
}
const entriesOf = o => { const all = []; for (var it = o.entries(), s = it.next(); !s.done; s = it.next()) all.push(s.value); return all; };
const nothing = () => {};
const map = n => new Map(Array.from({ length: n }, (_, i) => [i, "v" + i])), set = n => new Set(Array.from({ length: n }, (_, i) => i));
function warm(f) { let last; for (let i = 0; i < 3000; i++) last = f(i); return last; }

show(warm(i => drain(map(i & 3), nothing)));
show(warm(i => drain(set(i & 3), nothing)));
show(warm(i => { const made = []; for (let k = 0; k < (i & 3); k++) made.push(k); return drain(made, nothing); }));
for (const make of [map, set]) {
  const add = (o, k) => (o instanceof Map ? o.set(k, k) : o.add(k));
  show(warm(i => drain(make(4), (o, n) => n === 1 && o.delete(1))));
  show(warm(i => drain(make(4), (o, n) => n === 2 && o.clear())));
  show(warm(i => drain(make(4), (o, n) => n === 4 && add(o, 9))));
  show(warm(i => drain(make(4), (o, n) => n < 0 && add(o, 9))));
  show(warm(i => drain(make(4), (o, n) => n < 0 && (o.clear(), add(o, 9)))));
  show(warm(i => drain(make(2), (o, n) => n === 1 && (o.clear(), add(o, 7), add(o, 8)))));
  show(drain(make(40), (o, n) => { if (n === 3) for (let k = 0; k < 38; k++) o.delete(k); }));
  for (const name of ["keys", "values", "entries"]) show(name, warm(i => by(name, make(3))));
}
show(warm(i => entriesOf(map(2))), warm(i => entriesOf(set(2))), warm(i => entriesOf([5, 6])));
const twice = warm(i => { const m = map(1); return [entriesOf(m)[0], entriesOf(m)[0]]; });
show(twice[0] === twice[1], Array.isArray(twice[0]), twice[0].push(1), twice);

class Odd extends Map { entries() { return ["odd"].values(); } }
show(entriesOf(new Odd([[1, 2]])), entriesOf(Object.assign(map(1), { entries: () => ["own"].values() })));
function foreign(f, o) { try { return f.call(o).next(); } catch (e) { return e.name; } }
show(warm(i => foreign(Map.prototype.values, i < 2999 ? map(1) : set(1))), warm(i => foreign(Set.prototype.values, i < 2999 ? set(1) : map(1))));
function fixed(o) { try { return Map.prototype.keys.call(o).next(); } catch (e) { return e.name; } }
show(warm(i => fixed(map(1))), fixed(set(1)), fixed({}), fixed(Object.create(Map.prototype)), fixed(Object.setPrototypeOf(set(1), Map.prototype)));
function usual(o) { try { return o.keys().next(); } catch (e) { return e.name; } }
show(warm(i => usual(map(1))), usual(Object.create(Map.prototype)), usual(Object.setPrototypeOf(set(1), Map.prototype)), usual(Object.setPrototypeOf([3], Map.prototype)));
const kept = warm(i => { const it = map(3).entries(); it.next(); return it; });
show([...kept], Object.prototype.toString.call(kept), Object.getPrototypeOf(kept) === Object.getPrototypeOf(new Map().keys()));

const proto = Object.getPrototypeOf(new Map().entries()), next = proto.next;
proto.next = function () { const it = next.call(this); return it.done ? it : { value: "other", done: false }; };
show(entriesOf(map(2)), drain(map(1), nothing));
proto.next = next;
const entries = Map.prototype.entries;
Map.prototype.entries = Map.prototype.keys;
show(warm(i => entriesOf(map(2))));
Map.prototype.entries = entries;
show(warm(i => entriesOf(map(2))));

// What is asked of arrays that have only just been made
const key = Symbol("key");
const asked = o => [typeof o[Symbol.iterator], o[key], "length" in o, key in o, Object.hasOwn(o, "extra"), delete o.extra];
show(warm(i => asked([])), warm(i => asked([i].concat([1]))), warm(i => asked(Object.keys({ a: i }))), warm(i => { const it = []; if (i === 2999) it.extra = it[key] = 1; return asked(it); }));
Array.prototype[key] = 5;
show(warm(i => asked([])));
