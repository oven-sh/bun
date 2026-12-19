// Takes two words with the same hash. Prints what is much slower for keys that collide, or has a wrong answer.
const [first, second] = process.argv.slice(2);
const count = 1 << 14;
const many = make => Array.from({ length: count }, (_, n) => make(n));
const words = (a, b, rest) => many(n => (count + n).toString(2).replace(/./g, bit => (bit === "1" ? a : b)) + rest);
const numbers = [];
for (let n = 0; numbers.length < count; n++) {
  const key = Math.imul((n << 25) + 2 * (n >> 7) + 1, 0x0e8b2f51);
  if (key > 0) numbers.push(String(key >> 1));
}

function inObject(keys) {
  const o = JSON.parse("{" + keys.map((key, n) => `"${key}":${n}`) + "}");
  keys.forEach((key, n) => n % 3 || delete o[key]);
  keys.forEach((key, n) => n % 6 || (o[key] = n));
  return keys.every((key, n) => o[key] === (n % 6 === 3 ? undefined : n));
}
function inMap(keys) {
  const map = new Map();
  keys.forEach((key, n) => map.set(key, n));
  keys.forEach((key, n) => n % 3 || map.delete(key));
  keys.forEach((key, n) => n % 6 || map.set(key, n));
  return keys.every((key, n) => map.get(("あ" + key).slice(1)) === (n % 6 === 3 ? undefined : n));
}
/** The clock would also count the time in which other tests run. */
function cpuTime() {
  const { user, system } = process.cpuUsage();
  return user + system;
}
function timeOf(use, keys) {
  let least = Infinity;
  for (let n = 0; n < 3; n++) {
    const start = cpuTime();
    if (!use(keys)) console.log("wrong");
    least = Math.min(least, cpuTime() - start);
  }
  return least;
}
function compare(name, use, colliding, others, factor = 40) {
  if (timeOf(use, colliding) > factor * timeOf(use, others)) console.log("slow: " + name);
}
compare("names", inObject, words(first, second, ""), words(first, "anything", ""));
compare("wide names", inObject, words(first, second, "あ"), words(first, "anything", "あ"));
compare(
  "numbers",
  inObject,
  numbers,
  many(n => String(1e8 + 77 * n)),
);
compare("keys", inMap, words(first, second, ""), words(first, "anything", ""));
const inGroups = keys => Object.keys(Object.groupBy(keys, key => key)).length === count;
compare("groups", inGroups, words(first, second, ""), words(first, "anything", ""), 200);
/** With keys of other kinds, a deleted one and an iterator, all from before the collisions. */
function inSet(keys) {
  const set = new Set(["gone", 0, NaN, 0.5, keys, null, BigInt(keys.length)]);
  const steps = set.values();
  set.delete(steps.next().value);
  for (const key of keys) set.add(key);
  const all = [-0, Math.sqrt(-keys.length), 0.5, keys, null, BigInt(count), ...keys];
  const holdsAll = other => all.every(key => other.delete(key)) && !other.size;
  return holdsAll(new Set(steps)) && holdsAll(new Set(set)) && holdsAll(set);
}
compare("items", inSet, words(first, second, ""), words(first, "anything", ""), 200);
console.log("done");
