// Maps and Sets on both sides of the size from which they have a table.
let [seed, sum] = [+process.argv[2], 0];
const below = n => (seed = (seed * 48271) % 2147483647) % n;
const add = n => (sum = (sum * 31 + n) | 0);
const others = [0, -0, NaN, 1, 1.5, undefined, null, true, {}, [], Symbol(), below];
const anyKey = () => (below(2) ? "key " + below(4) : below(6) ? others[below(others.length)] : BigInt(below(2)) << 70n);

for (let round = 0; round < 40000; round++) {
  let [map, names] = [new Map(), new Set()];
  const steps = map.values();
  for (let n = below(24); n--;) {
    const [way, key, name] = [below(16), anyKey(), "name " + below(7)];
    if (way < 7) (map.set(key, n), names.add(name));
    else if (way < 11) add((map.get(key) ?? -1) + +names.has(name));
    else if (way < 13) add(2 * +map.delete(key) + +names.delete(name));
    else if (way < 14) add(steps.next().value ?? -1);
    else if (way < 15) [map, names] = [new Map(map), new Set(names)];
    else if (!below(3)) (map.clear(), names.clear());
  }
  for (const [key, value] of map) add(value + (typeof key).length + map.size);
  for (const name of names) add(name.charCodeAt(5));
}
console.log(sum);
