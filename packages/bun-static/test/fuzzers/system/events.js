// Emitters, targets and signals, whose listeners change them.

import { EventEmitter, addAbortListener, errorMonitor, getEventListeners, on, once } from "node:events";
import {
  call,
  chance,
  cut,
  int,
  isWild,
  junk,
  log,
  main,
  odd,
  one,
  pick,
  rarely,
  some,
  steps,
  times,
  turn,
  watch,
} from "./kit.js";

const KEY = Symbol("key");
function emitters() {
  const e = pick(
    () => new EventEmitter(),
    () => new (class Heir extends EventEmitter {})(),
    () => Object.create(EventEmitter.prototype),
    () => new EventEmitter({ captureRejections: true }),
  )();
  const name = () =>
    rarely(
      pick("a", "a", "b", "error"),
      "newListener",
      "removeListener",
      "removeListener",
      KEY,
      errorMonitor,
      "__proto__",
      "toString",
      1,
      "",
    );
  let budget = 30;
  const listeners = times(4, id => {
    const manner = int(8);
    return function (...args) {
      log(
        "heard",
        id,
        this === e,
        args.map(x => (typeof x === "function" ? idOf(x) : x)),
      );
      if (budget-- < 0) return;
      if (manner < 3) act();
      if (manner === 3) throw new Error("listener");
      if (manner === 4) return Promise.reject("late");
    };
  });
  const idOf = f => `${listeners.indexOf(f)}/${listeners.indexOf(f.listener)}`;
  const listener = id => junk(listeners[id]);
  const controller = new AbortController();
  const act = () =>
    one({
      add: (key = pick("on", "addListener", "once", "prependListener", "prependOnceListener")) =>
        call(key, (n, id) => e[key](n, listener(id)) === e, name(), int(4)),
      on: () => call("on", (n, id) => e.on(n, listener(id)) === e, name(), int(4)),
      once: () => call("once", (n, id) => e.once(n, listener(id)) === e, name(), int(4)),
      off: () => call("off", (n, id) => e.off(n, listener(id)) === e, name(), int(4)),
      emit: () => call("emit", (...a) => e.emit(...a), name(), ...times(int(7), k => k)),
      fail: () => call("emit", (n, x) => e.emit(n, x), name(), new Error("given")),
      clear: () =>
        chance(0.4) && call("removeAllListeners", (...a) => e.removeAllListeners(...a) === e, ...cut(0, name())),
      look: () =>
        call(
          "state",
          (n, id) => [
            e.listeners(n).map(idOf),
            e.rawListeners(n).map(idOf),
            e.listenerCount(n),
            e.listenerCount(n, listeners[id]),
            e.eventNames(),
            e._eventsCount,
            getEventListeners(e, n).length,
          ],
          name(),
          int(4),
        ),
      raw: () => call("raw", n => void e.rawListeners(n)[0]?.call(e, "raw"), name()),
      limit: () => call("limit", n => e.setMaxListeners(n).getMaxListeners(), junk(pick(0, 50, Infinity))),
      promise: (n = name()) =>
        chance(0.5) &&
        (log(">events.once", n), watch("events.once", () => once(e, n, ...cut(0, { signal: controller.signal })))),
      iterate: (n = name(), count = int(3)) =>
        chance(0.3) &&
        (log(">events.on", n),
        watch("events.on", async () => {
          for await (const x of on(e, n, some({ signal: controller.signal, close: ["b"] })))
            if ((log("item", x), !count--)) break;
        })),
      abort: () => chance(0.2) && call("abort", () => controller.abort("stop")),
    });
  return act;
}
/** One target and one type, so that listeners get in each other's way. */
function crowded() {
  const [controller, other] = times(2, () => new AbortController());
  const target = pick(new EventTarget(), controller.signal);
  let budget = 20;
  const listeners = times(
    4,
    id => event => (
      log("crowded", id),
      chance(0.1) && event[pick("stopPropagation", "stopImmediatePropagation")](),
      budget-- > 0 && act()
    ),
  );
  const change = name =>
    call(
      name,
      (id, options) => target[name]("abort", listeners[id], options),
      int(4),
      some({ once: true, capture: true, signal: other.signal }, 0.2),
    );
  const act = () =>
    one({
      add: () => times(2, () => change("addEventListener")),
      remove: () => change("removeEventListener"),
      dispatch: () =>
        call(
          "dispatch",
          n => (n < 2 ? [controller, other][n].abort() : target.dispatchEvent(new Event("abort"))),
          int(7),
        ),
    });
  return act;
}
function targets() {
  const controllers = times(3, () => new AbortController());
  const signals = controllers.map(c => c.signal);
  const all = [new EventTarget(), new (class Heir extends EventTarget {})(), ...signals];
  const events = [];
  const stateOf = e => [
    e.type,
    e.eventPhase,
    all.indexOf(e.target),
    all.indexOf(e.currentTarget),
    e.defaultPrevented,
    e.cancelBubble,
    e.returnValue,
    e.isTrusted,
    e.bubbles,
    e.cancelable,
    e.composed,
    e.composedPath().length,
    e.detail,
  ];
  let budget = 30;
  const listeners = times(5, id => {
    const manner = int(10);
    function handleEvent(event) {
      log(
        "heard",
        id,
        manner,
        all.indexOf(this),
        event && stateOf(event),
        signals.map(s => +s.aborted),
      );
      if (event) events.push(event);
      if (budget-- < 0) return;
      if (manner < 3) act();
      if (manner === 3) event?.preventDefault();
      if (manner === 4) event?.stopImmediatePropagation();
      if (manner === 5) event?.stopPropagation();
      if (manner === 6) throw new Error("listener");
      if (manner === 7) return false;
    }
    return id === 4 ? { handleEvent } : handleEvent;
  });
  const [which, type] = [() => int(all.length), () => junk(rarely("abort", "a"))];
  const options = () =>
    pick(undefined, chance(0.5), some({ once: true, capture: true, passive: true, signal: pick(...signals) }));
  const add = () =>
    call(
      "add",
      (k, n, id, o) => all[k].addEventListener(n, junk(listeners[id]), o),
      which(),
      type(),
      int(5),
      options(),
    );
  const adopt = s => (signals.push(s), all.push(s));
  const act = () =>
    one({
      add,
      again: add,
      more: add,
      remove: () =>
        call(
          "remove",
          (k, n, id, o) => all[k].removeEventListener(n, listeners[id], o),
          which(),
          type(),
          int(5),
          options(),
        ),
      dispatch: () =>
        call(
          "dispatch",
          (k, n, o) => all[k].dispatchEvent(o?.detail ? new CustomEvent(n, o) : new Event(n, o)),
          which(),
          type(),
          junk(some({ cancelable: true, bubbles: true, composed: true, detail: 5 })),
        ),
      repeat: () => events.length && isWild && call("repeat", k => all[k].dispatchEvent(pick(...events)), which()),
      past: () => events.length && log("past", stateOf(pick(...events))),
      abort: () =>
        call(
          "abort",
          (k, ...a) => controllers[k].abort(...a),
          int(3),
          ...cut(0, pick("why", null, undefined, new Error("why"))),
        ),
      any: () =>
        call(
          "any",
          list =>
            adopt(
              AbortSignal.any(
                odd(
                  list.map(k => junk(signals[k])),
                  new Set(signals),
                ),
              ),
            ),
          times(int(4), () => int(signals.length)),
        ),
      aborted: () => chance(0.2) && call("aborted", (...a) => adopt(AbortSignal.abort(...a)), ...cut(0, 3)),
      handler: () =>
        call(
          "onabort",
          (k, id) => ((signals[k].onabort = junk(listeners[id] ?? null)), signals[k].onabort),
          int(signals.length),
          int(6),
        ),
      look: () =>
        call(
          "state",
          k => [
            signals[k].aborted,
            signals[k].reason,
            getEventListeners(signals[k], "abort").map(f => listeners.indexOf(f)),
            signals[k].throwIfAborted(),
          ],
          int(signals.length),
        ),
      helper: () =>
        call(
          "addAbortListener",
          (k, id, drops) => {
            const d = addAbortListener(signals[k], listeners[id]);
            if (drops) d[Symbol.dispose]();
          },
          int(signals.length),
          int(4),
          chance(0.3),
        ),
      promise: (k = which()) =>
        chance(0.3) &&
        (log(">events.once", k), watch("events.once", () => once(all[k], "abort", some({ signal: pick(...signals) })))),
    });
  return act;
}
main(async () => {
  const act = pick(emitters, targets, crowded)();
  for (const _ of steps(18)) if ((act(), chance(0.15))) await turn();
});
