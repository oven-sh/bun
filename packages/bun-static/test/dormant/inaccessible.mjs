import { closeSync, openSync, readFileSync, readSync } from "node:fs";

// Two for each page, for as much of a mapping as these programs use.
const entries = new Uint32Array(2 ** 17);

/** To the system, a guard is a page that has been swapped out. */
function guarded(fd, from, to) {
  const count = readSync(fd, entries, 0, Math.min((to - from) / 512, entries.byteLength), from / 512) / 4;
  let pages = 0;
  for (let n = 1; n < count; n += 2) pages += (entries[n] >>> 30) & 1;
  return pages * 4096;
}

/** In megabytes, of the low addresses. */
export function inaccessible() {
  const fd = openSync("/proc/self/pagemap");
  let bytes = 0;
  for (const [, first, end, access] of readFileSync("/proc/self/maps", "latin1").matchAll(/^(\w{8})-(\w{8}) (\S+)/gm)) {
    const [from, to] = [parseInt(first, 16), parseInt(end, 16)];
    bytes += access === "---p" ? to - from : access === "rw-p" ? guarded(fd, from, to) : 0;
  }
  return (closeSync(fd), bytes / 2 ** 20);
}
