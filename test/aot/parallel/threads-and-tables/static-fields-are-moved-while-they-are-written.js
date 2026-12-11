// Static fields lie in variables until something lists or redefines them. No store is lost when another thread does.
// Env: BUN_JSC_useJSThreads=1
class Counters {
  static stop = false;
  static turns = 0;
  static step = 1;
}
function count() {
  let turns = 0;
  while (!Counters.stop) {
    Counters.turns += Counters.step;
    turns++;
  }
  return turns;
}
const counter = new Thread(count);
while (Counters.turns < 1000);
console.log(Object.keys(Counters).join());
for (const before = Counters.turns; Counters.turns < before + 1000; );
Counters.stop = true;
const turns = counter.join();
console.log(Counters.turns === turns, Object.getOwnPropertyDescriptor(Counters, "turns").value === turns);

// Only one thread names `mine`.
class Apart {
  static mine = 0;
}
const control = { started: false, done: false };
const adder = new Thread(() => {
  while (!control.started);
  Apart.added = true;
  control.done = true;
});
let expected = 0;
while (!control.done) {
  control.started = true;
  for (let i = 0; i < 100000; i++) Apart.mine++;
  expected += 100000;
}
adder.join();
console.log(Apart.mine === expected, { ...Apart }.mine === expected);

class Tickets {
  static next = 0;
}
const takers = [0, 1, 2].map(
  () =>
    new Thread(() => {
      for (let i = 0; i < 2000; i++) Atomics.add(Tickets, "next", 1);
    }),
);
takers.forEach(thread => thread.join());
console.log(Tickets.next);
