// Random operations on maps and sets, with iterators that go on meanwhile. "leak" decides whether they are dynamic.

const leak = x => x;
// These are from the build, and have no table until something is looked for.
const [early, earlySet] = [new Map(Object.entries({ a: 1, b: 2 })), new Set([1, 2, 3])];
let seed = process.argv.length;
const random = n => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 8) % n;
let sum = 0;
function note(x) {
  const text = Object.is(x, -0) ? "-0" : typeof x === "object" && x ? "o" + x.id : typeof x + String(x);
  for (let i = 0; i < text.length; i++) sum = (Math.imul(sum, 31) + text.charCodeAt(i)) | 0;
}

console.log(leak(early).delete("a"), early.size, [...early.values()].join());
for (const item of leak(earlySet)) if (item === 2) earlySet.delete(item);
console.log([...earlySet].join());

const objects = Array.from({ length: 3000 }, (_, id) => ({ id }));
const odd = [undefined, null, true, false, 0, -0, NaN, -NaN, Infinity, "", 0n, Symbol.for("a"), Symbol("b")];
function keyOf(sort, n) {
  if (sort === 7) return keyOf(n % 7, n >> 3);
  if (sort < 3) return sort === 0 ? n - 2 : sort === 1 ? n * 4294967296.5 : "key " + n;
  if (sort === 3) return n & 1 ? ("\u3042key" + n).slice(random(2)) : "long".repeat(80) + n;
  return sort === 4 ? BigInt(n - 2) << BigInt(n % 90) : sort === 5 ? objects[n] : odd[n % odd.length];
}

class Counts extends Map {
  total = 0;
}
class Names extends Set {
  total = 0;
}
function change(map, set, sort, range) {
  const key = keyOf(sort, random(range));
  const action = random(1000);
  if (action < 400) (map.set(key, action), set.add(key));
  else if (action < 450) note(map.getOrInsert(key, action));
  else if (action < 700) (note(map.delete(key)), note(set.delete(key)));
  else if (action === 700 && range < 1000) (map.clear(), set.clear());
  (note(map.get(key)), note(map.has(undefined)), note(set.has(key)), note(map.size + set.size));
}
function exercise(map, set, sort, range) {
  const sometimes = () => random(4) || change(map, set, sort, range);
  let paused = leak(map.keys());
  for (let round = 0; round < 12; round++) {
    for (let n = random(range + 5); n--;) change(map, set, sort, range);
    for (const key of map.keys()) (sometimes(), note(key), note(map.get(key)), note(set.has(key)));
    for (const value of map.values()) (sometimes(), note(value));
    for (const [key, value] of map) (sometimes(), note(key), note(value));
    for (const item of set) (sometimes(), note(item), note(set.has(item)));
    for (const [key, item] of set.entries()) (note(key), note(item));
    map.forEach((value, key) => (sometimes(), note(key), note(value)));
    for (const key of paused) if ((note(key), !random(3))) break;
    if (paused.next().done && random(2)) paused = leak(map.keys());
    const copy = new Set(set);
    for (const key of [...map.keys()]) note(copy.has(key));
  }
  return sum;
}
for (let sort = 0; sort < 8; sort++)
  for (const range of [3, 40, 3000]) {
    console.log(sort, range, exercise(leak(new Map()), leak(new Set()), sort, range));
    console.log(sort, range, exercise(leak(new Counts()), leak(new Names()), sort, range));
  }

const weak = leak(new WeakMap());
for (let n = 0; n < 50000; n++) {
  const key = objects[random(objects.length)];
  if (random(3)) weak.set({ id: n }, n).set(key, n);
  else note(weak.delete(key));
  note(weak.get(objects[random(objects.length)]));
}
console.log(sum);

const holder = leak(new Set());
const held = leak(holder.values());
holder.add(1).add(held).add(2);
for (const item of held) console.log(item === held);
