// The parallel map of the documentation. Its results stay alive.
import { measure, parallel, scale } from "./harness.mjs";

const items = Array.from({ length: 100_000 * scale }, (_, id) => ({ id }));
const results = new Array(items.length);
const next = { i: 0 };

function transform(item) {
  let hash = item.id;
  for (let i = 0; i < 500; i++) hash = ((hash << 5) ^ (hash >> 3) ^ i) & 0xffffff;
  return { id: item.id, hash };
}

measure(() => {
  parallel(() => {
    for (;;) {
      const i = THREADS ? Atomics.add(next, "i", 1) : next.i++;
      if (i >= items.length) return 0;
      results[i] = transform(items[i]);
    }
  });
  return results.reduce((sum, result) => sum + result.hash, 0);
});
