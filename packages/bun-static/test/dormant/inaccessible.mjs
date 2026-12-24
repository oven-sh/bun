import { closeSync, openSync, readFileSync, readSync } from "node:fs";

// Two for each page, for as much of a mapping as these programs use.
const entries = new Uint32Array(2 ** 17);
// To the system, a guard is a page that has been swapped out.
const [GUARD, PRESENT] = [30, 31];
let duration = 0;

/** Sums up the low addresses, in megabytes. */
function total(bytesOf) {
  const [start, fd] = [process.cpuUsage(), openSync("/proc/self/pagemap")];
  let bytes = 0;
  for (const [, first, end, access] of readFileSync("/proc/self/maps", "latin1").matchAll(/^(\w{8})-(\w{8}) (\S+)/gm)) {
    const [from, to] = [parseInt(first, 16), parseInt(end, 16)];
    bytes += bytesOf(access, to - from, bit => {
      const count = readSync(fd, entries, 0, Math.min((to - from) / 512, entries.byteLength), from / 512) / 4;
      let pages = 0;
      for (let n = 1; n < count; n += 2) pages += (entries[n] >>> bit) & 1;
      return pages * 4096;
    });
  }
  const { user, system } = process.cpuUsage(start);
  duration = (user + system) / 1000;
  return (closeSync(fd), bytes / 2 ** 20);
}

export const inaccessible = () =>
  total((access, size, having) => (access === "---p" ? size : access === "rw-p" ? having(GUARD) : 0));
/** The part of that which still has its memory. */
export const drowsy = () => total((access, _, having) => (access === "---p" ? having(PRESENT) : 0));
/** Between two looks. A program that spends 2% of its time on those would never rest. */
export const pause = () => new Promise(done => setTimeout(done, Math.max(100, 200 * duration)));
