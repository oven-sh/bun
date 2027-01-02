// default, default --check, open, open --check, dynamic --check
import { check, zero } from "./common.js";

// A search that one collection starts frees the entries of others, and collections that only their own entries hold.
const [texts, owners, kept] = [new WeakMap(), new WeakMap(), []];
function addOwner(n) {
  const owner = { n, inner: new WeakMap(), keys: [] };
  for (let k = zero; k < 80; k++) {
    const key = { n: k, owner };
    owner.inner.set(key, { key, inner: owner.inner, text: `${n}`.padEnd(200) });
    if (k % 8 === 0) owner.keys.push(key);
    if (k % 8 === 1) owner.inner.delete(key);
  }
  return (owners.set(owner, { owner }), owner);
}
function lend(n) {
  const key = { me: null };
  return texts.set((key.me = key), [`text ${n}`]).get(key.me);
}
for (let n = zero; n < 3000; n++) {
  const lent = lend(n);
  kept[n % 20] = addOwner(n);
  check("a value whose key has died", lent[0] === `text ${n}`);
  const { owner } = owners.get(kept[(n + 1) % kept.length]);
  for (const key of owner.keys) {
    const entry = owner.inner.get(key);
    check("an entry", entry.key.owner === owner && entry.inner.has(key) && +entry.text === owner.n);
  }
}
console.log("done");
