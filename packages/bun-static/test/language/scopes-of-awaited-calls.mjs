import { AsyncLocalStorage } from "node:async_hooks";

const storage = new AsyncLocalStorage();
async function handle(n) {
  await null;
  using _ = storage.withScope(n);
  await new Promise(resolve => setImmediate(resolve));
  return storage.getStore();
}
for (let n = 0; n <= process.argv.length; n++) console.log(await handle(n), storage.getStore());
