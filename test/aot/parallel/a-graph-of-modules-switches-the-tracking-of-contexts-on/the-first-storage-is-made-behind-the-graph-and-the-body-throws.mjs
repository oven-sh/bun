// Whoever awaits a step of an async generator awaited where the body first suspended: it goes on in the context that it had there.
import { AsyncLocalStorage } from "node:async_hooks";
let als;
const s = () => String(als?.getStore());
async function* body() {
  await 0;
  new Bun.ModuleGraph();
  als = new AsyncLocalStorage();
  als.enterWith("in");
  throw 1;
}
setTimeout(async () => {
  await 0;
  try {
    await body().next();
  } catch (e) {
    console.log(e, s());
  }
}, 1);
