// open, dynamic --check, parts
import { check, zero } from "./common.js";

// A weak collection and a weak reference must not keep an object for each other.
const [weak, references, kept] = [new WeakMap(), [], []];
function add(n) {
  const [key, value] = [{ n }, { n }];
  weak.set(key, value);
  references.push([new WeakRef(key), new WeakRef(value)]);
  if (n % 10 === 0) kept.push(key);
}
for (let n = zero; n < 1000; n++) add(n);
setTimeout(() => {
  Bun.gc(true);
  check("dead keys", references.filter(([key, value]) => key.deref() || value.deref()).length < 150);
  for (let n = 1000; n < 3000; n++) add(n);
  for (const key of kept)
    check("a live key", references[key.n][0].deref() === key && references[key.n][1].deref().n === weak.get(key).n);
  console.log("done");
}, 5);
