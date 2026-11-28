// TOTAL immediates, K per turn: TOTAL/K turns.
const TOTAL = +process.argv[2], K = +process.argv[3];
let left = TOTAL;
function cb() {}
function turn() {
  // the last immediate of each batch schedules the next batch
  for (let i = 0; i < K - 1; i++) setImmediate(cb);
  left -= K;
  setImmediate(left > 0 ? turn : cb);
}
turn();
