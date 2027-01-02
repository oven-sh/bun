// No code of the executable uses "owners" or "all", but they still keep their objects.
export const owners = [{ target: null }, { target: null }];
class Pool {
  all = [{ target: null }, { target: null }];
  free = [...this.all, ...owners];
}
const pool = new Pool();

function lend(registry) {
  return pool.free.map((owner, id) => {
    pool.free[id] = null;
    registry.register((owner.target = { id }), id);
    return new WeakRef(owner.target);
  });
}
const registry = new FinalizationRegistry(id => console.log("finalized", id));
const references = lend(registry);
const items = [];
for (let round = 0; round < 4; round++) {
  await new Promise(resolve => setImmediate(resolve));
  for (let id = 0; id < 300_000; id++) items.push({ name: "n" + id });
  Bun.gc(true);
}
console.log(references.map(reference => reference.deref()?.id).join(), pool.free.length, items[5].name);
