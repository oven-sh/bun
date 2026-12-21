import { Worker } from "node:worker_threads";

const worker = new Worker(new URL("./echo.js", import.meta.url));
worker.on("message", rows => (console.log(rows.length, rows.at(-1).id), worker.terminate()));
worker.postMessage(Array.from({ length: 1000 }, (_, id) => ({ id, at: new Date(id), seen: new Set([id]), 7: [{}] })));
