// Whoever awaits a step of an async generator awaited where the body first suspended: it goes on in the context that it had there.
import { AsyncLocalStorage } from "node:async_hooks";
let als;
const out = [],
  s = () => String(als?.getStore());
async function* body() {
  await 0;
  new Bun.ModuleGraph();
  als = new AsyncLocalStorage();
  als.enterWith("in");
  yield 1;
  yield 2;
}
setTimeout(async () => {
  await 0;
  const it = body();
  for (let i = 0; i < 2; i++) {
    const r = await it.next();
    out.push(r.value + " " + s());
  }
  console.log(out.join());
}, 1);
