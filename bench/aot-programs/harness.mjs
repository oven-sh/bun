import { readFileSync } from "node:fs";
let seed = 12345;
export function rand(n) {
  seed = (Math.imul(seed, 1103515245) + 12345) | 0;
  return (seed >>> 8) % n;
}
export const pick = list => list[rand(list.length)];
export const file = p => readFileSync(p, "utf8");
export function vocabulary(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    let w = "";
    for (let k = 3 + rand(7); k > 0; k--) w += String.fromCharCode(97 + rand(26));
    out.push(w);
  }
  return out;
}
let t0;
export function start() {
  t0 = performance.now();
}
export function done(sum) {
  const ms = performance.now() - t0;
  console.log(
    JSON.stringify({
      ms,
      rss: parseInt(readFileSync("/proc/self/status", "latin1").split("VmHWM:")[1]) / 1024,
      sum: String(sum),
    }),
  );
}
