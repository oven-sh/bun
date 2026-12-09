import { measure } from "./harness.ts";

measure(8, () => {
  const size = 1200, seen = new Uint8Array(size * size), queue: u32[] = [0];
  let sum = 0;
  seen[0] = 1;
  while (queue.length > 0) {
    const at = queue.shift()!, x = at % size;
    sum += queue.length;
    for (const next of [x > 0 ? at - 1 : at, x + 1 < size ? at + 1 : at, at >= size ? at - size : at, at + size < seen.length ? at + size : at]) {
      if (seen[next] === 1 || Math.imul(next, -1640531535) >>> 29 === 0) continue;
      seen[next] = 1;
      queue.push(next);
    }
  }
  return sum;
});
