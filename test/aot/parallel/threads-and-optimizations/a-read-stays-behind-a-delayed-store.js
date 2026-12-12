// The first store of a turn is made behind the turn's last test. What only the next turn uses is still read after it.
// Env: BUN_JSC_useJSThreads=1
const length = 100;
function make() {
  const list = [];
  for (let i = 0; i < length; i++) list.push(i + 0.5);
  return list;
}

function runningSum(sums, doubled, from) {
  let last = 0;
  for (let i = 0; i < length; i++) {
    sums[i] += last;
    doubled[i] = from[i] * 2;
    last = sums[i];
  }
}

const sums = make();
const doubled = make();
const from = make();
new Thread(() => runningSum(sums, doubled, from)).join();
console.log(sums.join());
for (const list of [sums, doubled, from]) list.push(1.5);
