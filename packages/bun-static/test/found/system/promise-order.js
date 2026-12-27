// The engine's reactions to a static promise run in their turn, whatever else is queued when it settles.
import { runInThisContext } from "node:vm";

const other = runInThisContext(`({
  then: (p, log, n) => void p.then(() => log(n), () => log(n)),
  await: (p, log, n) => void (async () => { try { await p; } catch {} log(n); await 0; log(n + "+"); })(),
  race: (a, b, log, n) => void Promise.race([a, b]).then(x => log(n + "=" + x), x => log(n + "!" + x)),
  job: (log, n) => queueMicrotask(() => log(n)),
  around: (f, log, n) => { queueMicrotask(() => log(n + "<")); f(); queueMicrotask(() => log(n + ">")); },
  result: (f, log, n) => void f().then(() => log(n), () => log(n)),
})`);
process.on("unhandledRejection", () => {});
let state;
const below = n => ((state = (Math.imul(state, 1103515245) + 12345) >>> 0) >>> 12) % n;
async function play(seed) {
  state = seed * 7919;
  const out = [];
  const log = x => void out.push(x);
  const all = [0, 1, 2, 3].map(() => Promise.withResolvers());
  let ids = 0;
  function make(depth) {
    const steps = Array.from({ length: depth ? below(3) : 8 }, () => {
      const [k, one, id] = [below(depth > 2 ? 6 : 12), all[below(4)], ids++];
      const inner = k > 5 ? make(depth + 1) : () => {};
      const f = () => (log("s" + id), inner());
      switch (k) {
        case 0:
          return () => other.then(one.promise, log, "t" + id);
        case 1:
          return () => other.await(one.promise, log, "a" + id);
        case 2:
          return () => other.race(one.promise, all[id % 4].promise, log, "m" + id);
        case 3:
          return () => one.resolve(id);
        case 4:
          return () => one.reject(id);
        case 5:
          return () => other.job(log, "j" + id);
        case 6:
          return () => one.promise.then(f, f);
        case 7:
          return () => queueMicrotask(f);
        case 8:
          return () => other.around(f, log, "r" + id);
        case 9:
          return () =>
            other.result(
              async () => {
                await one.promise;
                f();
              },
              log,
              "e" + id,
            );
        case 10:
          return () => other.result(() => one.promise.then(f), log, "c" + id);
        default:
          return () => process.nextTick(f);
      }
    });
    return () => steps.forEach(step => step());
  }
  make(0)();
  await new Promise(resolve => setImmediate(resolve));
  for (const one of all) one.resolve(0);
  await new Promise(resolve => setImmediate(resolve));
  console.log(seed, out.join());
}
/** The engine does not get the value any sooner. */
async function values() {
  const follow = runInThisContext("(promise, key) => promise.then(value => value[key])");
  const [first, second] = [Promise.withResolvers(), Promise.withResolvers()];
  const results = [follow(first.promise, "href"), follow(second.promise, "aborted")];
  const [url, controller] = [new URL("http://a/"), new AbortController()];
  (first.resolve(url), second.resolve(controller.signal), other.job(String, controller.signal));
  (url.searchParams.set("b", "c"), controller.abort());
  console.log(await Promise.all(results));
}
/** The value of each promise has the next one in it, and that of the last has the first. */
async function rings() {
  const follow = runInThisContext("promise => promise.then(() => 1, () => 2)");
  const ways = [(one, detail) => one.reject(detail), (one, detail) => one.resolve(new CustomEvent("a", { detail }))];
  for (const length of [1, 2, 20000])
    for (const settle of ways)
      for (const isEarly of [false, true]) {
        const all = Array.from({ length }, () => Promise.withResolvers());
        const results = all.map(one => follow(one.promise));
        all.forEach((one, n) => settle(one, all[(n + 1) % length].promise));
        if (isEarly) results.push(follow(all[0].promise));
        console.log((await Promise.all(results)).reduce((a, b) => a + b));
      }
}
/** A rejection is reported at most once, and only without a handler, however often the engine loses its copy. */
async function collected() {
  const [handle, see] = runInThisContext("[promise => void promise.catch(() => {}), promise => {}]");
  const turn = () => new Promise(resolve => setImmediate(resolve));
  const reported = [];
  process.on("unhandledRejection", reason => reported.push(reason));
  const all = Object.entries({ handle, see, hide() {} }).flatMap(([name, give]) =>
    ["pending", "rejected", "both"].map(when => {
      const { promise, reject } = Promise.withResolvers();
      if (when !== "rejected") give(promise);
      reject(`${name} ${when}`);
      if (when !== "pending") give(promise);
      return promise;
    }),
  );
  for (let round = 0; round < 3; round++) {
    for (let n = 0; n < 4; n++) (await turn(), Bun.gc(true));
    console.log(reported.splice(0).sort());
    for (const promise of all) see(promise);
  }
}
if (process.argv[2] === "values") await values();
else if (process.argv[2] === "collected") await collected();
else if (process.argv[2] === "rings") await rings();
else if (process.argv[2]) for (let seed = 1; seed <= +process.argv[2]; seed++) await play(seed);
else console.log("1000,values,rings,collected");
