// default, default check
// A new key gets the address of a dead one, and is compared with what the collector has left in its place. The keys might be strings.
const n = process.argv.length;
const [map, names] = [new WeakMap(), new Map()];
const keyOf = k => (n > 99 ? "key" + k : { k });
for (let k = 0, kept = []; k < 2e5; k++) {
  const key = keyOf(k);
  for (const either of [map, names]) if (either.has(key)) console.log("found", k);
  (k < 20 ? names : map).set(key, k);
  if (kept.push(key, "text " + k) > 500) kept = [];
}
console.log("done");
