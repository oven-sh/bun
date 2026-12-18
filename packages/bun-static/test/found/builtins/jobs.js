import { one } from "./support.js";

async function count(name, promise) {
  let jobs = 0,
    isSettled = false;
  const note = () => (isSettled = true);
  for (promise.then(note, note); !isSettled; jobs++) await one;
  console.log(name, jobs);
}
class Later extends Promise {}
await count(
  "finally with a subclass",
  Promise.resolve().finally(() => Later.resolve(one)),
);
const steps = (async function* () {
  yield* { [Symbol.asyncIterator]: () => ({ next: () => ({ value: one }) }) };
})();
await steps.next();
await count("a delegate without throw", steps.throw(one));
