// Whoever awaits a step of an async generator awaited where the body first suspended: it goes on in the context that it had there.
import { AsyncLocalStorage } from "node:async_hooks";
let als;
const s = () => String(als?.getStore());
async function* inner() {
  await 0;
  new Bun.ModuleGraph();
  als = new AsyncLocalStorage();
  als.enterWith("in");
  yield 1;
}
async function* body() {
  yield* inner();
}
setTimeout(async () => {
  await 0;
  const r = await body().next();
  console.log(r.value, s());
}, 1);
