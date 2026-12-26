import { once } from "node:events";
import { Worker } from "node:worker_threads";

const counter = { turns: 0 };
for (const spin of [
  flags => {
    let turns = 0;
    while (!flags[0]) turns++;
    return turns;
  },
  flags => {
    let hash = 0;
    while (flags[0] === 0) hash = (hash * 3 + flags[1] * flags[2] + 1) | 0;
    return hash;
  },
  flags => {
    for (let n = 0; flags[0] + flags[1] < 1; n++) counter.turns = n * 2;
  },
  flags => {
    const view = new DataView(flags.buffer);
    let hash = 0;
    while (!view.getInt32(0, true)) hash = (hash * 3 + 1) | 0;
    return hash;
  },
]) {
  const flags = new Int32Array(new SharedArrayBuffer(16));
  const source = 'setTimeout(() => Atomics.store(require("node:worker_threads").workerData, 0, 1), 200)';
  await once(new Worker(source, { eval: true, workerData: flags }), "online");
  spin(flags);
  console.log(flags[0]);
}
