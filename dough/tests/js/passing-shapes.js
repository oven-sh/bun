// Shapes that nothing has any more are collected, while tables still know what has been found in them.
let sum = 0, seed = 1;
const mix = v => (sum = (Math.imul(sum, 31) + (typeof v === "number" ? v : String(v).length * 7 + String(v).charCodeAt(0))) | 0);
const random = n => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0, (seed >>> 8) % n);
const show = what => (console.log(what, sum), (sum = 0));
const names = Array.from({ length: 24 }, (_, i) => "k" + i), late = n => ("_k" + n).slice(1);
const read = o => o.k3, write = (o, v) => { o.k3 = v; }, byName = (o, k) => o[k], toName = (o, k, v) => { o[k] = v; }, has = (o, k) => k in o;
const kept = [];
let litter;
for (let i = 0; i < 60000; i++) {
  const above = { ["k" + random(24)]: -1, get k5() { return -5; }, set k5(v) {}, set k6(v) { this.six = v; } };
  const o = i & 1 ? Object.create(above) : {};
  for (let n = random(7); n > 0; n--) toName(o, i & 2 ? names[random(24)] : late(random(24)), n);
  mix(read(o));
  if (i % 3 === 0) write(o, i);
  const k = random(24);
  mix(read(o) + "" + byName(o, names[k]) + byName(o, late(k)) + has(o, names[k]) + o.six + Object.keys(o).join(""));
  if (i % 500 === 0) kept.push(o);
  const old = kept[random(kept.length)];
  mix(read(old) + "" + byName(old, names[k]) + has(old, late(k)));
  litter = new Array(64).fill(i);
  if (i % 9000 === 0 && typeof Bun === "object") Bun.gc(i % 18000 === 0);
}
show("computed");

const literal = new Function("a", "return { first: a, second: 2, third: 3, fourth: 4 }"), other = new Function("a", "return { first: a, second: 2, else: 3 }");
for (let round = 0; round < 6; round++) {
  for (const text of ['{"first":1,"second":2,"x":3}', '{"first":1,"y":2}', '{"z":1,"first":2}', '{"first":1,"second":2,"third":3,"w":4}']) mix(JSON.stringify(JSON.parse(text)));
  mix(JSON.stringify(round & 1 ? literal(round) : other(round)));
  for (let i = 0; i < 40000; i++) litter = [i, i];
  if (typeof Bun === "object") Bun.gc(true);
}
show("literals");

for (const above of [null, Object.prototype, { on: "above", get off() { return "got"; } }]) for (const kinds of [1, 2, 3, 5, 40]) {
  const o = Object.create(above), twin = new Map(), lose = (o, k) => delete o[k], on = o => o.on, off = o => o.off;
  for (let i = 0; i < 1500; i++) {
    const k = i % 50 === 0 ? "on" : i % 401 === 0 ? 7 : "e" + random(kinds);
    if (twin.has(k)) lose(o, k), twin.delete(k);
    else toName(o, k, i), twin.set(k, i);
    if (i === 700) Object.defineProperty(o, "fixed", { value: 1, configurable: true });
    if (i === 900) lose(o, "fixed");
    if (i === 1400) Object.preventExtensions(Object.create(o));
    mix(Object.keys(o).join() + byName(o, k) + has(o, k) + on(o) + off(o) + o.fixed + twin.size);
  }
}
show("names that come and go");

{
  const above = { a: 1, set(e) {} }, closed = () => Object.preventExtensions(Object.create(above));
  const open = key => { const o = Object.create(above); o[key] = 2; return o; };
  let sum = 0;
  for (let i = 0; i < 300; i++) sum += closed().a + open("abcd"[i & 3]).a;
  console.log("closed first", sum);
}
