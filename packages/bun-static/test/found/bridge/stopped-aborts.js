// Node's modules hear of an abort although an earlier listener stops the event, wherever the signal is.
import { addAbortListener, EventEmitter, getEventListeners, once } from "node:events";
import { PassThrough } from "node:stream";
import { finished } from "node:stream/promises";
import { setTimeout } from "node:timers/promises";

const move = (0, eval)("/* bun:jsc */ signal => signal.addEventListener('other', () => {})");
const waits = {
  once: signal => once(new EventEmitter(), "never", { signal }),
  timer: signal => setTimeout(1e6, 0, { signal, ref: false }),
  finished: signal => finished(new PassThrough(), { signal }),
  listener: signal => new Promise((_, reject) => addAbortListener(signal, () => reject(signal.reason))),
};
for (const [name, wait] of Object.entries(waits))
  for (const moves of ["never", "before", "after"]) {
    const controller = new AbortController();
    const { signal } = controller;
    signal.addEventListener("abort", event => event.stopImmediatePropagation());
    if (moves === "before") move(signal);
    let outcome = "waits";
    wait(signal).catch(error => (outcome = error.name));
    if (moves === "after") move(signal);
    signal.addEventListener("abort", () => console.log("not stopped"));
    controller.abort();
    await new Promise(setImmediate);
    console.log(name, moves, outcome, getEventListeners(signal, "abort").length);
  }
