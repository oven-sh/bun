// parts
// An array that was sparse at first is as fast as any other once it is full.
const length = 17e6 * process.argv.length;
// Only the sum is exact.
const cpuTime = ({ user, system } = process.cpuUsage()) => user + system;
function timeToFill(list) {
  let least = Infinity;
  for (let round = 0; round < 5; round++) {
    const start = cpuTime();
    for (let n = 0; n < length; n++) list[n] = n;
    least = Math.min(least, cpuTime() - start);
  }
  return least;
}
const filled = [];
filled.length = length;
filled.fill(1, 3, -1);
if (2 in filled || filled[length - 2] !== 1 || length - 1 in filled) console.log("other elements");
try {
  console.log(Object.freeze(Array(1e5).fill(0)).fill(1, 0xffff).length);
} catch {}
const lengthened = [];
lengthened.length = length;
console.log(timeToFill(lengthened) < 2.5 * timeToFill([]) ? "done" : "slower");
