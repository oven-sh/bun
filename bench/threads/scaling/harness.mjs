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

export async function parallelAsync(work) {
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
}

export const measure = fn => report(performance.now(), fn());
export const measureAsync = async fn => report(performance.now(), await fn());
