import { once } from "node:events";
import v8 from "node:v8";
import { Worker } from "node:worker_threads";

const rows = Array.from({ length: 300 }, (_, id) => ({ id, tags: [`${id}`], of: new Map([[id, 1n]].slice(id)) }));
const [shared, moved] = [new Int32Array(new SharedArrayBuffer(8)), new ArrayBuffer(8)];
const workerData = { rows, again: rows, shared, moved };
const worker = new Worker(new URL("./echo.js", import.meta.url), { workerData, transferList: [moved] });
const [data] = await once(worker, "message");
Atomics.add(data.shared, 1, 5);
console.log(data.rows.slice(0, 2), data.rows === data.again, Atomics.load(shared, 1), moved.detached, data.moved);
await worker.terminate();

const copy = v8.deserialize(v8.serialize(rows));
console.log(copy[0], copy.length);
