// Handing off that one core cannot keep up with: tasks in a ring each send their value on, wait for their neighbor's and
// compute the next from both, `size` times in all. The option is the number of tasks and the steps of each computation.
import { option, size, startClock, stopClock, sum } from "./lib/harness.mjs";
import { churn, mix } from "./lib/text.mjs";
import { Channel, needThreads, threadPerItem } from "./lib/threads.mjs";

const [count, steps] = option.split(",").map(Number);
const advance = (value, received) => churn(mix(value, received >> 1), steps | 0);

let values;
if (VARIANT === "serial") {
  startClock();
  values = Array.from({ length: count }, (_, id) => id);
  for (let round = 0; round < size / count; round++)
    values = values.map((value, id) => advance(value, values.at(id - 1)));
} else {
  needThreads(count);
  startClock();
  const inboxes = Array.from({ length: count }, () => new Channel(1));
  values = threadPerItem(count, id => {
    let value = id;
    for (let round = 0; round < size / count; round++) {
      inboxes[(id + 1) % count].send(value);
      value = advance(value, inboxes[id].receive());
    }
    return value;
  });
}
stopClock(() => sum(values));
