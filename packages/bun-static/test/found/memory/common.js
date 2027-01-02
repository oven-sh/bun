import { readFileSync } from "node:fs";

export const zero = process.argv.length >> 9;
// A repetition takes no room until it is read.
const written = text => (text.includes("\0") ? "" : text);
export const large = n => written("abcde".repeat(4e3)) + n;
const megabytes = () => +/VmRSS:\s*(\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1] >> 10;
export const peak = () => +/VmHWM:\s*(\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1] >> 10;
/** Each step makes 20 KB of garbage. */
export function staysSmall(what, step, limit = 400) {
  for (let n = zero; n < 40000; n++) step(n);
  check(what + ", " + megabytes(), megabytes() < limit);
}
export const check = (what, holds) => holds || console.log(`failed: ${what}`);
