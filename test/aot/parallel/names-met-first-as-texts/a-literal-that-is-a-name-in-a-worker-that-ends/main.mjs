// A Worker is the first to make a string of a literal that is also the name of a field. It ends, and then the main thread reads the field under the same literal.
import { Worker } from "node:worker_threads";
const o = { foo: 3 };
const worker = new Worker(new URL("./worker.mjs", import.meta.url));
worker.on("message", said => console.log("worker", said));
await new Promise(resolve => worker.on("exit", resolve));
const name = "foo";
console.log("main", name, o[name], o.foo, name in o);
