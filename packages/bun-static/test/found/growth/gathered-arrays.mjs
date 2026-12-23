// parts
// An array that was sparse at first is as fast as any other once it is full.
const length = 17e6 * process.argv.length;
function timeToFill(list) {
  let least = Infinity;
  for (let round = 0; round < 5; round++) {
    const start = process.cpuUsage().user;
    for (let n = 0; n < length; n++) list[n] = n;
    least = Math.min(least, process.cpuUsage().user - start);
  }
  return least;
}
const lengthened = [];
lengthened.length = length;
console.log(timeToFill(lengthened) < 2.5 * timeToFill([]) ? "done" : "slower");
