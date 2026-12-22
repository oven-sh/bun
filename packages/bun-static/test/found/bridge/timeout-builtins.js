// A time limit stops the loop of a built-in, even if nothing that it calls looks at the limit.
import { createContext, runInContext } from "node:vm";

const context = createContext({});
const step = { value: ["a", "b"] };
const same = () => step;
const endless = next => ({ __proto__: Iterator.prototype, next, ...step });
const vast = () => ({ length: 2 ** 53 });

const loops = [
  () => new Set([].values.call(vast())),
  () => [].indexOf.call(vast(), 1),
  () => [].includes.call(vast(), 1),
  () => [].forEach.call(vast(), x => x),
  () => [].findLast.call(vast(), Boolean),
  () => [].reverse.call(vast()),
  () => [].shift.call(vast()),
  () => [].fill.call(vast()),
  () => String.raw({ raw: vast() }),
  () => "a".match(Object.assign(/a/g, { exec: Array })),
];
for (const next of [same, Object.prototype.valueOf])
  loops.push(
    () => [...endless(next)],
    () => Array.from(endless(next), Boolean),
    () => new Map(endless(next)),
    () => Object.fromEntries(endless(next)),
    () => endless(next).forEach(x => x),
    () => endless(next).drop(Infinity).next(),
    () => endless(next).filter(Number.isNaN).next(),
    () => Promise.race(endless(next)),
    () => new URLSearchParams(endless(next)),
    () => new Headers(endless(next)),
  );
for (context.loop of loops)
  try {
    runInContext("loop()", context, { timeout: 20 });
  } catch (error) {
    // The next long loop runs to its end.
    console.log(error.code, [].indexOf.call({ length: 2e5 }, 1));
  }

// It does not stop one halfway through an array.
const list = Array.from({ length: 5e5 }, (_, n) => n);
list.constructor = Array;
for (const change of [() => list.reverse(), () => list.shift(), () => list.splice(0, 1)]) {
  context.loop = () => {
    for (let n = 0; n < 1e5; n++) change();
    for (;;);
  };
  try {
    runInContext("loop()", context, { timeout: 5 });
  } catch (error) {
    const isWhole = list.every((x, n) => !n || x - list[n - 1] === list[1] - list[0]);
    console.log(error.code, isWhole);
  }
}
