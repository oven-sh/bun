import { readFileSync } from "node:fs";

// run.mjs defines THREADS. Where it is false, the program names nothing of threads and is built without them.
export const count = Number(process.argv[2] ?? 1);
export const scale = Number(process.argv[3] ?? 1);

export const newLock = () => (THREADS ? new Lock() : { hold: fn => fn() });

/** Calls `work(index)` on each of `count` threads, and adds up the results. */
export function parallel(work) {
  if (!THREADS) return work(0);
  const threads = Array.from({ length: count }, (_, index) => new Thread(work, index));
  return threads.reduce((sum, thread) => sum + thread.join(), 0);
}

// WORKER is the relative URL of the workload if it is to run in Workers. They stay, like their heaps, until the result has been printed.
async function inWorkers(work) {
  if (!Bun.isMainThread) {
    postMessage(await work(Number(process.argv[4])));
    return new Promise(() => setInterval(() => {}, 1e6));
  }
  const start = index =>
    new Promise((resolve, reject) => {
      const worker = new Worker(new URL(WORKER, import.meta.url), { argv: [count, scale, index] });
      worker.onmessage = event => resolve(event.data);
      worker.onerror = event => reject(new Error(event.message));
    });
  const results = await Promise.all(Array.from({ length: count }, (_, index) => start(index)));
  return results.reduce((sum, result) => sum + result, 0);
}

export async function parallelAsync(work) {
  if (WORKER) return inWorkers(work);
  if (!THREADS) return work(0);
  const results = await Promise.all(Array.from({ length: count }, (_, index) => new Thread(work, index).asyncJoin()));
  return results.reduce((sum, result) => sum + result, 0);
}

// On Linux, maxRSS is at least that of the process that started this one.
function peakKilobytes() {
  if (process.platform !== "linux") return process.resourceUsage().maxRSS;
  return Number(/VmHWM:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1]);
}

function report(start, checksum) {
  const ms = performance.now() - start;
  console.log(JSON.stringify({ ms, checksum, rss: peakKilobytes() / 1024 }));
  if (WORKER) process.exit();
}

export const measure = fn => report(performance.now(), fn());
export const measureAsync = async fn => report(performance.now(), await fn());
