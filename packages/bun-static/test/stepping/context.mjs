// A step keeps the context of its loop, which only the stream keeps alive.
import { AsyncLocalStorage } from "node:async_hooks";
const storage = new AsyncLocalStorage();
const controllers = [];
const source = () => new ReadableStream({ start: c => void controllers.push(c) });
async function loop(stream) {
  for await (const x of stream) console.log(x, storage.getStore());
}
async function read(reader) {
  for (let step; !(step = await reader.read()).done;) console.log(step.value, storage.getStore());
}
const shared = source().getReader();
storage.run("loop", () => loop(source()));
storage.run("first", () => read(shared));
storage.run("second", () => read(shared));
loop(source());
for (let n = 0; n < 4; n++) {
  await new Promise(resolve => setTimeout(resolve, 1));
  Bun.gc(true);
  storage.run("writer", () => controllers.forEach(c => c.enqueue(n)));
}
