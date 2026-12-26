import { below, pick, report } from "./random.js";
class Named extends Event {
  #name = "named";
  extra = 1;
  get name() {
    return this.#name;
  }
}
class Target extends EventTarget {
  count = 0;
}
// The engine takes an object over when it first sees it.
const share = o => Bun.peek(o) === o;
for (let round = 0; round < 300; round++) {
  const controller = new AbortController();
  const [target, log] = [pick(new EventTarget(), new Target(), controller.signal), []];
  const listeners = [0, 1, 2, 3].map(n => {
    const action = pick(
      "preventDefault",
      "stopPropagation",
      "stopImmediatePropagation",
      "composedPath",
      "composedPath",
      "step",
    );
    function handleEvent(e) {
      log.push(
        [
          n,
          e.type,
          e.name,
          e.extra,
          e.detail,
          e.eventPhase,
          e.target === target,
          this === target,
          e.isTrusted,
          target.count++,
        ].join(),
      );
      action === "step" ? log.length < 20 && step() : e[action]();
    }
    return n ? handleEvent : { handleEvent };
  });
  function step() {
    const [type, listener, capture] = [pick("a", "abort"), pick(...listeners), !below(4)];
    const add = () =>
      target.addEventListener(type, listener, {
        capture,
        once: !below(3),
        passive: !below(5),
        signal: pick(undefined, controller.signal),
      });
    const send = (event = new (pick(Event, CustomEvent, Named))(type, { cancelable: !below(2), detail: 1 })) => {
      if (!below(12)) share(event);
      log.push(
        target.dispatchEvent(event),
        event.defaultPrevented,
        event.currentTarget,
        event.target === target,
        event instanceof Named,
      );
    };
    const abort = () => below(3) || controller.abort(pick(undefined, "why"));
    pick(
      add,
      add,
      add,
      send,
      send,
      abort,
      () => target.removeEventListener(type, listener, capture),
      () => below(3) || log.push(share(pick(target, controller))),
    )();
  }
  for (let n = 0; n < 16; n++) step();
  report(round, () => [
    log,
    controller.signal.aborted,
    `${controller.signal.reason}`,
    controller.signal.throwIfAborted(),
  ]);
  report(round, () => log);
}
