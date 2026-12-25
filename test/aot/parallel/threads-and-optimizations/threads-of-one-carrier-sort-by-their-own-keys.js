// The keys of a short list are collected in an array that the next sort uses again, by a loop in which the Thread can be preempted.
// Env: BUN_JSC_useJSThreads=1
// Env: BUN_JSC_jsThreadCarriers=1
// Env: BUN_JSC_jsThreadSpareCarriers=0
// Env: BUN_JSC_jsThreadTimeSlice=50
// Env: BUN_JSC_jsThreadsPreemptAtPolls=100000
// STATISTIC: SortComparatorCallsElided >= 1
class Item {
  constructor(rank) {
    this.rank = rank;
  }
}
const gate = { left: 3 };
function run(thread) {
  if (Atomics.sub(gate, "left", 1) === 1) Atomics.notify(gate, "left");
  for (let left; (left = Atomics.load(gate, "left"));) Atomics.wait(gate, "left", left);
  let misplaced = 0;
  for (let round = 0; round < 300; round++) {
    const list = [];
    for (let i = 0; i < 31; i++) list.push(new Item((i * (thread + 2) + round) % 31));
    list.sort((a, b) => a.rank - b.rank);
    for (let i = 0; i < 31; i++) if (list[i].rank !== i) misplaced++;
  }
  return misplaced;
}
console.log(
  [0, 1, 2]
    .map(thread => new Thread(run, thread))
    .map(thread => thread.join())
    .join(),
);
