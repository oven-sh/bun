// run.mjs builds each program three times, with VARIANT defined as "serial", "threads" or "workers".
import { readFileSync } from "node:fs";

export const cores = Number(process.env.CORES);
export const size = Number(process.env.SIZE);
export const option = process.env.OPTION;
export const extra = {};

// One character for each byte, as in Go.
export const read = path => readFileSync(path, "latin1");
export const input = name => `${process.env.INPUTS}/${name}`;
export const lines = name => read(input(name)).split("\n");
export const sum = numbers => numbers.reduce((a, b) => a + b, 0);

export function counter() {
  let i = 0;
  return () => i++;
}

export function exitWith(report) {
  console.log(JSON.stringify(report));
  process.exit(0);
}

const megabytes = field => parseInt(read("/proc/self/status").split(`${field}:`)[1]) / 1024;

let start, before, rssBefore;
export const elapsed = () => performance.now() - start;

export function startClock() {
  if (VARIANT !== "threads" && typeof ThreadLocal !== "undefined")
    throw new Error("This baseline was built with threads");
  Bun.gc(true);
  rssBefore = megabytes("VmRSS");
  before = process.resourceUsage();
  start = performance.now();
}

export function stopClock(checksum) {
  const ms = elapsed();
  const after = process.resourceUsage();
  exitWith({
    ms,
    user: (after.userCPUTime - before.userCPUTime) / 1e3,
    system: (after.systemCPUTime - before.systemCPUTime) / 1e3,
    faults: after.minorPageFault - before.minorPageFault,
    sleeps: after.voluntaryContextSwitches - before.voluntaryContextSwitches,
    rssBefore,
    rss: megabytes("VmHWM"),
    rssFile: megabytes("RssFile"),
    checksum: checksum(),
    ...extra,
  });
}
