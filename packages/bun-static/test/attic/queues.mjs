// The image points into the middle of large storage: that of the queue of jobs, and that of an array of the program.
const recordOf = n => JSON.parse(JSON.stringify({ n, list: [n, { n }] }));
const waiting = [];
const kept = [];
let sum = 0;
async function task(_, n) {
  waiting.push(recordOf(n));
  for (let step = 0; step < 3; step++) {
    await 0;
    sum += recordOf(n).list[1].n;
  }
  const record = waiting.shift();
  if (n % 20 === 0) kept.push(record);
  return record.n;
}
for (let round = 0; round < 3; round++) {
  await new Promise(setImmediate);
  for (const n of await Promise.all(Array.from({ length: +process.argv[2] }, task))) sum += n;
  console.log(sum, JSON.stringify(kept));
}
