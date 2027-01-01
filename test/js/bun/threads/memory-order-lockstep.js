import { spinFactor } from "./spins.cjs";

const maxSpins = 200 * spinFactor;

// Each step gets a thread, and the threads begin each round together.
// The wait is bounded, so that a busy machine only makes the test less sharp.
export function inLockstep(rounds, ...steps) {
  const arrivals = new Int32Array(64);
  const run = step => {
    for (let round = 1; round <= rounds; round++) {
      Atomics.add(arrivals, 32, 1);
      for (let spins = 0; Atomics.load(arrivals, 32) < 2 * round && (spins < maxSpins || round === 1);) spins++;
      step(round);
    }
  };
  for (const thread of steps.map(step => new Thread(run, step))) thread.join();
}
