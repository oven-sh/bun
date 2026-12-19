// Each thread reads 30 keys of 150 shapes, which take 144 KB of its table of lookups. The table can grow to 4 MB.
import assert from "node:assert";
import { readFileSync } from "node:fs";

const residentKB = () => Number(/Anonymous:\s*(\d+)/.exec(readFileSync("/proc/self/smaps_rollup", "utf8"))[1]);

const count = 8;
const state = { done: 0, round: 0, mayEnd: false };

function work() {
  const keys = Array.from({ length: 30 }, () => Symbol());
  const prototype = Object.fromEntries(keys.map(key => [key, 1]));
  const make = () => Object.create(Object.create(prototype));
  const records = Array.from({ length: 150 }, make);
  const sumOf = record => keys.reduce((sum, key) => sum + record[key], 0);
  for (let round = 0; !state.mayEnd; round++) {
    records[round % 150] = make();
    for (let i = round % 10; i < 150; i += 10) for (let n = 0; n < 4; n++) assert.equal(sumOf(records[i]), 30);
    Atomics.add(state, "done", 1);
    Atomics.notify(state, "done");
    while (Atomics.load(state, "round") === round) Atomics.wait(state, "round", round);
  }
  for (const record of records) {
    Object.getPrototypeOf(record)[keys[0]] = 2;
    for (let n = 0; n < 4; n++) assert.equal(sumOf(record), 31);
  }
}

function waitForRound() {
  for (let done; (done = Atomics.load(state, "done")) < (state.round + 1) * count;) Atomics.wait(state, "done", done);
}

function startRound() {
  Atomics.add(state, "round", 1);
  Atomics.notify(state, "round");
}

const threads = Array.from({ length: count }, () => new Thread(work));
waitForRound();
Bun.gc(true);
const before = residentKB();
const addedKB = () => (residentKB() - before) / count;

const isBusy = process.argv[2] === "busy";
for (let round = 0; round < 1000; round++) {
  startRound();
  waitForRound();
  if (isBusy) Bun.gc(true);
}
const deadline = performance.now() + (isBusy ? 0 : 20_000);
for (let round = 0; addedKB() > Number(process.argv[3]); round++) {
  assert(performance.now() < deadline, `${addedKB()} KB for each thread`);
  if (round % 10 === 0) Bun.gc(true);
  await Bun.sleep(20);
}

state.mayEnd = true;
startRound();
for (const thread of threads) thread.join();
console.log("ok");
