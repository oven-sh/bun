import { measure, row, tasks, turns } from "./common.mjs";

const newCounter = () => ({ count: 1 });
const counters = Array.from({ length: tasks }, newCounter);
const total = sum => counters.reduce((sum, counter) => sum + counter.count, sum);

function add(counter) {
  for (let i = 0; i < turns; i++) Atomics.add(counter, "count", 1);
  return 0;
}

function store(counter) {
  for (let i = 0; i < turns; i++) Atomics.store(counter, "count", i);
  return 0;
}

function load(counter) {
  let seen = 0;
  for (let i = 0; i < turns; i++) if (Atomics.load(counter, "count") === 1) seen++;
  return seen;
}

function compareExchange(counter) {
  for (let i = 0; i < turns; i++) {
    for (;;) {
      const old = Atomics.load(counter, "count");
      if (Atomics.compareExchange(counter, "count", old, old + 1) === old) break;
    }
  }
  return 0;
}

const stack = { top: null };

function pushAndPop() {
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const node = { value: i & 7, next: null };
    for (;;) {
      const top = Atomics.load(stack, "top");
      node.next = top;
      if (Atomics.compareExchange(stack, "top", top, node) === top) break;
    }
    for (;;) {
      const top = Atomics.load(stack, "top");
      if (Atomics.compareExchange(stack, "top", top, top.next) !== top) continue;
      sum += top.value;
      break;
    }
  }
  return sum;
}

if (row === "add-own") measure(tasks, task => add((counters[task] = newCounter())), total);
if (row === "add-hot") measure(tasks, () => add(counters[0]), total);
if (row === "store-own") measure(tasks, task => store((counters[task] = newCounter())), total);
if (row === "load") measure(tasks, () => load(counters[0]), total);
if (row === "cas-hot") measure(tasks, () => compareExchange(counters[0]), total);
if (row === "stack") measure(tasks, pushAndPop, total);
