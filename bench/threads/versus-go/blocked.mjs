// `size` tasks wait at once, each on its own inbox. Then each gets a message and replies. Without Threads, they are async functions.
import { cores, elapsed, extra, size, startClock, stopClock, sum } from "./lib/harness.mjs";
import { startPool } from "./lib/pool.mjs";
import { mix } from "./lib/text.mjs";
import { Channel, needThreads } from "./lib/threads.mjs";

function startAsyncTasks(first, step) {
  const inboxes = [];
  const tasks = [];
  const task = async id => mix(id, await new Promise(resolve => inboxes.push(resolve)));
  for (let id = first; id < size; id += step) tasks.push(task(id));
  return async function wake() {
    inboxes.forEach((send, i) => send(size - (first + i * step)));
    return sum(await Promise.all(tasks));
  };
}

let total;
if (VARIANT === "serial") {
  startClock();
  total = await startAsyncTasks(0, 1)();
} else if (VARIANT === "workers") {
  let wake;
  const pool = await startPool(job => (job === "wake" ? wake() : void (wake = startAsyncTasks(job, cores))));
  startClock();
  await Promise.all(Array.from({ length: cores }, (_, first) => pool.run(first)));
  total = sum(await Promise.all(pool.each("wake")));
} else {
  needThreads(size);
  startClock();
  const started = { count: 0, all: new Channel(1) };
  const task = (id, inbox) => {
    if (Atomics.add(started, "count", 1) === size - 1) started.all.close();
    return mix(id, inbox.receive());
  };
  const inboxes = Array.from({ length: size }, () => new Channel(1));
  const threads = inboxes.map((inbox, id) => new Thread(task, id, inbox));
  started.all.receive();
  extra.beforeWake = elapsed();
  inboxes.forEach((inbox, id) => inbox.send(size - id));
  total = sum(threads.map(thread => thread.join()));
}
stopClock(() => total);
