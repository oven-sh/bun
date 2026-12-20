// A listener of "unhandledRejection" runs in the context that the promise was rejected in.
import { AsyncLocalStorage } from "node:async_hooks";
import { readFile } from "node:fs/promises";

const storage = new AsyncLocalStorage();
const turn = () => new Promise(resolve => setImmediate(resolve));
async function fail() {
  await turn();
  throw 1;
}
const failElsewhere = () => storage.run("other", fail);
class Derived extends Promise {}

const cases = {
  reject: () => Promise.reject(1),
  outside: () => storage.exit(() => Promise.reject(1)),
  derived: () => Derived.reject(1),
  frozen: () => Object.freeze(fail()),
  thrown: async () => null.x,
  later: fail,
  awaited: async () => await failElsewhere(),
  thenable: async () => ({ then: (_, reject) => reject(1) }),
  rejectedByOther: () => new Promise((_, reject) => storage.run("other", reject, 1)),
  resolvers: () => Promise.withResolvers().reject(1),
  executor: () => new Promise(() => null.x),
  amongHandled() {
    const [first, , last] = ["first", "middle", "last"].map(store => storage.run(store, () => Promise.reject(1)));
    for (const promise of [first, last]) promise.catch(() => {});
  },
  handler: () => turn().then(() => null.x),
  finally: () => failElsewhere().finally(() => {}),
  generator: () =>
    (async function* () {
      await failElsewhere();
    })().next(),
  nested: failElsewhere,
  nestedAtOnce: () => storage.run("other", async () => null.x),
  timer: () => setTimeout(fail),
  tick: () => process.nextTick(fail),
  file: async () => await readFile("/no/such/file"),
};
async function checkAll(call) {
  for (const [name, start] of Object.entries(cases)) {
    const { promise, resolve } = Promise.withResolvers();
    process.once("unhandledRejection", () => {
      const store = storage.getStore();
      setImmediate(() => resolve(store + " " + storage.getStore()));
    });
    storage.run("own", () => call(start));
    console.log(name, await promise, storage.getStore());
  }
}
await checkAll(start => void start());
const callInEngine = (0, eval)("/* bun:jsc */ start => void start()");
await checkAll(start => void start());
await checkAll(callInEngine);
