// What has a quick way that the random cases do not reach.
import { AsyncLocalStorage } from "node:async_hooks";
import { isDeepStrictEqual } from "node:util";

await new Promise(setImmediate);
const methodsFor = Symbol => ({ [Symbol.iterator]() {}, async *[Symbol.asyncIterator]() {}, [Symbol.dispose]() {} });
for (const keys of [Symbol, { iterator: "a", asyncIterator: Symbol("b"), dispose: Symbol() }]) {
  const o = methodsFor(keys);
  for (const key of Reflect.ownKeys(o)) console.log(o[key].name, Reflect.ownKeys(o[key]).join());
}

const deep = depth => (depth ? [deep(depth - 1)][0] : new Error());
for (const limit of [1, 2, 3, 0, 2, "x", 4]) {
  Error.stackTraceLimit = limit;
  console.log(Error.stackTraceLimit, deep(8).stack?.split("\n").length);
}
Object.defineProperty(Error, "stackTraceLimit", { value: 5, writable: false });
try {
  Error.stackTraceLimit = 6;
} catch (error) {
  console.log(error.message, Error.stackTraceLimit);
}

const lists = [[], [undefined], [,], [0], [-0], [NaN], [[1]], [[2]], Object.assign([0], { a: 1 }), Object.freeze([0])];
for (const a of lists) console.log(lists.map(b => +isDeepStrictEqual(a, b)).join(""));

let chain = [1].values();
for (let n = 0; n < 500; n++) chain = chain.map(x => x + 1);
console.log(chain.toArray().join());

for (const start of [r => r(1), (_, r) => r(2), r => setImmediate(r, 3), (_, r) => setImmediate(r, 4)])
  for (const finish of [p => p, Object.freeze, p => (delete p.cancel, p), p => ((p.constructor = undefined), p)]) {
    const [log, promise] = [[], finish(Object.assign(new Promise(start), { cancel() {}, id: 1 }))];
    const note = name => value => log.push(name + value);
    promise.then(note("a"), note("b")).then(note("c"));
    Promise.resolve(promise).catch(note("d")).then(note("e"));
    Promise.allSettled([promise]).then(([{ status }]) => log.push(status));
    try {
      log.push(await promise);
    } catch (error) {
      log.push(-error);
    }
    await new Promise(setImmediate);
    console.log(log.join());
  }

const storage = new AsyncLocalStorage();
async function* entering() {
  (await 0, storage.enterWith("inside"));
  yield;
}
const own = entering();
own[Symbol.asyncIterator] = () => own;
for await (const _ of own) console.log(storage.getStore());

for (const F of [Object, queueMicrotask]) {
  try {
    if (typeof new F(() => {}) === "undefined") console.log("no object");
  } catch {}
}

function* inner() {
  yield;
  console.log(
    (0, eval)("/* bun:jsc */ new Error")
      .stack.match(/(?<=at )(inner|outer)\b/g)
      .join(),
  );
}
function* outer() {
  yield* inner();
}
Array.from(outer());
