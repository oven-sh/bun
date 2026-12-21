// Promises and async iteration, alone or next to other jobs, while the built-ins may change.
import { AsyncLocalStorage } from "node:async_hooks";
import { below, change, choose, mayFail, note, runCases, spyOn } from "./common.mjs";

const storage = new AsyncLocalStorage();
const see = (what, x) => (disturb(), note(what + (storage.getStore() ?? ""), x));
process.on("unhandledRejection", reason => note("unhandled", reason));
let [mayChange, hasChanged, count] = [false, false, 0];
function disturb() {
  if (!below(12)) tick(below(5));
  if (!mayChange || below(6)) return;
  [mayChange, hasChanged] = [false, true];
  choose([
    () => spyOn(Promise.prototype, "then"),
    () => spyOn(Promise, "resolve"),
    () => change(Promise.prototype, "constructor", { value: Object }),
    () => change(Promise.prototype, "constructor"),
    () => change(Promise.prototype, "unrelated", { value: 1 }),
    () => spyOn(Object.getPrototypeOf(sync.prototype), "next"),
    () => spyOn(Object.getPrototypeOf(sync.prototype), "return"),
  ]);
}
const tick = left => queueMicrotask(() => (note("tick", left), left && tick(left - 1)));
async function later(turns, fails) {
  while (turns--) await 0;
  if (fails) throw below(2) ? "late" : new RangeError();
  return "slow";
}
const item = () =>
  below(2)
    ? below(10)
    : choose([
        () => undefined,
        () => ({ a: 1 }),
        () => Promise.resolve("kept"),
        () => later(below(4), !below(4)),
        () => (below(3) ? "text" : Promise.reject("broken")),
        () => (below(3) ? [1] : { then: resolve => resolve(note("thenable", 1)) }),
        () => Object.assign(later(1), { more: 1 }),
      ]);
const items = () => Array.from({ length: below(5) }, item);
function* sync() {
  try {
    for (let n = below(5); n--;) see("sent", yield mayFail(item()));
    return item();
  } finally {
    note("sync ends");
  }
}
const iterable = () =>
  choose([
    items,
    items,
    sync,
    () => [1, , 2],
    () => new Set(items()),
    () => new Map(items().entries()).values(),
    () => "ab",
  ]);
async function* numbers() {
  try {
    for (let n = 0; n < 4; n++) yield mayFail(item());
  } finally {
    see("numbers end");
  }
}
async function* mapped(from) {
  for await (const x of from) see("got", yield see("maps", x));
}
async function* joined(from) {
  see("joined", yield* from);
}
const source = () =>
  choose([
    iterable,
    iterable,
    numbers,
    () => Object.assign(numbers(), { stream: 1 }),
    () => Object.freeze(numbers()),
    () => mapped(source()),
    () => joined(source()),
  ]);
const watch = promise =>
  void promise.then(
    x => void see("kept", x),
    x => void see("broken", x),
  );
async function loop() {
  const from = source();
  if (below(2)) await 0;
  for await (const x of from) {
    see("item", mayFail(x));
    if (from[Symbol.asyncIterator] && !below(6)) watch(from[["next", "next", "return", "throw"][below(4)]]("extra"));
    if (!below(8)) break;
  }
}
const promise = () =>
  choose([
    loop,
    loop,
    () => Promise[["all", "allSettled", "any", "race"][below(4)]](iterable()),
    () => later(below(3), below(2)),
    // In Bun, this takes more jobs for good once a built-in has changed.
    () => (hasChanged ? promise() : promise().finally(() => mayFail(see("finally", item())))),
    () => promise().catch(x => see("caught", x)),
    () => storage.run(below(10), promise),
    async () => promise(),
    () => {
      const { promise, resolve, reject } = Promise.withResolvers();
      for (let n = below(3); n--;) queueMicrotask(() => (below(2) ? resolve(item()) : reject("refused")));
      for (let n = below(4); n--;) watch(promise);
      return promise;
    },
  ]);
await runCases(1500, () => {
  mayChange = !process.env.SEALED && ++count > 1000 && !below(2);
  disturb();
  watch(promise());
});
