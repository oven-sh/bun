// As jobs.js, for calls that are awaited or iterated at once, and for the ways in which a program can get hold of what they return.
import { AsyncLocalStorage } from "node:async_hooks";
import { checkpoint, log } from "./common.js";

const storage = new AsyncLocalStorage();
let [state, steps, fuel, leaked] = [0, [], 0, []];
const below = n => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 10) % n;
const shown = x => (x instanceof Error ? x.name : JSON.stringify(x));
const note = (what, x) => (steps.push(`${what} ${shown(x)} ${storage.getStore() ?? ""}`), x);
const watch = promise =>
  void promise.then(
    x => void note("kept", x),
    x => void note("broken", x),
  );
const young = () => ({ list: [`text ${fuel}`] });
function outcome() {
  switch (fuel-- < 0 ? 0 : below(14)) {
    case 1:
      throw young();
    case 2:
      return work();
    case 3:
      return Promise.reject(fuel);
    case 4:
      return { then: resolve => resolve(note("thenable", young())) };
    case 5:
      return new Promise(resolve => process.nextTick(resolve, young()));
    case 6:
      return new Promise((resolve, reject) => (below(2) ? (resolve(work()), reject(1)) : (reject(2), resolve(3))));
    case 7:
      return (watch(work()), fuel);
    case 8:
      return (queueMicrotask(() => note("job")), undefined);
    default:
      return young();
  }
}
const atOnce = async () => outcome();
async function withDefaults(a = watch(atOnce()), ...rest) {
  return below(2) ? rest : await work();
}
const passesOn = () => work();
const passesSome = () => (below(2) ? passesOn() : outcome());
const keeps = (promise = work()) => (watch(promise), promise);
const holder = {
  work,
  passesOn,
  keeps,
  bound: work.bind(),
  proxy: new Proxy(work, {}),
  async method() {
    return this.work();
  },
};
const names = [...Object.keys(holder), "missing"];
async function borrows(o, f) {
  await atOnce();
  o.seen = [young(), await f?.(o)];
  if (!below(4)) await borrows({ outer: o });
  return note("borrowed", o.seen.length);
}
async function work() {
  let mine = young();
  if (fuel-- > 0 && !below(3)) note("first", await work());
  for (let n = below(4); n-- && fuel-- > 0; note("mine", mine)) {
    try {
      switch (below(20)) {
        case 0:
          mine = await work();
          break;
        case 1:
          mine = await atOnce();
          break;
        case 2:
          mine = await withDefaults(undefined, 1, 2, 3, young(), 5);
          break;
        case 3:
          mine = await holder[names[below(names.length)]]();
          break;
        case 4:
          mine = await holder.method();
          break;
        case 5:
          mine = await storage.run(fuel, work);
          break;
        case 6:
          mine = await (below(2) ? work() : holder?.work());
          break;
        case 7:
          for await (const x of stream()) if ((note("item", x), !below(6))) break;
          break;
        case 8: {
          // Bun queues the job of a loop earlier than specified if the generator asks itself for a step.
          const loops = below(2);
          const g = stream(!loops && (() => g));
          for (let k = below(5); k--;) note("step", await g.next(young()));
          if (loops) for await (const x of g) note("rest", x);
          break;
        }
        case 9:
          for (const x of count()) if ((note("count", x), below(2) && (await atOnce()), !below(5))) break;
          break;
        case 10:
          for (const x of odd())
            if ((note("odd", x), !below(3))) break;
            else if (!below(5)) throw x;
          break;
        case 11: {
          const g = leaked.pop() ?? count();
          if (!below(3)) for (const x of g) note("late", x);
          for (let k = 5; k--;) note("by hand", g[["next", "next", "next", "next", "return", "throw"][below(6)]](k));
          break;
        }
        case 12:
          mine = await passesOn();
          break;
        case 13:
          mine = await passesSome();
          break;
        case 14:
          mine = await keeps();
          break;
        case 15:
          mine = await Promise.all([work(), atOnce()]);
          break;
        case 16:
          mine = await work()
            .then(outcome)
            .catch(x => note("caught", x));
          break;
        case 17:
          (void work(), atOnce().then(x => void note("unused", x)));
          break;
        case 18:
          await borrows({ n }, async o => (await null, o.n + n));
          break;
        default:
          // With this, about one case in 2,000 has a loop that goes on in another context than in Bun.
          if (process.env.ENTERS) storage.enterWith(-fuel);
      }
    } catch (error) {
      if ((note("error", error), !below(3))) throw error;
    }
  }
  return outcome();
}
async function* stream(self) {
  try {
    for (let n = below(4); n-- && fuel-- > 0;) {
      const kind = below(6);
      if (kind === 0) note("result", yield* stream());
      else if (kind === 1) yield await work();
      else if (kind === 2 && self) watch(self().next("from inside"));
      else if (kind === 3 && !below(3)) throw young();
      else note("sent", yield young());
    }
    if (below(2)) return outcome();
  } finally {
    if (!below(6)) yield await atOnce();
  }
}
function* count() {
  let mine = young();
  try {
    for (let n = below(4); n-- && fuel-- > 0; note("held", mine)) {
      const kind = below(8);
      if (kind === 0) mine = yield* count();
      else if (kind === 1) mine = yield* odd();
      else if (kind === 2) for (const x of count()) yield x;
      else if (kind === 3 && !below(3)) throw young();
      else mine = [yield mine, young()];
    }
    return mine;
  } finally {
    if (!below(6)) yield "closing";
  }
}
const KEYS = ["next", "return", "throw", Symbol.iterator];
/** Its generators show themselves, from any moment on. */
function meddle(key = KEYS[below(4)]) {
  odd.prototype[key] = function (x) {
    if ((leaked.push(this), below(2))) delete odd.prototype[key];
    return key === "return" && below(2) ? {} : count.prototype[key].call(this, x);
  };
}
function* odd(_ = below(3) || meddle()) {
  yield 1;
  if (!below(3)) meddle();
  yield young();
  return yield 3;
}

process.on("unhandledRejection", x => steps.push(`unhandled ${shown(x)}`));
process.on("rejectionHandled", () => {});
const turn = () => new Promise(setImmediate);
await new Promise(process.nextTick);
await turn();
const [first, total] = (process.env.SEEDS ?? "0 300").split(" ").map(Number);
for (let seed = first; seed < first + total; seed++) {
  [state, steps, fuel, leaked] = [Math.imul(seed, 2654435761), [], 60, []];
  for (const key of KEYS) delete odd.prototype[key];
  if (seed === first + 100) queueMicrotask(() => queueMicrotask(checkpoint));
  storage.enterWith(0);
  for (let n = 1 + below(3); n--;) watch(work());
  await turn();
  log(seed, process.env.STEPS ? steps : Bun.hash.crc32(steps.join()));
}
