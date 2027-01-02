// A store is left again, however little of the stack remains.
import { AsyncLocalStorage } from "node:async_hooks";

const storage = new AsyncLocalStorage();
const read = () => [storage.getStore()].map(String);
/** Tries it at each depth, from the deepest on, until it returns. */
function dive(f) {
  try {
    dive(f);
  } catch {
    f();
  }
}
for (const f of [() => storage.run("inner", read), () => storage.exit(read)]) {
  const check = () => (f(), dive(f), console.log(storage.getStore()));
  setImmediate(check);
  setImmediate(() => storage.run("outer", check));
}
