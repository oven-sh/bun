// default, open, parts
const latest = [];
for (let round = 0; round < 30; round++) {
  const list = [];
  list.length = 17e6 * process.argv.length;
  latest[round % 6] = list.fill(round + 0.5, 3);
}
console.log(latest[5][9] === 29.5 ? "done" : latest[5][9]);
