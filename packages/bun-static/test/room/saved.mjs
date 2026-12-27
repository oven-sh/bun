import { readFileSync } from "node:fs";

const peak = () => parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10;
const [length, depth] = [+process.argv[2], +process.argv[3]];
const arrays = [];
const make = (at, length) => void (arrays[at] = new Float64Array(length).fill(1));
// Each frame but the first saves the array in several words. The depth shifts those.
const save = (n, a, b, c, d) => (n ? save(n - 1, b, c, d, a) + a[n] + b[n] + c[n] + d[n] : 0);
const start = () => save(40, arrays[0], arrays[0], arrays[0], arrays[0]);
const descend = n => (n > 1 ? descend(n - 1) : start()) + 1;

make(0, length);
const before = peak();
// Then the next one has a cell at hand. The search for one would overwrite the frames.
make(1, 0);
const total = depth ? descend(depth) - depth : start();
arrays[0] = arrays[1];
make(1, length);
console.log(total + arrays[1][7], peak() - before);
