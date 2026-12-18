// The order of ticks, jobs, immediates and timers. Each callback ends by waiting until every timer is due.

import promised from "node:timers/promises";
import { promisify } from "node:util";
import {
  call,
  chance,
  int,
  junk,
  log,
  main,
  one,
  pick,
  rarely,
  settings,
  sleep,
  some,
  steps,
  times,
  turn,
  watch,
  isTame,
} from "./kit.js";

function spin(ms) {
  for (const end = performance.now() + ms; performance.now() < end;);
}
// Timeouts move to the engine with at least a millisecond left.
settings.startsEngine = false;
main(async seed => {
  if (!isTame && seed % 5 === 3) (new FormData(), await sleep(2));
  const [timers, immediates, controller] = [[], [], new AbortController()];
  let [count, isOver, isBusy] = [0, false, true];
  const due = x => (spin(1.2), x);
  function body(depth) {
    const [id, actions, throws] = [int(1000), times(depth ? int(3) : 0, () => action(depth - 1)), chance(0.05)];
    return function (...args) {
      if (isOver || count++ > 40) return;
      isBusy = true;
      log("ran", id, args, timers.indexOf(this), immediates.indexOf(this), this?._destroyed);
      for (const act of actions) act();
      if (throws) throw new Error(`thrown ${id}`);
    };
  }
  function action(depth) {
    const [f, k, args] = [body(depth), int(60), times(int(3), n => n)];
    const delay = rarely(1, 0, undefined, "1", 0.5, 1.9, null);
    const options = some({ signal: controller.signal, ref: true });
    const timer = () => timers[k % timers.length];
    const immediate = () => immediates[k % immediates.length];
    const actions = {
      tick: () => process.nextTick(f, ...args),
      job: () => queueMicrotask(f),
      then: () => void Promise.resolve(k).then(f),
      immediate: () => immediates.push(setImmediate(f, ...args)),
      timeout: () => due(timers.push(setTimeout(f, delay, ...args))),
      timeout2: () => due(timers.push(setTimeout(f, delay))),
      distant: () => timers.push(setTimeout(f, 1e6)),
      interval(left = 2) {
        const t = setInterval(() => (--left || clearInterval(t), spin(1.2), f()), delay);
        return due(timers.push(t));
      },
      clear: () => [clearTimeout, clearInterval][k % 2](timer()),
      clearById: () => timer() && clearTimeout(k % 2 ? +timer() : `${+timer()}`),
      clearOther: () => (k % 2 ? clearImmediate(timer()) : clearTimeout(immediate())),
      clearImmediate: () => clearImmediate(immediate()),
      close: () => (k % 2 ? timer()?.close() === timer() : timer()?.[Symbol.dispose]()),
      refresh: () => due(timer()?.refresh() === timer()),
      unref: () => timer()?.[k % 2 ? "unref" : "ref"]().hasRef(),
      look: () => [
        timer()?.hasRef(),
        timer()?._destroyed,
        timer()?._repeat,
        immediate()?.hasRef(),
        immediate()?._destroyed,
      ],
      promise: () => due(watch("setTimeout", () => promised.setTimeout(1, k, options).then(f))),
      soon: () => watch("setImmediate", () => promised.setImmediate(k, options).then(f)),
      promisified: () => due(watch("promisify", () => promisify(setTimeout)(1, k).then(f))),
      sleep: () => due(void Bun.sleep(1).then(f)),
      signal: () => due(AbortSignal.timeout(1).addEventListener("abort", e => f(e.target.reason))),
      abort: () => controller.abort(),
      reject: (p = Promise.reject(k)) => void [queueMicrotask, process.nextTick, () => {}][k % 3](() => p.catch(f)),
    };
    const key = pick(...Object.keys(actions));
    return () => call(key, () => actions[key](), k);
  }
  const first = Array.from(steps(5), () => action(2));
  // Where in the loop it starts decides the order.
  await turn();
  for (const act of first) act();
  while (isBusy) ((isBusy = false), await turn(), await turn(), await turn());
  isOver = true;
  for (const t of timers) clearTimeout(t);
});
