// Random promises, async functions and generators that run side by side. Each line has the order of one case's steps, and their contexts.
// SEEDS="<first> <count>" runs other cases, and STEPS=1 prints the steps.
import { AsyncLocalStorage } from "node:async_hooks";
import { checkpoint, log } from "./common.js";

const storage = new AsyncLocalStorage();
let [state, steps, fuel, shared] = [0, [], 0, []];
const below = n => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 10) % n;
const choose = makers => makers[below(makers.length)]();
const shown = x =>
  Array.isArray(x)
    ? `[${x.map(shown)}]`
    : x instanceof Promise
      ? "promise"
      : x instanceof Error
        ? x.name
        : Object(x) === x
          ? `{${x.done} ${shown(x.value)}}`
          : `${x}`;
const note = (what, x) => (steps.push(`${what} ${shown(x)} ${storage.getStore() ?? ""}`), x);
const watch = promise =>
  promise.then(
    x => void note("kept", x),
    x => void note("broken", x),
  );
const some = () => Array.from({ length: below(4) }, anything);
class Derived extends Promise {}

const anything = () =>
  fuel-- < 0
    ? fuel
    : choose([
        () => fuel,
        () => undefined,
        () => ({ value: fuel, done: !below(2) }),
        promise,
        promise,
        promise,
        promise,
        () => shared[below(shared.length + 1)],
        () => ({ then: resolve => (steps.push("thenable"), resolve(fuel)) }),
      ]);
const promise = () =>
  fuel-- < 0
    ? Promise.resolve(fuel)
    : choose([
        () => Promise.resolve(anything()),
        () => (below(3) ? Promise.resolve(fuel) : Promise.reject(fuel)),
        () => new Promise(resolve => resolve(anything())),
        () => new Promise(resolve => queueMicrotask(() => resolve(note("job", fuel)))),
        () => new Promise(resolve => process.nextTick(() => resolve(note("tick", fuel)))),
        () => promise().then(x => (note("then", x), anything())),
        () => promise().catch(x => (note("catch", x), anything())),
        () => promise().finally(() => void note("finally")),
        () => Promise.all(some()),
        () => Promise.race([anything(), ...some()]),
        () => Derived.resolve(fuel),
        () => shared[shared.push(promise()) - 1],
        () => storage.run(fuel, promise),
        async () => anything(),
        async () => {
          for (let n = below(4); n--;) note("await", await anything());
        },
        loop,
        loop,
        loop,
        async () => {
          const g = generate();
          for (let n = 0; n < 4; n++) {
            const step = watch(g[["next", "next", "next", "next", "return", "throw"][below(6)]](fuel));
            if (below(3)) await step;
          }
        },
      ]);
async function loop() {
  const source = iterable();
  for await (const x of source) {
    if ((note("item", x), !below(8))) break;
    if (!below(4)) await anything();
    if (!below(12) && source.throw) queueMicrotask(() => watch(source.next("extra")));
  }
  note("end");
}
const iterable = () =>
  fuel-- < 0
    ? []
    : choose([
        generate,
        generate,
        generate,
        generate,
        some,
        (g = generate()) => ({
          [Symbol.asyncIterator]: () => ({
            next: (x, step = g.next(x)) => (below(2) ? watch(step) : queueMicrotask(() => watch(step)), step),
          }),
        }),
      ]);
async function* generate() {
  try {
    for (let n = below(5); n--;) {
      const kind = below(6);
      if (kind === 0) note("sent", yield anything());
      else if (kind === 1) note("result", yield* iterable());
      else if (kind === 2) for await (const x of iterable()) yield x;
      else if (kind === 3) note("inside", await anything());
      else yield { value: n, done: true };
    }
    return anything();
  } finally {
    if ((note("closing"), !below(6))) yield await fuel;
  }
}

process.on("unhandledRejection", () => {});
process.on("rejectionHandled", () => {});
const turn = () => new Promise(setImmediate);
await new Promise(process.nextTick);
await turn();
const [first, count] = (process.env.SEEDS ?? "0 300").split(" ").map(Number);
for (let seed = first; seed < first + count; seed++) {
  [state, steps, fuel, shared] = [Math.imul(seed, 2654435761), [], 40, []];
  if (seed === first + 100) queueMicrotask(() => queueMicrotask(checkpoint));
  for (let n = 1 + below(3); n--;) watch(promise());
  await turn();
  log(seed, process.env.STEPS ? steps : Bun.hash.crc32(steps.join()));
}
