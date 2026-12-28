// Parses one long URL after another. Prints whether the results are right, and the most megabytes that were in shared pages.
import { readFileSync } from "node:fs";

const shared = () => /RssShmem:\s*(\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1] >> 10;
const bytes = Buffer.alloc(2 ** 24, "a");
bytes.write("HTTP://a/");
const text = bytes.toString("latin1");
const expected = text.toLowerCase();
const before = shared();
let [areRight, most] = [true, 0];
for (let n = 0; n < 4; n++) {
  const { href } = new URL(text);
  most = Math.max(most, shared() - before);
  areRight &&= href === expected;
}
console.log(String(areRight), String(most));
