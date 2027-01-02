// The engine is told of each change to a built-in object, at once or when it starts.
import { runInThisContext } from "node:vm";

const refs = [];
function make(name) {
  const value = { name };
  refs.push(new WeakRef(value));
  return value;
}
function change() {
  for (let n = 0; n < 4; n++) globalThis.config = make("config" + n);
  for (let n = 0; n < 40; n++) globalThis.busy = make("busy" + n);
  for (let n = 0; n < 3; n++) process.cache = make("cache" + n);
  for (let n = 0; n < 3; n++) {
    globalThis["request" + n] = make("request" + n);
    delete globalThis["request" + n];
  }
  Object.defineProperty(globalThis, "hidden", { value: make("hidden0"), writable: true });
  globalThis.hidden = make("hidden1");
}
if (process.argv[2] === "before") runInThisContext("0");
setTimeout(change);
await new Promise(resolve => setTimeout(resolve));
if (process.argv[2] === "after") runInThisContext("0");
for (let n = 0; n < 6; n++) {
  await new Promise(resolve => setTimeout(resolve));
  Bun.gc(true);
}
console.log(refs.flatMap(ref => ref.deref()?.name ?? []).join());
console.log(runInThisContext("[config, busy, process.cache, hidden].map(value => value.name).join()"));
console.log(
  runInThisContext("Object.keys(globalThis).filter(key => /config|busy|request\\d|hidden/.test(key)).join()"),
);
