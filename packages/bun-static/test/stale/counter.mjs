// A variable that shares its card with a reference counts through the addresses of the heap.
const [from, kept] = [process.argv[2] | 0, []];
let counter = 0;
let optional;
let latest = null;
function step(n) {
  counter = (from + ((n * 16) & 0x3ffff)) | 0;
  optional = n & 7 ? counter >>> 0 : undefined;
  kept[n & 1023] = latest = { n, text: "x" + n, before: n & 7 ? latest : null };
}
for (let n = 0; n < 1e6; n++) step(n);
console.log(counter >= from && optional !== 1 && latest.n ? "done" : kept.length);
