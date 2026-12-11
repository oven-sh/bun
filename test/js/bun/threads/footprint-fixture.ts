import assert from "node:assert";
import { readFileSync } from "node:fs";

function residentKB() {
  return Number(/Anonymous:\s*(\d+)/.exec(readFileSync("/proc/self/smaps_rollup", "utf8"))![1]);
}

// Fills the caches of numbers, keys and JSON, the allocator's pages and the stack.
function work() {
  const map = new Map<string, { text: string }>();
  for (let i = 0; i < 1000; i++) map.set("key" + i, { text: String(i * 2.5) });
  const copies: { text: string }[] = JSON.parse(JSON.stringify([...map.values()]));
  const recurse = (depth: number): number => (depth ? recurse(depth - 1) + 1 : 0);
  assert.equal(copies.flatMap(it => it.text.split(".")).length + recurse(2000), 3500);
}

const state = { started: 0, mayEnd: 0 };
const waits: Record<string, () => unknown> = {
  "blocked": () => Atomics.wait(state, "mayEnd", 0),
  "ended": () => Atomics.wait(state, "mayEnd", 0),
  "in its event loop": () => Atomics.waitAsync(state, "mayEnd", 0).value,
};

const [where, history, limit] = process.argv.slice(2);
const threads: Thread<unknown>[] = [];

function start(count: number) {
  for (let i = 0; i < count; i++) {
    const thread = new Thread(async () => {
      if (history === "has worked") work();
      Atomics.add(state, "started", 1);
      Atomics.notify(state, "started");
      await waits[where]();
      if (i < 4) work();
    });
    threads.push(thread);
  }
  for (let seen; (seen = Atomics.load(state, "started")) < threads.length; ) Atomics.wait(state, "started", seen);
}

async function end() {
  Atomics.store(state, "mayEnd", 1);
  Atomics.notify(state, "mayEnd");
  for (const thread of threads) await thread.join();
}

// What is paid once: code, the collector's threads.
start(4);
Bun.gc(true);
const before = residentKB();
const count = 100;
start(count);
if (where === "ended") await end();

const deadline = performance.now() + 20_000;
for (let each, round = 0; (each = (residentKB() - before) / count) > Number(limit); round++) {
  assert(performance.now() < deadline, `${each} KB for each thread`);
  if (history === "has worked" && round % 10 === 0) Bun.gc(true);
  await Bun.sleep(20);
}
await end();
console.log("ok");
