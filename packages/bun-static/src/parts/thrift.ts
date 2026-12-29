// For "--with thrift": the counts of a long run are scaled down to those of a short one.
// In a large program, code that is reached once in milliseconds has left the caches of the processor by then.
// Fetching its fast paths takes about as long as they save, and they are most of its size.

import { HOT, WARM } from "./profile";

/** The blocks that the short run executes, in about a tenth of a second. */
const SHORT_RUN = 15e6;
/** So many blocks fit the caches. They stay hot, even if the run has spent all its time in one loop. */
const FEW = 2000;

/** Calls that for each block that has run, also with the count of its function. The counter before a function is its clock. */
function forEachCount(lane: Uint32Array, starts: Uint32Array, f: (count: number, at: number, entries: number) => void) {
  for (let n = 0; n < starts.length - 1; n++)
    for (let at = starts[n]; at < starts[n + 1] - 1; at++)
      if (lane[at] > 1) f(lane[at] >>> 1, at, lane[starts[n]] >>> 1);
}
function scaleOf(lane: Uint32Array, starts: Uint32Array) {
  const counts: number[] = [];
  forEachCount(lane, starts, count => counts.push(count));
  const lastOfFew = Uint32Array.from(counts).sort().at(-FEW) ?? 0;
  return Math.max(1, Math.min(counts.reduce((a, b) => a + b, 0) / SHORT_RUN, lastOfFew / HOT));
}
/** "firsts" has where the counters of each function begin. What any one run needs decides, however long the others were. */
export function lowerPeaks(peaks: Uint32Array, lanes: Uint32Array[], firsts: Uint32Array) {
  const [lowered, starts] = [new Uint32Array(peaks.length), Uint32Array.from([...firsts, peaks.length + 1])];
  for (const lane of lanes) {
    const scale = scaleOf(lane, starts);
    forEachCount(lane, starts, (count, at, entries) => {
      // Small counts tell what repeats at all, and what is a loop that may run longer on another input.
      const kept = Math.min(count, (count >= 3 * entries ? 3 : 1) * (WARM - 1));
      lowered[at] = Math.max(lowered[at], Math.round(count / scale), kept);
    });
  }
  // The others have only run during the build.
  lowered.forEach((count, at) => count && (peaks[at] = count));
}
