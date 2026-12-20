// Emitters, targets, signals and asynchronous context.

import { AsyncLocalStorage } from "node:async_hooks";
import events from "node:events";
import timers from "node:timers/promises";
import { nothing, record, repeat } from "./common.js";

const [emitter, storage] = [new events.EventEmitter(), new AsyncLocalStorage()];
const [heard, target] = [events.on(emitter, "a"), new EventTarget()];
await repeat(8000, n =>
  storage.run(record(n), async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const all = [heard.next(), events.once(emitter, "a"), timers.setImmediate(n, n % 2 ? { signal } : undefined)];
    (signal.addEventListener("abort", nothing), target.addEventListener("a", () => n, { once: true }));
    (emitter.emit("a", storage.getStore()), target.dispatchEvent(new Event("a")), await Promise.all(all));
    (signal.throwIfAborted(), n % 3 ? signal.removeEventListener("abort", nothing) : controller.abort());
  }),
);
