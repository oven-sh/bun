import { measure, next, row, seed, tasks, turns } from "./common.mjs";

const size = 1 << 16;
const keyAt = i => Math.imul(i, 0x3779b1) & 0x3fffffff;

function numbers(writesIn128) {
  const map = new Map();
  for (let i = 0; i < size; i++) map.set(keyAt(i), i & 7);
  const body = task => {
    let sum = 0;
    for (let i = 0, x = seed(task); i < turns; i++) {
      x = next(x);
      const at = x & (size - 1);
      if (x >>> 25 < writesIn128) map.set(keyAt(at), (i << 3) | (at & 7));
      else sum += map.get(keyAt(at)) & 7;
    }
    return sum;
  };
  measure(tasks, body, sum => sum + map.size);
}

function strings(writesIn128) {
  const map = new Map();
  for (let i = 0; i < size; i++) map.set("user:" + keyAt(i), i & 7);
  // Equal to the keys in the map, not the same strings.
  const keys = Array.from({ length: size }, (_, i) => "user:" + keyAt(i));
  const body = task => {
    let sum = 0;
    for (let i = 0, x = seed(task); i < turns; i++) {
      x = next(x);
      const at = x & (size - 1);
      if (x >>> 25 < writesIn128) map.set(keys[at], (i << 3) | (at & 7));
      else sum += map.get(keys[at]) & 7;
    }
    return sum;
  };
  measure(tasks, body, sum => sum + map.size);
}

// A task reads any key, and adds and deletes its own, so the size at the end does not depend on the order.
function churn(writesIn128) {
  const map = new Map();
  for (let i = 0; i < size; i++) if (i & 256) map.set(keyAt(i), i);
  const body = task => {
    let wrong = 0;
    for (let i = 0, x = seed(task); i < turns; i++) {
      x = next(x);
      const at = x & (size - 1);
      const own = (at & -tasks) | task;
      if (x >>> 25 >= writesIn128) {
        const value = map.get(keyAt(at));
        if (value !== undefined && value !== at) wrong++;
      } else if (x & size) map.set(keyAt(own), own);
      else map.delete(keyAt(own));
    }
    return wrong;
  };
  measure(tasks, body, sum => sum + map.size);
}

function grow(iterates) {
  const map = new Map();
  const body = task => {
    for (let i = 0; i < turns; i++) map.set(keyAt(task * turns + i), i);
    return 0;
  };
  const iterate = () => {
    let sum = 0;
    if (iterates) for (const value of map.values()) sum += value & 7;
    return sum;
  };
  measure(tasks, body, sum => sum + map.size, iterate);
}

if (row === "read") numbers(1);
if (row === "write") numbers(64);
if (row === "read-strings") strings(1);
if (row === "write-strings") strings(64);
if (row === "read-churn") churn(2);
if (row === "churn") churn(64);
if (row === "grow") grow(false);
if (row === "grow-iterate") grow(true);
