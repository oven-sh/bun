"use dough";
import { scheduler, setImmediate, setInterval, setTimeout } from "node:timers/promises";

export const promises = {
  setTimeout: (delay, value, options) => setTimeout(delay, value, options),
  setImmediate: (value, options) => setImmediate(value, options),
  setInterval: (delay, value, options) => setInterval(delay, value, options),
  scheduler: { wait: (delay, options) => scheduler.wait(delay, options), yield: () => scheduler.yield() },
};
