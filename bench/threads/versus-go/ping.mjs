// `size` round trips between two tasks.
import { size, startClock, stopClock } from "./lib/harness.mjs";
import { sharedInts, startPool } from "./lib/pool.mjs";
import { Channel } from "./lib/threads.mjs";

let total;
if (VARIANT === "workers") {
  const play = (ball, first) => {
    for (let turn = first; turn < 2 * size; turn += 2) {
      while (Atomics.load(ball, 0) !== turn) Atomics.wait(ball, 0, turn - 1);
      Atomics.add(ball, 0, 1);
      Atomics.notify(ball, 0);
    }
  };
  const pool = await startPool(ball => play(ball, 1), 1);
  startClock();
  const ball = sharedInts(1);
  const other = pool.run(ball);
  play(ball, 0);
  await other;
  total = ball[0];
} else {
  startClock();
  const there = new Channel(1);
  const back = new Channel(1);
  new Thread(() => {
    for (let value; (value = there.receive()) !== undefined;) back.send(value + 1);
  });
  total = new Thread(() => {
    let value = 0;
    for (let i = 0; i < size; i++) {
      there.send(value + 1);
      value = back.receive();
    }
    there.close();
    return value;
  }).join();
}
stopClock(() => total);
