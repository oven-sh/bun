// parts
// Each array is dead before the next one gets its length.
function mostResident(length) {
  let most = 0;
  for (let round = 0; round < 5; round++) {
    const list = [];
    list.length = length;
    list.fill(1);
    most = Math.max(most, list[77] * process.memoryUsage.rss());
  }
  return most;
}
const length = 4e7 * (process.argv.length - 1);
console.log(mostResident(length) < 2.5 * 8 * length ? "done" : "kept");
