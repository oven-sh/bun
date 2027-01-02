// Chains of iterator helpers and generators, over sources that tell what is done with them.
import { below, choose, mayFail, note, runCases, spyOn } from "./common.mjs";

const list = () => Array.from({ length: below(6) }, () => below(10));
function* counter() {
  try {
    for (let [n, m] = [2 ** 31 - 3, below(9) | 0]; n < 2 ** 31 + 2; n++, m = (m - 7) | 0)
      note("sent", yield mayFail(n + m));
  } finally {
    if (!below(5)) yield "late";
    note("counter ends");
  }
}
function* delegating(to) {
  note("result", yield* to);
}
function watched() {
  let left = below(6);
  return {
    __proto__: Iterator.prototype,
    next: () => ({
      done: mayFail(note("done", !left--)),
      get value() {
        return mayFail(note("value", left));
      },
    }),
    return: () => mayFail(note("closed", {})),
  };
}
let outermost;
const callback = result =>
  function (...args) {
    note(`called ${this}`, args);
    if (!below(40)) outermost[below(2) ? "next" : "return"]();
    if (!below(40) && !process.env.SEALED) spyOn(Object.getPrototypeOf([].values()), "return");
    return mayFail(result(args[0]));
  };
const test = () => callback(() => below(3));
const steps = () =>
  choose([
    () => list().values(),
    () => choose([() => [1, , 3].values(), () => list().entries(), () => new Set(list()).values()]),
    counter,
    watched,
    () => delegating(below(3) ? steps() : list()),
    () => steps().map(callback(x => x + 1)),
    () => steps().filter(test()),
    () => steps().flatMap(callback(() => choose([list, list, watched, counter, () => (below(4) ? [] : "text")]))),
    () => steps().take(below(5) ? below(4) : Infinity),
    () => steps().drop(below(9) ? below(3) : Infinity),
    () => Object.assign(steps(), { more: 1 }),
  ]);
await runCases(3000, () => {
  const all = (outermost = steps());
  const result = choose([
    () => all.toArray(),
    () => [...all],
    () => all[["some", "every", "find", "forEach", "reduce"][below(5)]](test()),
    () => list().map(n => all[["next", "next", "next", "return", "throw"][below(5)]]?.(n)),
    () => {
      for (const x of all) if (!below(4)) return mayFail(x);
    },
  ]);
  note("gives", [result, all.next()]);
});
