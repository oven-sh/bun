import { below, pick } from "./random.js";
const log = [];
let left = 0;
/** With "engine", the engine starts in the middle of a turn. */
const startsEngine = process.argv[3] === "engine" ? 20 + below(600) : -1;
function step(name) {
  if (log.push(name) === startsEngine) new Headers();
  for (let n = 1 + below(2); n-- && left > 0; left--) {
    const next = `${left}`;
    pick(
      () => process.nextTick(step, next),
      () => queueMicrotask(() => step(next)),
      async () => step(await next),
      () => setImmediate(step, next),
      () => setImmediate(step, next) && clearImmediate(setImmediate(step, "cleared")),
    )();
  }
}
process.nextTick(() => ((left = 700), step("first")));

const fired = [];
const timers = Array.from({ length: 60 }, (_, n) => setTimeout(() => fired.push(n), 200 + 100 * below(4)));
for (const timer of timers)
  pick(
    () => clearTimeout(timer),
    () => clearTimeout(+timer),
    () => timer.unref(),
    () => timer.refresh(),
    () => {},
  )();
let [count, repeats] = [0, 0];
const interval = setInterval(() => ++count === 3 && clearInterval(interval), 5);
const again = setTimeout(() => repeats++ < 2 && again.refresh(), 150);
setTimeout(() => console.log("not held"), 1e6).unref();
setTimeout(
  () =>
    console.log(log.join(), fired.join(), count + repeats, timers.map(t => +t.hasRef()).join(), (process.exitCode = 3)),
  900,
);
