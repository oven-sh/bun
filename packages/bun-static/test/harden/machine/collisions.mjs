// Takes two words with the same hash. Prints what is much slower for keys that collide, or has a wrong answer.
const [first, second, mode] = process.argv.slice(2);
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
function timeOf(use, keys) {
  let least = Infinity;
  for (let n = 0; n < 3; n++) {
    const start = performance.now();
    if (!use(keys)) console.log("wrong");
    least = Math.min(least, performance.now() - start);
  }
  return least;
}
function compare(name, use, colliding, others) {
  if (timeOf(use, colliding) > 40 * timeOf(use, others)) console.log("slow: " + name);
}
compare("names", inObject, words(first, second, ""), words(first, "anything", ""));
compare("wide names", inObject, words(first, second, "あ"), words(first, "anything", "あ"));
compare(
  "numbers",
  inObject,
  numbers,
  many(n => String(1e8 + 77 * n)),
);
// With inference, a Map has chains without a bound.
if (mode === "in parts") compare("keys", inMap, words(first, second, ""), words(first, "anything", ""));
console.log("done");
