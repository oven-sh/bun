// A context that a getter of "then" enters is the caller's, and not that of the function that awaits.

import { AsyncLocalStorage } from "node:async_hooks";

const storage = new AsyncLocalStorage();
const results = {
  nothing() {},
  error() {
    throw 1;
  },
  method: () => resolve => resolve(1),
};
const consumers = {
  async direct(value) {
    try {
      await value;
    } catch {}
    return storage.getStore();
  },
  async loop(value) {
    try {
      for await (const _ of [value]);
    } catch {}
    return storage.getStore();
  },
};
for (const result in results)
  for (const consumer in consumers) {
    const value = {
      get then() {
        return (storage.enterWith("entered"), results[result]());
      },
    };
    const [promise, ofCaller] = storage.run("outer", () => [consumers[consumer](value), storage.getStore()]);
    console.log(result, consumer, await promise, ofCaller);
  }
