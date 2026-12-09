/** What is stored has to be there before the clock is read. */
const result = new Float64Array(1);

export function measure(rounds: int, run: () => number): void {
  let best = Infinity;
  for (let r = 0; r < rounds; r++) {
    const start = performance.now();
    result[0] = run();
    best = Math.min(best, performance.now() - start);
  }
  console.log(best.toFixed(1), result[0]);
}
