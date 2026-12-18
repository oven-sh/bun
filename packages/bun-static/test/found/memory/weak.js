// default, open, parts
import { check, large, staysSmall, zero } from "./common.js";

staysSmall("the descriptions of symbols", n => check("a description", Symbol(large(n)).description.length > 2e4));

const [first, second, third, brands] = [new WeakMap(), new WeakMap(), new WeakMap(), new WeakSet()];
const kept = [];
staysSmall("a key of several collections", n => {
  const key = { n };
  (first.set(key, large(n)), second.set(key, n), third.set(key, { x: n, y: [n] }), brands.add(key));
  if (n % 500 === 0) kept.push(key);
});
for (const key of kept)
  check("a live key", first.get(key) === large(key.n) && second.get(key) === third.get(key).y[0] && brands.has(key));

let [owners, rings] = [new WeakMap(), new WeakSet()];
staysSmall("a key that its value holds", n => {
  const key = [large(n)];
  owners.set(key, { key, n });
  check("its value", owners.get(key).key[0].length > 2e4);
});
owners = undefined;
staysSmall("a key in a cycle", n => {
  const key = { text: large(n), next: null };
  rings.add((key.next = key));
  check("the cycle", key.next.text.length > 2e4);
});

rings = undefined;
const sizes = new WeakMap();
staysSmall("a key that a dead cycle holds", n => {
  const ring = { key: [n], next: null };
  sizes.set((ring.next = ring).key, large(n));
  check("its size", sizes.get(ring.next.key).length > 2e4);
});

// Only the borrowed value of a dead key leads to this chain.
const [outer, links] = [new WeakMap(), new WeakMap()];
function start() {
  for (let n = zero; n < 300; n++) (kept.push({ n }), outer.set(kept.at(-1), { head: { text: "" } }));
  let head = { text: "last" };
  for (let n = zero; n < 500; n++) {
    const key = { text: "" + n };
    (links.set(key, head), (head = key));
  }
  const key = { n: zero };
  return (outer.set(key, { head }), key);
}
function borrows() {
  const value = outer.get(start());
  for (let n = zero; n < 4000; n++) {
    const key = { text: large(n) };
    links.set(key, key);
  }
  let at = value.head;
  while (links.has(at)) at = links.get(at);
  check("a chain behind a loan", at.text === "last");
}
borrows();

console.log("done");
