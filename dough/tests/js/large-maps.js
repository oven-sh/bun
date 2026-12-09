// Names in dictionaries that are too large to be remembered.
const fill = (o, n) => { for (let i = 0; i < n; i++) o["key" + i] = i; return o; };
const get = (o, k) => o[k], set = (o, k, v) => void (o[k] = v), has = (o, k) => k in o;
const strictly = (o, k, v) => { "use strict"; o[k] = v; };
const attempt = f => { try { return String(f()); } catch (e) { return e.name; } };
const table = fill({}, 600), bare = fill(Object.create(null), 600), names = Object.keys(table);
let sum = 0;
for (let round = 0; round < 40; round++) {
  for (const o of [table, bare]) {
    for (let i = 0; i < names.length; i++) {
      sum += get(o, names[i]) + get(o, "key" + i) + (has(o, names[i]) ? 1 : 0) + (has(o, "no" + i) ? 9 : 0) + (get(o, "no" + i) ?? 0);
      set(o, names[i], (i + round) & 255);
      strictly(o, "key" + i, (i + round + 1) & 255);
    }
  }
}
console.log(sum);
const late = !process.env.DOUGH_PROFILE;
const changes = [
  o => o,
  o => (delete o.key5, o),
  o => Object.defineProperty(o, "key5", { get: () => "got", set(v) { this.key6 = v; }, configurable: true }),
  o => Object.defineProperty(o, "key5", { writable: false }),
  o => Object.defineProperty(o, "key5", { enumerable: false }),
  o => Object.freeze(o),
  o => Object.preventExtensions(o),
  o => Object.create(o),
  o => Object.setPrototypeOf(o, { inherited: 1, set other(v) { this.key7 = v; } }),
  o => new Proxy(o, { get: (t, k) => "proxy " + String(k), has: () => false }),
  o => Object.assign([], o),
  o => Object.assign(() => {}, o),
  o => ({ key5: 1 }),
  o => "text",
  o => 7,
  o => null,
];
for (const change of late ? changes : []) {
  const said = [];
  for (const k of ["key5", "key" + 5, "key6", "inherited", "other", "toString", "__proto__", "12", "", "length", 5, Symbol.iterator, { toString: () => "key8" }]) {
    const o = change(fill({ 12: "twelve" }, 300));
    said.push(attempt(() => typeof get(o, k) + has(o, k)), attempt(() => set(o, k, 3)), attempt(() => strictly(o, k, 4)), attempt(() => typeof get(o, k) + get(o, "key6") + get(o, "key7")));
  }
  console.log(said.join());
}
for (let i = 0; i < 600; i += 2) delete table[names[i]];
for (let i = 0; i < 900; i++) set(table, "more" + i, i);
console.log(names.filter(k => has(table, k)).length, names.reduce((n, k) => n + (get(table, k) ?? 1000), 0), Object.keys(table).length);
