import { count, measure, parallel, scale } from "./harness.mjs";

export const length = 1 << 16;

/** Each thread calls `work(begin, end)` on its own part of the indices, again and again. */
export const measureParts = (rounds, work) =>
  measure(() =>
    parallel(index => {
      const begin = Math.floor((length * index) / count);
      const end = Math.floor((length * (index + 1)) / count);
      let sum = 0;
      for (let round = 0; round < rounds * scale; round++) sum += work(begin, end);
      return sum;
    }),
  );
