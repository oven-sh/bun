// Allocates closures and growing arrays that die young.
import { count, measure, parallel, scale } from "./harness.mjs";

function run(job) {
  const steps = [];
  for (let i = 0; i < 50; i++) {
    const pair = [job & 0xff, i];
    steps.push(value => [value + pair[0], pair[1]]);
  }
  return steps.map(step => step(1)).reduce((sum, pair) => sum + pair[0] + pair[1], 0);
}

measure(() =>
  parallel(index => {
    let sum = 0;
    for (let job = index; job < 48_000 * scale; job += count) sum += run(job);
    return sum;
  }),
);
