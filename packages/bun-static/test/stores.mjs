// Enters stores of the program and of the engine's code at random, in tasks that overlap, and prints what each step sees.
// The arguments are the first seed and the number of seeds.
import { AsyncLocalStorage } from "node:async_hooks";
import { stat } from "node:fs";
import { inspect } from "node:util";
import { runInThisContext } from "node:vm";

const newStorage = runInThisContext(`() => new (process.getBuiltinModule("node:async_hooks").AsyncLocalStorage)()`);
const storages = [new AsyncLocalStorage(), newStorage(), newStorage()];
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("a") });
const snapshot = runInThisContext("storage => () => storage.constructor.snapshot()")(storages[1]);
const inOtherTask = f => storages[0].run("other", () => storages[1].run("other", f));
runInThisContext("process.getBuiltinModule = () => console.log('replaced')");
let seed, gate;
const pick = list => list[((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % list.length];

const later = begin => next => new Promise(resolve => begin(() => resolve(next())));
const after = begin => async next => (await begin(), next());
/** The engine's object takes the next step while the program uses it. */
const during = (use, key) => next => {
  let result;
  use(runInThisContext("(key, f) => ({ [key]: () => f() })")(key, () => ((result = next()), "")));
  return result;
};
const WAITS = {
  noContext: AsyncLocalStorage.snapshot(),
  otherContext: next => WAITS.noContext(inOtherTask, AsyncLocalStorage.snapshot)(next),
  engineNoContext: snapshot(),
  engineOtherContext: next => WAITS.noContext(inOtherTask, snapshot)(next),
  engineInspect: during(inspect, inspect.custom),
  engineInstanceOf: during(o => [] instanceof o, Symbol.hasInstance),
  await: after(() => 0),
  gate: after(() => gate),
  then: next => gate.then(next),
  fetch: after(async () => (await fetch(server.url)).text()),
  tick: later(process.nextTick),
  job: later(queueMicrotask),
  immediate: later(setImmediate),
  timeout: later(setTimeout),
  stat: later(f => stat("/", f)),
  enginePromise: after(runInThisContext("async () => void (await 0)")),
  engineCall: runInThisContext("next => next()"),
  engineNew: next =>
    runInThisContext("C => new C().result")(
      class {
        result = next();
      },
    ),
  engineRead: next =>
    runInThisContext("o => o.result")({
      get result() {
        return next();
      },
    }),
  engineGetter: next => runInThisContext("next => ({ get result() { return next(); } })")(next).result,
  engineStep(next) {
    for (const result of runInThisContext("(function* (next) { yield next(); })")(next)) return result;
  },
  engineAwait: runInThisContext("async next => (await 0, next())"),
  engineTimeout: later(runInThisContext("f => void setTimeout(() => f())")),
};
/** Returns a function that takes this many steps. */
function plan(steps, task, seen) {
  if (!steps) return () => {};
  const [kind, n, wait] = [
    pick(["run", "enter", "around", pick(["exit", "disable"]), "wait", "wait", "wait"]),
    pick([0, 1, 2]),
    pick(Object.keys(WAITS)),
  ];
  const rest = plan(steps - 1, task, seen);
  const note = name => seen.push(`${name}=${storages.map(storage => storage.getStore())}`);
  const next = () => (note(kind === "wait" ? wait : kind + n), rest());
  if (kind === "wait") return () => WAITS[wait](next);
  if (kind === "around") {
    const run = runInThisContext(`(storage, store, C) => storage.run(store, () => ${pick(["C", "new C()"])}.result)`);
    class Target {
      result = next();
      static get result() {
        return next();
      }
    }
    return () => run(storages[n], task + steps, Target);
  }
  if (kind === "exit") return () => storages[n].exit(next);
  if (kind === "disable") return () => (storages[n].disable(), next());
  if (kind === "enter") return () => (storages[n].enterWith(task + steps), next());
  return () => [storages[n].run(task + steps, next), note("left")][0];
}

const [first, count] = process.argv.slice(2).map(Number);
for (let n = first; n < first + count; n++) {
  [seed, gate] = [Math.imul(n, 2654435761), new Promise(setImmediate)];
  const tasks = ["a", "b", "c"].map(async task => {
    const seen = [];
    return (await WAITS.job(plan(6, task, seen)), seen);
  });
  for (const seen of await Promise.all(tasks)) console.log(n, ...seen);
}
server.stop(true);
