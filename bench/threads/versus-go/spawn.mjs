// Starts and joins `size` empty tasks, 16 at a time.
import { size, startClock, stopClock, sum } from "./lib/harness.mjs";
import { startPool } from "./lib/pool.mjs";
import { threadPerItem } from "./lib/threads.mjs";

const task = i => i + 1;

let total = 0;
if (VARIANT === "workers") {
  const pool = await startPool(task);
  startClock();
  for (let round = 0; round < size >> 4; round++)
    total += sum(await Promise.all(Array.from({ length: 16 }, (_, i) => pool.run(i, 16))));
} else {
  startClock();
  for (let round = 0; round < size >> 4; round++) total += sum(threadPerItem(16, task));
}
stopClock(() => total);
