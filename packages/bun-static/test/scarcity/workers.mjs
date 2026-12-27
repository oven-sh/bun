import { Worker, isMainThread } from "node:worker_threads";

if (isMainThread) {
  for (let n = 0; n < 8; n++) new Worker(new URL(import.meta.url));
  await import("./waiting.mjs");
} else setInterval(() => {}, 1e6);
