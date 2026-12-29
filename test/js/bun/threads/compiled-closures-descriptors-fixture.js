// Object.getOwnPropertyDescriptors() creates the prototype of a function. Prints how often it was not one step.
const carrier = new Map();
const turns = new Int32Array(new SharedArrayBuffer(4));
const lastTurn = 600;

function waitFor(turn) {
  for (let spins = 0; Atomics.load(turns, 0) < turn;) if (++spins > 1e6) Atomics.wait(turns, 0, turn - 1, 0.1);
}

const changer = new Thread(() => {
  try {
    for (let turn = 0; turn < lastTurn; turn += 3) {
      waitFor(turn + 1);
      const [[, func]] = carrier;
      // Only a lock that many readers have shared is let go.
      for (let i = 0; i < 400; i++) Object.keys(func);
      Atomics.add(turns, 0, 1);
      for (let i = turn % 101; i--;) Atomics.or(turns, 0, 0);
      func.y = 2;
      delete func.x;
      Atomics.add(turns, 0, 1);
    }
  } finally {
    Atomics.store(turns, 0, lastTurn);
  }
});

let torn = 0;
for (let turn = 0; turn < lastTurn; turn += 3) {
  // A closure that the build sees being changed is not slim, so it goes through a Map.
  carrier.set(1, function () {
    return turn;
  });
  const [[, func]] = carrier;
  func.x = 1;
  Atomics.add(turns, 0, 1);
  waitFor(turn + 2);
  // The result has to escape too.
  const { x, y } = carrier.set(2, Object.getOwnPropertyDescriptors(func)).get(2);
  if (!x && !y) torn++;
  waitFor(turn + 3);
}
changer.join();
console.log(torn);
