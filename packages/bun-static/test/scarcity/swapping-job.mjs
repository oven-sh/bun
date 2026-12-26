// Replaces 300 MB that only WeakRefs lead to, and prints its peak.
import { readFileSync } from "node:fs";

const owners = Array.from({ length: 10 }, () => (process.argv[2] === "engine" ? Bun.TOML.parse("list = []").list : []));
const refs = owners.map(owner => new WeakRef(owner));
const part = n => new Blob([new Uint8Array(3e6).fill(n)]);

function step(n) {
  refs[n % 10].deref().push(part(n));
  if (n < 100) return void setTimeout(step, 1, n + 1);
  owners.fill(null);
  setTimeout(() => {
    const parts = Array.from({ length: 100 }, (_, n) => part(n));
    const peak = parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10;
    console.log(peak, parts[0].size, refs.length);
  }, 20);
}
setTimeout(step, 1, 0);
