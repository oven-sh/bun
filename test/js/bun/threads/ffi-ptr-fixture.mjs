import { ptr, read } from "bun:ffi";
import { heapStats } from "bun:jsc";
import assert from "node:assert/strict";

const make = byte => new Uint8Array(64).fill(byte);
const clobber = depth => (depth ? clobber(depth - 1) + 1 : 0);

// Whatever has been freed is written over.
function collect() {
  Bun.gc(true);
  return Array.from({ length: 20_000 }, () => make(0));
}

// Only the addresses are left of the buffers while the function waits.
function hold(byte, wait, depth = 8) {
  return readAfter(ptr(make(byte)), byte, wait, depth);
}
function readAfter(address, byte, wait, depth) {
  if (depth) hold(byte, wait, depth - 1);
  else wait(clobber(200));
  assert.equal(read.u8(address, 63), byte);
}

function waitUntil(state, key, wanted) {
  for (let value; (value = Atomics.load(state, key)) < wanted;) Atomics.wait(state, key, value);
}
function count(state, key) {
  Atomics.add(state, key, 1);
  Atomics.notify(state, key);
}

// The collections come while they all wait, and after one has come back.
function whileWaiting(length, wait) {
  const state = { waiting: 0, done: 0 };
  const run = i =>
    hold(1 + (i % 200), () => {
      count(state, "waiting");
      wait(state);
      if (!i) collect();
    });
  const threads = Array.from({ length }, (_, i) => new Thread(run, i));
  waitUntil(state, "waiting", length);
  collect();
  new Thread(collect).join();
  count(state, "done");
  for (const thread of threads) thread.join();
}

// The reviver cannot be inlined. Once its frame is written over, looking for it from another stack runs off this one.
function takeAddressAndReturn() {
  JSON.parse("0", () => void ptr(new Int16Array(64)));
  clobber(2000);
}

const cases = {
  // So many that frames are copied away from their stacks.
  "Threads wait"() {
    whileWaiting(300, state => waitUntil(state, "done", 1));
  },
  "Threads are preempted"() {
    whileWaiting(3, state => {
      while (!Atomics.load(state, "done"));
    });
  },
  "a Thread joins its child"() {
    const joinChild = () => {
      new Thread(() => hold(2, collect)).join();
      collect();
    };
    new Thread(() => hold(1, joinChild)).join();
  },
  // Each goes on in the middle of a call, after one on another stack has taken an address and ended.
  "Threads end in turn"() {
    const state = { waiting: 0, turn: 0 };
    const run = turn => {
      count(state, "waiting");
      waitUntil(state, "turn", turn);
      assert.equal(read.u8(ptr(make(turn))), turn);
      takeAddressAndReturn();
      count(state, "turn");
    };
    const threads = Array.from({ length: 64 }, (_, i) => new Thread(run, 1 + ((i * 27) % 64)));
    waitUntil(state, "waiting", threads.length);
    count(state, "turn");
    for (const thread of threads) thread.join();
  },
  "Threads wait after an inner function has returned"() {
    whileWaiting(8, state => {
      takeAddressAndReturn();
      waitUntil(state, "done", 1);
    });
  },
  "Threads wait after the function has returned"() {
    const state = { waiting: 0, done: 0 };
    const run = () => {
      takeAddressAndReturn();
      count(state, "waiting");
      waitUntil(state, "done", 1);
    };
    const threads = Array.from({ length: 64 }, () => new Thread(run));
    waitUntil(state, "waiting", threads.length);
    Bun.gc(true);
    const { Int16Array: left = 0 } = heapStats().objectTypeCounts;
    count(state, "done");
    for (const thread of threads) thread.join();
    assert(left < threads.length / 4, `${left} buffers are left`);
  },
};

cases[process.argv[2]]();
console.log("ok");
