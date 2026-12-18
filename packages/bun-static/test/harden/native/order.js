// Promises, generators and listeners, with values that only they hold. The result has the order in which things happened.

import { below, pick, times } from "./data.js";
import { collect, item, meddle } from "./world.js";

class Special extends Promise {}
export function promises() {
  const [log, all, settlers, collectsAt] = [[], [Promise.resolve(item())], [], below(150)];
  const note = (name, x) => (
    log.push([name, typeof x === "object" && x ? Object.keys(x).length : x]) === collectsAt && collect(),
    x
  );
  const value = () =>
    below(4) ? pick(all) : below(4) ? item() : (x => ({ then: (f, g) => (note("then"), f(x), g(1), f(2)) }))(item());
  const list = () =>
    pick([x => x, x => x, x => x, x => new Set(x), x => (delete x[1], x)])(times(below(pick([3, 3, 12])), value));
  async function* produce(values, inner) {
    try {
      for (const x of values) note("sent", yield x);
      if (inner) note("inner", yield* inner);
      return values[0];
    } finally {
      note("finally", await values[1]);
    }
  }
  const generator = () => produce(times(below(4), value), !below(3) && (below(2) ? generator() : [item(), item()]));
  const shared = generator();
  const MAKERS = [
    () => new (below(9) ? Promise : Special)((...both) => settlers.push(pick(both).bind(null, value()))),
    () => Promise[below(3) ? "resolve" : "reject"](item()),
    (n, x) => pick(all)[pick(["then", "catch", "finally"])](y => (note(n, y), x)),
    (n, x) => pick(all).then(undefined, below(2) && (() => x)),
    () => Promise.all(list()),
    () => Promise.race(list()),
    () => Promise[pick(["allSettled", "any"])](list()),
    async (n, x) => [note(n, await x)],
    async (n, x) => x,
    (n, x) => shared[pick(["next", "next", "next", "next", "return", "throw"])](item()),
    async n => {
      for await (const x of generator()) if ((note(n, x), log.length % 7 === 0)) return x;
    },
  ];
  times(below(pick([6, 30])), n => all.push(pick(MAKERS)(n, value())));
  const results = [];
  all.splice(0).forEach((promise, n) =>
    promise.then(
      x => (results[n & 3] = note(n, x)),
      x => void note(-n, x),
    ),
  );
  return (async () => {
    for (let n = 0; n < 400; n++) await (n % 3 || settlers.pop()?.());
    return [log, results];
  })();
}

export function listeners() {
  const [log, target, controller] = [[], new EventTarget(), new AbortController()];
  let fuel = 60;
  const callbacks = times(
    4,
    n => event => (log.push(n, event.type), below(3) || change(), below(20) || event.stopImmediatePropagation()),
  );
  function change() {
    const [n, type] = [fuel-- > 0 ? below(20) : 20, pick("ab")];
    if (n < 9)
      target.addEventListener(
        type,
        pick(callbacks),
        pick([undefined, true, { once: true }, { signal: controller.signal }]),
      );
    else if (n < 14) target.removeEventListener(type, pick(callbacks), !below(3));
    else if (n < 19) target.dispatchEvent(new Event(type));
    else if (n === 19) controller.abort();
  }
  while (fuel > 0) (change(), meddle());
  return log;
}
