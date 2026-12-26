import { promisify } from "node:util";
import { checkpoint, log } from "../system/common.js";

// Next.js makes timeouts fire in one turn by giving them the same start.
await new Promise(resolve => {
  const order = [];
  const first = setTimeout(() => (order.push("first"), setImmediate(() => resolve(log(order)))), 1);
  Bun.sleepSync(3);
  const second = setTimeout(() => order.push("second"), 1);
  second._idleStart = first._idleStart;
  log(second._idleStart === first._idleStart);
});
checkpoint();

const moved = setTimeout(() => {}, 1e5);
const start = moved._idleStart - 100;
moved._idleStart = start;
log(moved._idleStart === start, moved._idleTimeout);
for (const id of [` ${+moved}`, `${+moved}.0`, `0${+moved}`]) clearTimeout(id);
log(moved._destroyed);
clearTimeout(`${+moved}`);
log(moved._destroyed);
try {
  new moved.constructor();
} catch (error) {
  log(error.code);
}

let calls = 0;
const interval = setInterval(() => (calls++, (interval._idleTimeout = -1)), 1);
await Bun.sleep(20);
log(calls, interval._idleTimeout);

log(promisify(setInterval) === require("node:timers/promises").setInterval);

const order = [];
process.once("uncaughtException", () => order.push("caught"));
setImmediate(() => {
  process.nextTick(() => order.push("tick"));
  throw new Error();
});
setImmediate(() => order.push("next"));
await new Promise(setImmediate);
log(order);

let turns = 0;
const overdue = setTimeout(() => {
  if (!turns++) setImmediate(() => (log(turns < 100), clearTimeout(overdue)));
  if (turns < 100) overdue.refresh()._idleStart -= 1000;
}, 5);
