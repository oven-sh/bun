// What is native in Bun gives its caller's asynchronous context back when a timeout ends a callback.

import { AsyncLocalStorage } from "node:async_hooks";
import { runInNewContext } from "node:vm";

const storage = new AsyncLocalStorage();
function spin() {
  while (process.argv.length);
}
function stop(name, f) {
  try {
    runInNewContext("f()", { f }, { timeout: 100 });
  } catch (error) {
    console.log(name, error.code, storage.getStore());
  }
}
for (const [name, listener] of Object.entries({ listener: spin, job: () => queueMicrotask(spin) }))
  await new Promise(resolve => {
    const { port1, port2 } = storage.run("maker", () => new MessageChannel());
    port1.onmessage = ({ data }) => {
      if (data) return listener();
      storage.run("caller", stop, name, () => port1.close());
      (port2.close(), setImmediate(resolve));
    };
    (port2.postMessage(0), port2.postMessage(1));
  });
const plain = storage.run("maker", () => new ReadableStream({ cancel: spin }));
storage.run("caller", stop, "cancel", () => plain.cancel());
const direct = storage.run("maker", () => new ReadableStream({ type: "direct", pull: spin }));
storage.run("caller", stop, "pull", () => direct.getReader().read());

// And it ends the dispatch of an event.
const [target, event] = [new EventTarget(), new Event("a")];
target.addEventListener("a", spin, { once: true });
target.addEventListener("a", () => console.log("next listener"), { once: true });
storage.run("caller", stop, "event", () => target.dispatchEvent(event));
console.log(event.eventPhase, target.dispatchEvent(event));
