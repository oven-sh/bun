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

function Fixed() {
  Object.defineProperty(this, one, { value: 0 });
}
for (const items of [Array(5).keys(), { length: 5 }]) {
  let taken = 0;
  await Array.fromAsync.call(Fixed, items, () => taken++).catch(error => console.log("fromAsync", error.name, taken));
}
