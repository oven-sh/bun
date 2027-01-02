// parts
const length = 17e6 * process.argv.length;
function fill() {
  const room = [];
  room.length = length;
  return room.fill(1.5, 3)[9];
}
let sum = 0;
for (let n = 0; n < 4; n++) sum += fill();
console.log(sum === 6 && process.memoryUsage.rss() < 13 * length ? "done" : "an earlier one is kept");
