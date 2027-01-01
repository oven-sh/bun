import { fullGC } from "bun:jsc";
import { readFileSync } from "node:fs";

const MB = 2 ** 20;
const resident = () => Number(/RssAnon:\s*(\d+)/.exec(readFileSync("/proc/self/status", "latin1"))![1]) / 1024;

const sizes: number[] = [];
for (let size = 200; size < 400_000; size = Math.ceil(size * 1.4)) sizes.push(size);

// Every page of these cells has bits set, which releasing it would clear.
function fillAndCountDamaged(size: number, bytes: number, id: number) {
  const ones = (1n << BigInt(size * 8)) - 1n;
  const held: bigint[] = [];
  while (held.length * size < bytes) held.push(ones - BigInt(held.length + id));
  return held.filter((cell, index) => ones - cell !== BigInt(index + id)).length;
}

const onThreads = <T>(run: (id: number) => T) => Array.from({ length: 8 }, (_, id) => new Thread(run, id));

function race() {
  const threads = onThreads(id => {
    let damaged = 0;
    for (let round = 0; round < 4 * sizes.length; round++) {
      damaged += fillAndCountDamaged(sizes[(round + (id & 1)) % sizes.length], 2 * MB, id);
      // This releases every retired page, while the others take them.
      if (round % 16 === 2 * id) Bun.gc(true);
    }
    return damaged;
  });
  return threads.map(thread => thread.join());
}

// The main thread is in join(), so its timers do not fire. The Thread that measures is never idle, so it releases nothing.
function idle(where: string, limit: number) {
  const state = { arrived: 0, step: 0 };
  const go = (step: number) => (Atomics.store(state, "step", step), Atomics.notify(state, "step"));
  const arrive = () => Atomics.add(state, "arrived", 1);
  const nap = () => Atomics.wait({ never: 0 }, "never", 0, 5);
  const fill = (id: number) => sizes.slice(6).reduce((sum, size) => sum + fillAndCountDamaged(size, MB, id), 0);
  const threads = onThreads(id => {
    arrive();
    Atomics.wait(state, "step", 0);
    try {
      return fill(id);
    } finally {
      arrive();
      if (where === "blocked") Atomics.wait(state, "step", 1);
      if (where === "in their event loops") {
        const timer = setInterval(() => Atomics.load(state, "step") === 2 && clearInterval(timer), 10);
      }
    }
  });
  const growth = new Thread(() => {
    while (Atomics.load(state, "arrived") < threads.length) nap();
    const atStart = resident();
    go(1);
    while (Atomics.load(state, "arrived") < 2 * threads.length) nap();
    const busy = resident() - atStart;
    // Unlike Bun.gc(true) this releases nothing below the budget of 32 MB.
    fullGC();
    for (const deadline = performance.now() + 20_000; resident() - atStart >= limit && performance.now() < deadline;)
      for (let i = 0; i < 20; i++) nap();
    const idle = resident() - atStart;
    go(2);
    return { busy, idle };
  }).join();
  return { ...growth, damaged: threads.map(thread => thread.join()) };
}

const [name, where, limit] = process.argv.slice(2);
console.log(JSON.stringify(name === "race" ? race() : idle(where, Number(limit))));
