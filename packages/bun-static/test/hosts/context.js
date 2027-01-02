import { AsyncLocalStorage, AsyncResource } from "node:async_hooks";
import { below, pick } from "./random.js";
const storages = [new AsyncLocalStorage(), new AsyncLocalStorage()];
console.log(storages[0].getStore(), storages[0] instanceof AsyncLocalStorage);
storages.push(new AsyncLocalStorage({ defaultValue: { id: 0 } }), new (class extends AsyncLocalStorage {})());
const bound = [() => {}];
let left = 3000;
const look = () => console.log(storages.map(storage => storage.getStore()?.id).join());
function step() {
  for (let n = 1 + below(2); look(), n-- && left > 0;) {
    const [storage, store] = [pick(...storages), { id: left-- }];
    pick(
      () => storage.run(store, () => queueMicrotask(step)),
      () => storage.run(store, () => (look(), pick(...storages).run(store, look), setImmediate(step))),
      () => storage.exit(() => process.nextTick(step)),
      async () => step(await store),
      async () => step(await new Response("").text().constructor),
      () => (bound.push(AsyncResource.bind(look)), pick(...bound)(), queueMicrotask(step)),
      () =>
        storage.run(
          store,
          () => (look(), below(9) ? storage.enterWith({ id: -left }) : storage.disable(), look(), queueMicrotask(step)),
        ),
    )();
  }
}
process.nextTick(step);
