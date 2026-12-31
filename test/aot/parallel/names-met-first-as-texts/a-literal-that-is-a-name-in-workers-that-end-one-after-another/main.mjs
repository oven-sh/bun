// Twenty Workers, one after another, each make a string of a literal that is also the name of a field, and end. The name outlives each of them: the next Worker and then the main thread read the field under it.
import { Worker } from "node:worker_threads";
const o = { foo: 3 };
let ended = 0, right = 0;
for (let turn = 0; turn < 20; turn++) {
  const worker = new Worker(new URL("./worker.mjs", import.meta.url));
  worker.on("message", said => { if (said === "foo 4 4 true") right++; });
  await new Promise(resolve => worker.on("exit", resolve));
  ended++;
  if (typeof Bun !== "undefined") Bun.gc(true);
}
console.log(ended, "ended", right, "right");
const name = "foo";
console.log("main", name, o[name], o.foo, name in o);
