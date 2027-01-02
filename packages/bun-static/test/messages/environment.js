import { once } from "node:events";
import { deserialize, serialize } from "node:v8";
import { SHARE_ENV, Worker } from "node:worker_threads";

const { env } = process;
env.FIRST = "1";
const worker = new Worker(new URL("./echo.js", import.meta.url), { workerData: { env }, env });
console.log((await once(worker, "message"))[0].env.FIRST);

(delete env.FIRST, (env.SECOND = "2"), Bun.gc(true));
worker.postMessage([env, env]);
const [[copy, again]] = await once(worker, "message");
console.log(copy.FIRST, copy.SECOND, copy === again, deserialize(serialize(env)).SECOND);
try {
  worker.postMessage(new Proxy(env, {}));
} catch (error) {
  console.log(error.name);
}
await worker.terminate();

const sharer = new Worker(new URL("./echo.js", import.meta.url), { env: SHARE_ENV });
env.THIRD = "3";
console.log(deserialize(serialize(env)).THIRD);
await sharer.terminate();
