// What the collector does to weak references. Prints the same in every engine that collects when there is enough garbage.
const seen = [];
const registry = new FinalizationRegistry(held => seen.push(held));
const kept = {}, token = {}, map = new WeakMap(), values = [];
(function () {
  for (let i = 0; i < 1000; i++) registry.register({ i }, i);
  registry.register(kept, "kept");
  registry.register({}, "unregistered", token);
  map.set(kept, { a: 1 });
  for (let i = 0; i < 1000; i++) {
    const key = {}, value = { key };
    map.set(key, value);
    values.push(new WeakRef(value));
  }
})();
registry.unregister(token);
const ref = new WeakRef({ a: 1 }), keptRef = new WeakRef(map.get(kept));
function churn() {
  const big = [];
  for (let i = 0; i < 6e6; i++) big[i & 0x3ffff] = { i };
}
churn();
console.log("same turn", ref.deref() !== undefined, values.every(v => v.deref() !== undefined));
setTimeout(() => {
  churn();
  setTimeout(() => {
    console.log("cleaned up", seen.length > 900, seen.includes("kept"), seen.includes("unregistered"), new Set(seen).size === seen.length);
    console.log("cleared", ref.deref(), values.filter(v => v.deref() === undefined).length > 900);
    console.log("kept", keptRef.deref() === map.get(kept), map.get(kept).a);
  }, 20);
}, 1);
