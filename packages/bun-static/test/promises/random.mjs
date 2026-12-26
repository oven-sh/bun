// Does random things to promises, and prints what happens in which order. Takes the first seed and their number.
// A line that ends in the name of a feature is only there if the test asks for that, since merely mentioning it changes a promise.
import { AsyncLocalStorage } from "node:async_hooks"; // contexts
import { inspect, types } from "node:util"; // looks

let [state, events, budget] = [0, [], 0];
let [promises, resolvers, generators] = [[], [], []];
const below = n => ((state = (Math.imul(state, 1103515245) + 12345) | 0) >>> 8) % n;
const pick = list => list[list.length - 1 - below(below(3) ? Math.min(list.length, 3) : list.length)];
const ignore = () => {};

const storage = new AsyncLocalStorage(); // contexts
function show(x, depth = 0) {
  if (typeof x !== "object" || x === null) return typeof x === "function" ? "f" : String(x);
  if (depth > 2) return "*";
  if (Array.isArray(x)) return "[" + x.map(item => show(item, depth + 1)).join() + "]";
  if (x instanceof Promise) return "promise" + promises.indexOf(x);
  if (x instanceof AggregateError) return "errors" + show(x.errors, depth + 1);
  if (x instanceof Error) return x.name;
  return "{" + [x.status, x.done, show(x.value, depth + 1), show(x.reason, depth + 1)].join() + "}";
}
function log(name, x) {
  events.push(name + ":" + show(x));
  events.push("@" + storage.getStore()); // contexts
}
const unhandled = []; // unhandled
process.on("unhandledRejection", (reason, promise) => unhandled.push(show([promise, reason]))); // unhandled

class Derived extends Promise {} // changes
const { then } = Promise.prototype; // changes
const { resolve: promiseOf } = Promise; // patches
const told = f => typeof f + f?.name + f?.length; // changes
// prettier-ignore
function loudThen(a, b) { return log("then", told(a) + told(b)), then.call(this, a, b); } // changes
// prettier-ignore
function eagerThen(a, b) { return typeof a === "function" && (a(1), a(2)), then.call(this, a, b); } // changes
// prettier-ignore
function loudResolve(x) { return log("resolve", x), promiseOf.call(this, x); } // patches
[Promise.prototype.then, Promise.resolve] = [loudThen, loudResolve]; // patches

function thenable() {
  const [kind, name] = [below(4), "thenable" + budget];
  return {
    then(resolve, reject) {
      log(name);
      if (kind === 0) (resolve(plain()), reject(plain()));
      else if (kind === 1) throw plain();
      else resolvers.push(resolve, reject);
    },
  };
}
function plain() {
  const n = below(8);
  return n < 3 ? below(100) : n < 4 ? below(100) + 0.5 : n < 5 ? "text" + below(100) : n < 7 ? [below(9)] : undefined;
}
function value() {
  const n = below(8);
  return n < 3 ? pick(promises) : n < 4 ? thenable() : plain();
}
function work(name, x) {
  log(name, x);
  for (let n = below(3); n--;) step();
  if (!below(5)) throw plain();
  return value();
}
function handler() {
  const name = "h" + budget;
  return below(8) ? x => work(name, x) : [undefined, null, 1][below(3)];
}
async function waiter(name, count) {
  const own = [name];
  for (; count; count--)
    try {
      log(name, await value());
      log("stack", new Error().stack.includes("waiter")); // stacks
    } catch (error) {
      log(name + "!", error);
      if (!below(3)) throw error;
    }
  return work(own[0]);
}
async function outer(name) {
  return below(2) ? [await waiter(name, below(3))] : waiter(name, below(3));
}
async function* generate(name, count) {
  try {
    while (count--) log(name, yield value());
    if (!below(4)) yield* generate(name + "*", below(3));
  } finally {
    log(name + ".", below(2) ? await value() : 0);
  }
  return value();
}
async function consume(name, source) {
  for await (const x of source) if ((log(name, x), !below(5))) break;
}
function items() {
  const list = [];
  for (let n = below(5); n--;) list.push(below(2) ? pick(promises) : value());
  return list;
}
function* slowly(list) {
  for (const item of list) (step(), yield item);
  if (!below(4)) throw plain();
}
function someItems() {
  const n = below(6);
  return n > 1 ? items() : n ? new Set(items()) : slowly(items());
}
function keep(promise) {
  promises.push(promise);
  return; // unhandled
  promise.catch(ignore);
}
const pending = () => new Promise((resolve, reject) => void resolvers.push(resolve, reject, resolve));
const STEPS = [
  () => keep(pending()),
  () => keep(pending()),
  () => keep(Promise.resolve(value())),
  () => keep(Promise.reject(plain())),
  () => {
    const { promise, resolve, reject } = Promise.withResolvers();
    (resolvers.push(reject, resolve), keep(promise));
  },
  () => pick(resolvers)(value()),
  () => pick(resolvers)(value()),
  () => pick(resolvers)(plain()),
  () => keep(pick(promises).then(handler())),
  () => keep(pending().then(handler())),
  () => keep(pending().then(handler()).catch(handler()).finally(handler()).then(handler(), handler())),
  () => keep(pick(promises).then(handler(), handler())),
  () => keep(pick(promises).catch(handler())),
  () => keep(pick(promises).finally(handler())),
  () => keep(waiter("w" + budget, below(4))),
  () => keep(outer("o" + budget)),
  () => keep(Promise.all(someItems())),
  () => keep(Promise.all([pending(), outer("a" + budget), pending()])),
  () => keep(Promise.allSettled(someItems())),
  () => keep(Promise.any(someItems())),
  () => keep(Promise.race(someItems())),
  () => void generators.push(generate("g" + budget, below(4))),
  () => keep(pick(generators).next(plain())),
  () => keep(pick(generators).next(plain())),
  () => keep(below(2) ? pick(generators).return(value()) : pick(generators).throw(plain())),
  () => keep(consume("c" + budget, below(3) ? generate("s" + budget, below(4)) : items())),
  () => queueMicrotask(() => (log("microtask"), step())),
  () => storage.run(budget, () => (step(), step())), // contexts
  () => storage.run(budget, step), // contexts
  () => log("status", Bun.peek.status(pick(promises))), // looks
  () => log("peek", Bun.peek(pick(promises))), // looks
  () => log("is", types.isPromise(value())), // looks
  () => log("looks", /<\w+>|$/.exec(inspect(pick(promises), { depth: 0 }))[0]), // looks
  () => log("keys", Reflect.ownKeys(pick(promises))), // properties
  () => log("values", Object.values(pick(promises))), // properties
  () => void Reflect.set(pick(promises), "p" + below(12), plain()), // properties
  () => void Reflect.set(pick(promises), below(3), plain()), // properties
  () => void Reflect.deleteProperty(pick(promises), "p" + below(12)), // properties
  () => void (below(4) || Object.freeze(pick(promises))), // properties
  () => keep((p => [p.then(handler()), (p.a = plain()), (p.b = plain()), delete p.a][0])(pending())), // properties
  () => keep((p => [Promise.all([1, p]), (p.a = plain()), below(2) && keep(p)][0])(pending())), // properties
  () => keep((p => ((p.a = plain()), [p.finally(handler()), below(2) && keep(p)][0]))(pending())), // properties
  () => keep(new Derived((resolve, reject) => void resolvers.push(reject, resolve))), // changes
  () => keep(Derived[["all", "allSettled", "any", "race"][below(4)]](someItems())), // changes
  () => void Reflect.set(pick(promises), "then", below(2) ? loudThen : eagerThen), // changes
  () => void Reflect.set(pick(promises), "constructor", below(2) ? Derived : undefined), // changes
  () => void Reflect.setPrototypeOf(pick(promises), (below(2) ? Derived : Promise).prototype), // changes
  () => void (below(10) || Bun.gc(!below(2))), // collections
];
function step() {
  try {
    if (budget > 0) (budget--, STEPS[below(STEPS.length)]());
  } catch (error) {
    log("threw", error);
  }
}

const turn = () => new Promise(resolve => setImmediate(resolve));
for (let seed = +process.argv[2], end = seed + +process.argv[3]; seed < end; seed++) {
  [state, events, budget] = [Math.imul(seed, 0x9e3779b1), [], 4 + (seed % 60)];
  [promises, resolvers, generators] = [[], [], [generate("g", 2)]];
  keep(pending());
  while (budget > 0) {
    for (let n = 1 + below(12); n--;) step();
    await turn();
  }
  for (const resolve of resolvers.slice()) resolve(plain());
  await turn();
  events.push(...unhandled.splice(0).sort()); // unhandled
  console.log(seed, events.join(" ").replaceAll("\n", ""));
}
