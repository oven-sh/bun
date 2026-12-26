// parts, sealed
import { AsyncLocalStorage } from "node:async_hooks";
import { check, peak, zero } from "./common.js";

// A signal that nothing listens to goes long before it is due, with all that it has.
const [lasting, target, storage] = [new AbortController(), new EventTarget(), new AsyncLocalStorage()];
const listener = () => check("not due", false);
const listen = signal => (signal.addEventListener("abort", listener), signal.removeEventListener("abort", listener));
const uses = {
  unused: signal => signal.aborted,
  listen,
  handler: signal => ((signal.onabort = listener), (signal.onabort = null)),
  dependent: signal => listen(AbortSignal.any([signal, lasting.signal])),
  overtaken(signal) {
    const controller = new AbortController();
    AbortSignal.any([signal, controller.signal]).onabort = () => {};
    controller.abort(1);
  },
  option(signal) {
    target.addEventListener("x", listener, { signal });
    target.removeEventListener("x", listener);
  },
};
for (const name in uses) {
  const before = peak();
  for (let n = zero; n < 30000; n++) {
    const signal = storage.run(Array(300).fill(n), () => AbortSignal.timeout(1e8));
    signal.own = Array(300).fill(n);
    uses[name](signal);
  }
  check(name + ", " + (peak() - before), peak() - before < 40);
}
console.log("done");
